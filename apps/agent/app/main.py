from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
import uuid
from typing import Any, AsyncGenerator

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from google.adk.agents.run_config import RunConfig, StreamingMode
from google.adk.runners import Runner
from google.genai import types
from pydantic import BaseModel, Field

from .agent_factory import create_request_agent
from .callbacks import RequestTraceHooks
from .config import settings
from .guardrails import (
    build_off_topic_reply,
    detect_reply_language,
    is_clearly_off_topic,
)
from .session_store import APP_NAME, store

app = FastAPI(
    title="Twiggy Genie Agent Service",
    version="0.1.0",
    description="Google ADK + Gemini agent connected to Twiggy MCP server over Streamable HTTP",
)

allow_all = "*" in settings.cors_origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all else list(settings.cors_origins),
    allow_credentials=not allow_all,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: str | None = Field(default=None, max_length=128)
    context: dict[str, Any] | None = Field(default=None)


def _extract_bearer(authorization: str | None) -> str:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization: Bearer <token> header.")
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(status_code=401, detail="Invalid Authorization header format.")
    return parts[1].strip()


async def _fetch_user_profile(token: str) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                settings.api_me_url,
                headers={"Authorization": f"Bearer {token}"},
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Could not reach Twiggy API at {settings.twiggy_api_url}: {exc}",
        ) from exc

    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="Invalid or expired bearer token.")
    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)
    data = resp.json()
    return data.get("user", data)


logger = logging.getLogger("twiggy_genie_agent")


def _friendly_agent_error(exc: Exception) -> tuple[str, str]:
    """Convert raw upstream/ADK exceptions into short, user-friendly messages (details stay in server logs)."""
    raw = str(exc)
    low = raw.lower()
    if "429" in raw or "resource_exhausted" in low or "quota" in low or "rate limit" in low:
        retry_match = re.search(r"retry\s+in\s+([0-9]+)", raw, re.IGNORECASE)
        secs = f"~{retry_match.group(1)}s" if retry_match else "a few seconds"
        return (
            "RATE_LIMITED",
            f"Genie is taking a quick breather — please try again in {secs}.",
        )
    if "503" in raw or "unavailable" in low or "overloaded" in low or "high demand" in low:
        return (
            "BUSY",
            "Genie is experiencing high traffic right now. Please try again in a moment.",
        )
    if "timeout" in low or "timed out" in low:
        return (
            "TIMEOUT",
            "That took a bit too long. Please try sending your message again.",
        )
    return (
        "AGENT_ERROR",
        "Genie ran into a hiccup. Please try again.",
    )


def _sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "twiggy-genie-agent",
        "model": settings.gemini_model,
        "mcp_url": settings.mcp_url,
        "api_key_configured": bool(
            os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
        ),
    }


