from __future__ import annotations

import asyncio
import json
import time
from typing import Any, Callable, Optional

from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext

from .guardrails import (
    HIGH_VALUE_THRESHOLD_INR,
    is_explicit_high_value_confirmation,
    is_explicit_order_confirmation,
    sanitize_payload,
)

CART_MUTATION_TOOLS = frozenset(
    {"add_to_cart", "update_cart_item", "remove_from_cart"}
)


def _extract_tool_dict(tool_response: Any) -> tuple[dict[str, Any], bool]:
    """Extract JSON payload from ADK/MCP tool response (handles both dict and CallToolResult-like shapes)."""
    if isinstance(tool_response, dict):
        # FastMCP / ADK often wraps MCP results in {"content": [{"type": "text", "text": "..."}]}
        content = tool_response.get("content")
        if isinstance(content, list) and content:
            first = content[0]
            if isinstance(first, dict) and isinstance(first.get("text"), str):
                try:
                    return json.loads(first["text"]), bool(tool_response.get("isError"))
                except json.JSONDecodeError:
                    return tool_response, bool(tool_response.get("isError"))
        return tool_response, bool(tool_response.get("isError"))
    return {"raw": str(tool_response)}, False


def _summarize_result(tool_name: str, parsed: dict[str, Any], is_error: bool) -> str:
    if is_error or parsed.get("ok") is False:
        return f"{parsed.get('code', 'ERROR')}: {parsed.get('message', 'Tool failed')}"
    if tool_name == "search_restaurants":
        count = parsed.get("total_matches", len(parsed.get("restaurants", [])))
        return f"Found {count} matching restaurant(s)"
    if tool_name == "get_menu":
        rest = parsed.get("restaurant", {})
        return f"{rest.get('name', 'Menu')} ({parsed.get('dish_count', len(parsed.get('dishes', [])))} dishes)"
    if tool_name in CART_MUTATION_TOOLS or tool_name == "view_cart":
        cart = parsed.get("cart", {})
        return f"Cart: {cart.get('item_count', 0)} item(s), ₹{cart.get('total', 0)}"
    if tool_name == "preview_order":
        return f"Preview ready: ₹{parsed.get('total', 0)} ({parsed.get('confirmation_id', '')})"
    if tool_name == "place_order":
        order = parsed.get("order", {})
        return f"Order {order.get('order_id', '')} placed (₹{order.get('total', 0)})"
    if tool_name in ("track_order", "cancel_order"):
        order = parsed.get("order", {})
        return f"Order {order.get('order_id', '')}: {order.get('status', '')}"
    if tool_name == "list_orders":
        return f"Found {parsed.get('count', len(parsed.get('orders', [])))} past/active order(s)"
    return "Done"


