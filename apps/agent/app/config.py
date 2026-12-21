from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

AGENT_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = AGENT_DIR.parent.parent

# Load env files in precedence order without overwriting real environment variables (e.g. Cloud Run).
for _env_file in (
    AGENT_DIR / ".env",
    AGENT_DIR / ".env.local",
    REPO_ROOT / ".env.local",
    REPO_ROOT / ".env",
):
    if _env_file.exists():
        load_dotenv(_env_file, override=False)

# Google ADK / google-genai checks GOOGLE_API_KEY; mirror GEMINI_API_KEY if only one is set.
if os.getenv("GEMINI_API_KEY") and not os.getenv("GOOGLE_API_KEY"):
    os.environ["GOOGLE_API_KEY"] = os.environ["GEMINI_API_KEY"]


@dataclass(frozen=True)
class Settings:
    port: int
    gemini_model: str
    twiggy_api_url: str
    cors_origins: tuple[str, ...]
    mcp_timeout_sec: float

    @property
    def mcp_url(self) -> str:
        return f"{self.twiggy_api_url.rstrip('/')}/mcp"

    @property
    def api_me_url(self) -> str:
        return f"{self.twiggy_api_url.rstrip('/')}/api/me"


def load_settings() -> Settings:
    raw_cors = os.getenv("CORS_ORIGINS", "http://localhost:5173")
    origins = tuple(o.strip() for o in raw_cors.split(",") if o.strip())
    return Settings(
        port=int(os.getenv("PORT", "8000")),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
        twiggy_api_url=os.getenv("TWIGGY_API_URL", "http://localhost:4000").rstrip("/"),
        cors_origins=origins,
        mcp_timeout_sec=float(os.getenv("MCP_TIMEOUT_SEC", "20")),
    )


settings = load_settings()