@app.get("/sessions/{session_id}")
async def get_session(
    session_id: str,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    token = _extract_bearer(authorization)
    user = await _fetch_user_profile(token)
    try:
        messages = store.get_transcript(session_id, user["id"])
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return {"session_id": session_id, "messages": messages}


@app.delete("/sessions/{session_id}")
async def delete_session(
    session_id: str,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    token = _extract_bearer(authorization)
    user = await _fetch_user_profile(token)
    try:
        await store.delete_session(session_id, user["id"])
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return {"ok": True, "session_id": session_id}


@app.post("/chat/stream")
async def chat_stream(
    body: ChatRequest,
    authorization: str | None = Header(default=None),
) -> StreamingResponse:
    token = _extract_bearer(authorization)
    if not (os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")):
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured on the agent service.",
        )

    user = await _fetch_user_profile(token)
    user_id = str(user["id"])
    session_id = body.session_id or f"sess_{uuid.uuid4().hex[:12]}"

    try:
        await store.ensure_session(session_id, user_id)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc

    async def event_generator() -> AsyncGenerator[str, None]:
        t0 = time.monotonic()
        queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()
        collected_tool_events: list[dict[str, Any]] = []
        reply_parts: list[str] = []
        prompt_tokens = 0
        completion_tokens = 0

        def emit(event_name: str, payload: dict[str, Any]) -> None:
            if event_name in ("tool_call", "tool_result", "guardrail"):
                collected_tool_events.append({"event": event_name, **payload})
            queue.put_nowait((event_name, payload))

        yield _sse("meta", {"session_id": session_id, "model": settings.gemini_model})
        store.append_message(session_id, user_id, "user", body.message)

        # Zero-token early scope rejection for blatantly off-topic queries (sports, coding, trivia, etc.).
        if is_clearly_off_topic(body.message):
            lang = detect_reply_language(body.message)
            refusal = build_off_topic_reply(lang)
            guardrail_ev = {
                "code": "OUT_OF_SCOPE",
                "tool": "scope_guard",
                "message": "Off-topic query rejected before calling the LLM (0 tokens used).",
            }
            yield _sse("guardrail", guardrail_ev)
            for token_chunk in refusal.split(" "):
                yield _sse("token", {"text": token_chunk + " "})
                await asyncio.sleep(0.01)
            store.append_message(
                session_id,
                user_id,
                "assistant",
                refusal,
                tool_events=[{"event": "guardrail", **guardrail_ev}],
            )
            yield _sse(
                "done",
                {
                    "session_id": session_id,
                    "reply": refusal,
                    "tool_calls": 0,
                    "guardrail_blocks": [guardrail_ev],
                    "sanitized_injections": 0,
                    "latency_ms": round((time.monotonic() - t0) * 1000, 1),
                    "usage": {
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "total_tokens": 0,
                    },
                },
            )
            return

        hooks = RequestTraceHooks(
            latest_user_message=body.message,
            emit_event=emit,
        )
        agent, toolset = create_request_agent(
            user,
            token,
            hooks,
            context=body.context,
            latest_user_message=body.message,
        )
        runner = Runner(
            agent=agent,
            app_name=APP_NAME,
            session_service=store.session_service,
        )

        new_message = types.Content(
            role="user",
            parts=[types.Part.from_text(text=body.message)],
        )

        run_config = RunConfig(streaming_mode=StreamingMode.SSE)
        saw_partial_in_turn = False

        try:
            async for event in runner.run_async(
                user_id=user_id,
                session_id=session_id,
                new_message=new_message,
                run_config=run_config,
            ):
                # Flush any callback events emitted before this ADK event.
                while not queue.empty():
                    ev_name, ev_data = queue.get_nowait()
                    yield _sse(ev_name, ev_data)

                usage = getattr(event, "usage_metadata", None)
                if usage is not None:
                    p_tok = getattr(usage, "prompt_token_count", 0) or 0
                    c_tok = getattr(usage, "candidates_token_count", 0) or 0
                    prompt_tokens = max(prompt_tokens, p_tok)
                    completion_tokens += c_tok

                if event.content and event.content.parts:
                    is_partial = bool(getattr(event, "partial", False))
                    if is_partial:
                        saw_partial_in_turn = True
                        for part in event.content.parts:
                            text = getattr(part, "text", None)
                            if text and event.author == agent.name:
                                reply_parts.append(text)
                                yield _sse("token", {"text": text})
                    else:
                        if not saw_partial_in_turn:
                            for part in event.content.parts:
                                text = getattr(part, "text", None)
                                if text and event.author == agent.name:
                                    reply_parts.append(text)
                                    yield _sse("token", {"text": text})
                        # Reset for any subsequent model turn (e.g., after a tool call).
                        saw_partial_in_turn = False

            # Drain any remaining callback events.
            while not queue.empty():
                ev_name, ev_data = queue.get_nowait()
                yield _sse(ev_name, ev_data)

            full_reply = "".join(reply_parts).strip()
            store.append_message(
                session_id,
                user_id,
                "assistant",
                full_reply,
                tool_events=collected_tool_events,
            )

            latency_ms = round((time.monotonic() - t0) * 1000, 1)
            yield _sse(
                "done",
                {
                    "session_id": session_id,
                    "reply": full_reply,
                    "tool_calls": hooks.tool_call_count,
                    "guardrail_blocks": hooks.guardrail_blocks,
                    "sanitized_injections": hooks.sanitized_injections,
                    "latency_ms": latency_ms,
                    "usage": {
                        "prompt_tokens": prompt_tokens,
                        "completion_tokens": completion_tokens,
                        "total_tokens": prompt_tokens + completion_tokens,
                    },
                },
            )
        except Exception as exc:
            logger.exception("Agent chat stream failed (session=%s): %s", session_id, exc)
            while not queue.empty():
                ev_name, ev_data = queue.get_nowait()
                yield _sse(ev_name, ev_data)
            err_code, friendly_msg = _friendly_agent_error(exc)
            yield _sse("error", {"code": err_code, "message": friendly_msg})
        finally:
            try:
                await toolset.close()
            except Exception:
                pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