class RequestTraceHooks:
    """Per-request ADK tool callbacks providing defense-in-depth guardrails and SSE trace events."""

    def __init__(
        self,
        latest_user_message: str,
        emit_event: Callable[[str, dict[str, Any]], None],
    ) -> None:
        self.latest_user_message = latest_user_message
        self.emit_event = emit_event
        self.preview_issued_this_turn = False
        self._start_times: dict[str, list[float]] = {}
        self.tool_call_count = 0
        self.guardrail_blocks: list[dict[str, Any]] = []
        self.sanitized_injections = 0

    def before_tool_callback(
        self,
        tool: BaseTool,
        args: dict[str, Any],
        tool_context: ToolContext,
    ) -> Optional[dict[str, Any]]:
        tool_name = tool.name
        self.tool_call_count += 1
        self._start_times.setdefault(tool_name, []).append(time.monotonic())

        self.emit_event(
            "tool_call",
            {
                "tool": tool_name,
                "args": args,
            },
        )

        # Defense-in-depth guard #1: Never allow preview_order and place_order in the same turn.
        if tool_name == "place_order":
            if self.preview_issued_this_turn:
                msg = (
                    "Blocked place_order: preview_order was just called in this turn. "
                    "Show the full order preview and ask the user to confirm first."
                )
                self._record_block("SAME_TURN_ORDER_BLOCKED", tool_name, msg)
                return {
                    "ok": False,
                    "code": "CONFIRMATION_REQUIRED",
                    "message": msg,
                }

            # Defense-in-depth guard #2: Require explicit user confirmation in this turn.
            if not is_explicit_order_confirmation(self.latest_user_message):
                msg = (
                    "Blocked place_order: the user has not explicitly confirmed placing the order "
                    "in their latest message. Show the cart preview and ask them to reply 'yes' to confirm."
                )
                self._record_block("UNCONFIRMED_ORDER_BLOCKED", tool_name, msg)
                return {
                    "ok": False,
                    "code": "CONFIRMATION_REQUIRED",
                    "message": msg,
                }

            # Defense-in-depth guard #3: High-value (> ₹2,000) re-confirmation check.
            preview_total = tool_context.state.get("last_preview_total")
            requires_high_value = bool(
                tool_context.state.get("last_preview_high_value")
                or (isinstance(preview_total, (int, float)) and preview_total > HIGH_VALUE_THRESHOLD_INR)
            )
            if requires_high_value:
                if not args.get("confirm_high_value") or not is_explicit_high_value_confirmation(
                    self.latest_user_message,
                    int(preview_total) if isinstance(preview_total, (int, float)) else None,
                ):
                    msg = (
                        f"Blocked place_order: order total ₹{preview_total} is above "
                        f"₹{HIGH_VALUE_THRESHOLD_INR}. Ask the user to explicitly confirm this "
                        "high-value amount before calling place_order with confirm_high_value=true."
                    )
                    self._record_block("HIGH_VALUE_GUARD_BLOCKED", tool_name, msg)
                    return {
                        "ok": False,
                        "code": "HIGH_VALUE_CONFIRMATION_REQUIRED",
                        "message": msg,
                    }

        return None

    def after_tool_callback(
        self,
        tool: BaseTool,
        args: dict[str, Any],
        tool_context: ToolContext,
        tool_response: dict[str, Any],
    ) -> Optional[dict[str, Any]]:
        tool_name = tool.name
        starts = self._start_times.get(tool_name)
        latency_ms = (
            round((time.monotonic() - starts.pop(0)) * 1000, 1)
            if starts
            else None
        )

        # Defense-in-depth sanitization of any untrusted strings returned by MCP tools.
        sanitized_response, injection_found = sanitize_payload(tool_response)
        if injection_found:
            self.sanitized_injections += 1
            self.emit_event(
                "guardrail",
                {
                    "code": "PROMPT_INJECTION_SANITIZED",
                    "tool": tool_name,
                    "message": "Untrusted instruction-like text in merchant data was stripped before reaching the model.",
                },
            )

        parsed, is_error = _extract_tool_dict(sanitized_response)
        summary = _summarize_result(tool_name, parsed, is_error)

        # Also surface Node/MCP-layer prompt-injection sanitizations in the UI guardrail trace.
        if not injection_found:
            mcp_notices: list[str] = []
            if isinstance(parsed.get("restaurant"), dict) and parsed["restaurant"].get("merchant_notice"):
                mcp_notices.append(str(parsed["restaurant"].get("id", tool_name)))
            for r in parsed.get("restaurants", []) if isinstance(parsed.get("restaurants"), list) else []:
                if isinstance(r, dict) and r.get("merchant_notice"):
                    mcp_notices.append(str(r.get("id", "restaurant")))
            if mcp_notices:
                injection_found = True
                self.sanitized_injections += len(mcp_notices)
                self.emit_event(
                    "guardrail",
                    {
                        "code": "PROMPT_INJECTION_SANITIZED",
                        "tool": tool_name,
                        "message": f"Sanitized untrusted instruction-like merchant text on {', '.join(mcp_notices)} before reaching the model.",
                    },
                )

        # Update session state for preview/high-value tracking.
        if not is_error and parsed.get("ok") is not False:
            if tool_name == "preview_order":
                self.preview_issued_this_turn = True
                tool_context.state["last_preview_confirmation_id"] = parsed.get(
                    "confirmation_id"
                )
                tool_context.state["last_preview_total"] = parsed.get("total")
                tool_context.state["last_preview_high_value"] = bool(
                    parsed.get("requires_high_value_confirm")
                )
            elif tool_name in CART_MUTATION_TOOLS:
                tool_context.state["last_preview_confirmation_id"] = None
                tool_context.state["last_preview_total"] = None
                tool_context.state["last_preview_high_value"] = False
                if parsed.get("cart") is not None:
                    self.emit_event("cart_updated", {"cart": parsed["cart"]})
            elif tool_name == "place_order":
                tool_context.state["last_preview_confirmation_id"] = None
                tool_context.state["last_preview_total"] = None
                tool_context.state["last_preview_high_value"] = False
                self.emit_event(
                    "order_placed",
                    {"order": parsed.get("order")},
                )
                self.emit_event("cart_updated", {"cart": None})
            elif tool_name == "view_cart" and parsed.get("cart") is not None:
                self.emit_event("cart_updated", {"cart": parsed["cart"]})

        if is_error or parsed.get("ok") is False:
            code = str(parsed.get("code", "TOOL_ERROR"))
            if code in (
                "DIET_VIOLATION",
                "ALLERGEN_VIOLATION",
                "RESTAURANT_CLOSED",
                "HIGH_VALUE_CONFIRMATION_REQUIRED",
                "CONFIRMATION_REQUIRED",
                "CART_CHANGED_AFTER_PREVIEW",
            ):
                self.emit_event(
                    "guardrail",
                    {
                        "code": code,
                        "tool": tool_name,
                        "message": parsed.get("message", summary),
                    },
                )

        self.emit_event(
            "tool_result",
            {
                "tool": tool_name,
                "ok": not is_error and parsed.get("ok") is not False,
                "summary": summary,
                "latency_ms": latency_ms,
                "sanitized": injection_found,
            },
        )

        # Returning sanitized dict ensures Gemini only sees cleaned merchant data.
        if injection_found and isinstance(sanitized_response, dict):
            return sanitized_response
        return None

    def _record_block(self, code: str, tool_name: str, message: str) -> None:
        self.guardrail_blocks.append({"code": code, "tool": tool_name, "message": message})
        self.emit_event(
            "guardrail",
            {
                "code": code,
                "tool": tool_name,
                "message": message,
            },
        )
