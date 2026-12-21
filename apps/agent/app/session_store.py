from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from google.adk.sessions import InMemorySessionService

APP_NAME = "twiggy_genie"


@dataclass
class TranscriptMessage:
    role: str
    content: str
    tool_events: list[dict[str, Any]] = field(default_factory=list)


class AgentSessionStore:
    """In-memory ADK session service + UI transcript cache scoped by user_id."""

    def __init__(self) -> None:
        self.session_service = InMemorySessionService()
        self._owners: dict[str, str] = {}
        self._transcripts: dict[str, list[TranscriptMessage]] = {}

    async def ensure_session(self, session_id: str, user_id: str) -> None:
        owner = self._owners.get(session_id)
        if owner is not None and owner != user_id:
            raise PermissionError("Session belongs to another user.")
        self._owners[session_id] = user_id

        existing = await self.session_service.get_session(
            app_name=APP_NAME,
            user_id=user_id,
            session_id=session_id,
        )
        if existing is None:
            await self.session_service.create_session(
                app_name=APP_NAME,
                user_id=user_id,
                session_id=session_id,
                state={
                    "last_preview_confirmation_id": None,
                    "last_preview_total": None,
                    "last_preview_high_value": False,
                },
            )
        self._transcripts.setdefault(session_id, [])

    def append_message(
        self,
        session_id: str,
        user_id: str,
        role: str,
        content: str,
        tool_events: list[dict[str, Any]] | None = None,
    ) -> None:
        if self._owners.get(session_id) != user_id:
            return
        self._transcripts.setdefault(session_id, []).append(
            TranscriptMessage(
                role=role,
                content=content,
                tool_events=list(tool_events or []),
            )
        )

    def get_transcript(self, session_id: str, user_id: str) -> list[dict[str, Any]]:
        owner = self._owners.get(session_id)
        if owner is None:
            return []
        if owner != user_id:
            raise PermissionError("Session belongs to another user.")
        return [
            {
                "role": m.role,
                "content": m.content,
                "tool_events": m.tool_events,
            }
            for m in self._transcripts.get(session_id, [])
        ]

    async def delete_session(self, session_id: str, user_id: str) -> None:
        owner = self._owners.get(session_id)
        if owner is not None and owner != user_id:
            raise PermissionError("Session belongs to another user.")
        self._owners.pop(session_id, None)
        self._transcripts.pop(session_id, None)
        try:
            await self.session_service.delete_session(
                app_name=APP_NAME,
                user_id=user_id,
                session_id=session_id,
            )
        except Exception:
            pass


store = AgentSessionStore()
