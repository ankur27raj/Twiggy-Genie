from __future__ import annotations

from typing import Any

from google.adk.agents import LlmAgent
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

from .callbacks import RequestTraceHooks
from .config import settings
from .prompts import build_system_instruction


def create_request_agent(
    user_profile: dict[str, Any],
    bearer_token: str,
    hooks: RequestTraceHooks,
    context: dict[str, Any] | None = None,
) -> tuple[LlmAgent, McpToolset]:
    """Build a request-scoped Google ADK agent + MCPToolset bound strictly to one user's token."""
    toolset = McpToolset(
        connection_params=StreamableHTTPConnectionParams(
            url=settings.mcp_url,
            headers={
                "Authorization": f"Bearer {bearer_token}",
            },
            timeout=settings.mcp_timeout_sec,
            terminate_on_close=False,
        ),
    )

    agent = LlmAgent(
        name="twiggy_genie",
        model=settings.gemini_model,
        description="Twiggy Genie AI food ordering assistant over MCP.",
        instruction=build_system_instruction(user_profile, context=context),
        tools=[toolset],
        before_tool_callback=hooks.before_tool_callback,
        after_tool_callback=hooks.after_tool_callback,
    )
    return agent, toolset
