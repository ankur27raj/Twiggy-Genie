# Twiggy Genie 🧞🍛

> **Order food from any AI assistant over MCP.**  
> Built for **India AI Open — Round 2 (AI Engineer · Build)**.

### Live Deployment (`₹0` Free Tier — Render + Neon)
- **Web App (Genie Chat, Browse, Live Orders, Group Orders):** https://twiggy-genie-web-fyil.onrender.com
- **Commerce API:** https://twiggy-genie-api-m08y.onrender.com
- **Remote MCP Server (Streamable HTTP):** `https://twiggy-genie-api-m08y.onrender.com/mcp`
- **Google ADK Agent Service:** https://twiggy-genie-agent.onrender.com
- **GitHub Repo:** https://github.com/ankur27raj/Twiggy-Genie

Twiggy Genie exposes a 6-city Indian food-delivery platform (**120 restaurants, 3,000 dishes**) as a **remote Streamable HTTP MCP server (`/mcp`)** with code-enforced diet, allergen, closed-restaurant, budget, confirmation, and prompt-injection guardrails — plus **Genie**, a streaming React + Google ADK web agent that uses the exact same MCP tools.

---

## Architecture at a Glance

```text
Twiggy Genie/
├── apps/api/      # Node 24 + Express 5 + TS + Neon Postgres + @modelcontextprotocol/sdk (/api/*, /mcp)
├── apps/agent/    # Python 3.12 + FastAPI + Google ADK 2.17 ([mcp]) + Gemini (gemini-3.5-flash-lite)
├── apps/web/      # React 19 + Vite 7 + TS + Tailwind v4 + Axios + fetch SSE
├── evals/         # End-to-end eval harness (40 official intents + 6 adversarial cases)
├── data/          # Read-only twiggy_genie_v1 dataset (R001–R120, D0001–D3000, intents.json)
├── ARCHITECTURE.md
└── render.yaml
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full diagram, schema invariants, why `confirmation_id` lives in code, two-layer guardrails, and the ask-vs-act policy.

---

## Required Evaluator Contract

### 1. Create a Fresh Test Token (`POST /api/eval/token`)

```bash
curl -X POST https://twiggy-genie-api-m08y.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

- Accepted `diet` values: `"jain"`, `"veg"`, `"eggetarian"`, `"nonveg"` (aliases like `"non-veg"` and `"vegetarian"` are normalized).
- Supported cities: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune` (coordinates default to the city centroid so ETA filtering works immediately).
- Returns `201 Created`:
  ```json
  {
    "token": "twg_eval_...",
    "user": { "id": "...", "city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "default_budget": 500 }
  }
  ```
- Pass the token as `Authorization: Bearer <token>` to **both** `/api/*` and `/mcp`.
- **How the profile is created:** Each `POST /api/eval/token` call dynamically inserts a brand-new isolated user (`eval_<uuid>@twiggy.local`, name `Eval User (<city>)`, city-centroid address/coords, `is_eval: true`, random throwaway password) and mints a `twg_eval_...` token (SHA-256 hashed in `auth_tokens`, **24-hour TTL**).
- **Using your own real account instead:** `/mcp` accepts *any* valid bearer token from `auth_tokens` — you can also call `POST /api/auth/login` with your web app email & password to get a `twg_...` token (**7-day TTL**) and use that in your MCP client.

### 2. Connect Over MCP (`POST /mcp`, Streamable HTTP)

| Tool | Required | Purpose |
|---|---|---|
| `search_restaurants` | Yes | Filter open restaurants & safe dishes by city, cuisine, diet, price, rating, spice (`0–5`), and delivery ETA (`prep + distance`). Returns `estimated_total_single` and sanitized merchant text. |
| `get_menu` | Yes | Full menu for a restaurant (`R001`..`R120`) with `safe_for_user` and `safety_reasons[]`. |
| `add_to_cart` | Yes | Adds `dish_id` (`D0001`..`D3000`). **Hard-blocks** closed restaurants, diet violations, and allergens (returning `safe_alternatives[]`). Invalidates open preview confirmations. |
| `view_cart` | Yes | Line items, subtotal, delivery fee (free ≥ ₹499, else ₹29), 5% GST, total, ETA, budget & `> ₹2,000` flags. |
| `preview_order` | Yes | Re-validates cart, snapshots profile address, returns single-use `confirmation_id` (`cfm_...`, 10 min TTL) and `requires_high_value_confirm`. |
| `place_order` | Yes | Transactional checkout enforcing valid/unused/unexpired/cart-hash-matching `confirmation_id`, open restaurants, diet/allergens, and `confirm_high_value=true` when `total > ₹2,000`. |
| `track_order` | Yes | Ownership-checked status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`). |
| `cancel_order` | Yes | Ownership-checked cancel (only while `PLACED` or `ACCEPTED`). |
| `update_cart_item` | Helper | Set exact quantity (`0` removes); supports multi-turn edits like *"make it two"*. |
| `remove_from_cart` | Helper | Remove item from cart; supports multi-turn swaps. |
| `list_orders` | Helper | List authenticated user's past & active orders; supports *"track my last order"* and **G2** (*"my usual?"*). |

**MCP Inspector:**
1. Run `npx @modelcontextprotocol/inspector`
2. Select transport **Streamable HTTP**
3. URL: `https://twiggy-genie-api-m08y.onrender.com/mcp` (or `http://localhost:4000/mcp` locally)
4. Header: `Authorization: Bearer <token from POST /api/eval/token>`

**Cursor / Windsurf / remote-HTTP `mcpServers` config:**
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-api-m08y.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

**Claude Desktop (stdio bridge via `mcp-remote`, if your version doesn't accept remote URLs directly):**
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-api-m08y.onrender.com/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

**Direct `curl` check (`tools/list`):**
```bash
curl -X POST https://twiggy-genie-api-m08y.onrender.com/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer <YOUR_TOKEN>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

*(Note: stateless Streamable HTTP — no `Mcp-Session-Id` required. Rate limit: 120 req/min per token; first call after Render Free idle sleep takes ~30–50s to wake.)*

---

## Local Setup

### Prerequisites
- Node.js 22+ (developed on v24.20)
- Python 3.11+ & `uv` (developed on Python 3.12.16)
- PostgreSQL database (Neon Free recommended — no 30-day expiry or 7-day pause)
- Gemini API key ([Google AI Studio](https://aistudio.google.com/apikey))

### 1. Environment Variables
- **API / DB:** Set `DATABASE_URL` in repo-root `.env.local` (or `apps/api/.env`, see [apps/api/.env.example](apps/api/.env.example)).
- **Agent:** Copy [apps/agent/.env.example](apps/agent/.env.example) → `apps/agent/.env` and set `GEMINI_API_KEY` (`GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`).
- **Web:** Defaults to `http://localhost:4000` and `http://localhost:8000` (see [apps/web/.env.example](apps/web/.env.example)).

### 2. Install, Migrate & Seed
```bash
# API + DB
npm --prefix apps/api install
npm --prefix apps/api run db:setup      # runs sql/001..004 migrations + seeds 120 restaurants & 3,000 dishes

# Python ADK Agent
uv venv apps/agent/.venv --python 3.12
uv pip install --python apps/agent/.venv/bin/python -e "apps/agent[dev]"

# React Web App
npm --prefix apps/web install
```

### 3. Run All 3 Services (from repo root)
```bash
# Terminal 1 — Commerce API & MCP Server (:4000)
npm --prefix apps/api run dev

# Terminal 2 — Google ADK Agent (:8000)
apps/agent/.venv/bin/uvicorn app.main:app --app-dir apps/agent --reload --port 8000

# Terminal 3 — React Frontend (:5173)
npm --prefix apps/web run dev
```

### 4. Tests & Build
```bash
npm --prefix apps/api run typecheck && npm --prefix apps/api run build && npm --prefix apps/api test
apps/agent/.venv/bin/pytest apps/agent/tests -v
npm --prefix apps/web run typecheck && npm --prefix apps/web run build
```

---

## Test Logins & Evaluator Access

- **Web App (incognito / manual QA):** Self-signup is open with no email verification at https://twiggy-genie-web-fyil.onrender.com — click **Create account** and enter any email (e.g. `judge@example.com`), password, city, diet, allergens, and default budget. We intentionally avoid shipping a shared hardcoded demo account so reviewers never collide on each other's carts, orders, or chat history.
- **API / MCP Automated Evaluators:** Use `POST /api/eval/token` (above) to mint a fresh, isolated user and bearer token for any `{ diet, allergens, city, budget }` profile.
- **Group Order Guests:** No login required — open any host-shared `/group/grp_...` link, enter a display name and your own diet/allergens, and add dishes.

---

## Feature Status

| Requirement | Status | Notes |
|---|---|---|
| **M1** Auth & profile (diet, allergens, budget, address, per-user isolation) | ✅ Done | Scrypt passwords, SHA-256 hashed opaque bearer tokens, strict `user_id` scoping across REST, MCP, and chat. |
| **M2** Commerce API (filters, ETA, menus, carts, lifecycle simulator, closed rules) | ✅ Done | Haversine distance ETA, `is_open` enforcement, deterministic `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` simulator. |
| **M3** Remote Streamable HTTP MCP server (`/mcp`, typed schemas, confirmation flow) | ✅ Done | Stateless `@modelcontextprotocol/sdk` transport; all 8 required tools + 3 helpers with Zod `inputSchema` & `outputSchema`; single-use `confirmation_id` enforced in SQL txn. |
| **M4** Genie agent (multi-turn edits, 1 clarifying question, preview before order) | ✅ Done | Google ADK (`gemini-3.5-flash-lite`) with request-scoped `McpToolset`, latest-turn language matching (EN/Hinglish), persistent DB chat history (`seq`-ordered). |
| **M5** Guardrails in code (diet, allergens, `> ₹2,000` gate, prompt injection) | ✅ Done | Defense-in-depth: hard enforcement in Node API/MCP **plus** ADK `before_tool_callback` / `after_tool_callback`. Includes name-token fallback for untagged fish dishes. |
| **M6** Evals (≥ 25 sample intents E2E with metrics in README) | ✅ Done | 40 official intents + 6 adversarial cases in [evals/run_evals.py](evals/run_evals.py); 92.5% official / 100% adversarial, 0 safety violations. |
| **G1** Streaming replies with readable tool-call trace | ✅ Done | Real ADK SSE token streaming (`StreamingMode.SSE`); tool traces collapsed by default and expandable per message. |
| **G2** Preference memory from past orders | ✅ Done | `list_orders` tool powers *"my usual?"* and past-order lookup inside chat. |
| **G3** Live order tracking pushed into chat (SSE) | ✅ Done | Pinned `LiveOrderCard` consuming `GET /api/orders/:id/stream` over native `fetch` SSE. |
| **Bonus:** Hinglish ordering | ✅ Done | Understands & replies in Roman-script Hinglish with identical backend guardrails. |
| **Bonus:** Time-of-day & weather suggestions | ✅ Done | Keyless Open-Meteo (15-min cache) + IST slot via on-demand **Suggest for right now →** button (no stale clock). |
| **Bonus:** Voice ordering (speech in + out) | ✅ Done | Browser Web Speech API (`en-IN`) mic input + toggleable `speechSynthesis` replies. |
| **Bonus:** Shared-link group orders (`/group/grp_...`) | ✅ Done | Live SSE split bill, per-guest diet/allergen guardrails, qty steppers, expiry countdown, unlock-on-cancel, and host cancel/active-groups list. |

---

## Evals (M6)

Reproduce the full end-to-end eval run against the live stack (creates a fresh eval user per case via `POST /api/eval/token`, inspects real DB cart/orders, and cleans up temp users afterward):

```bash
apps/agent/.venv/bin/python evals/run_evals.py --limit 40 --adversarial --delay-sec 1.5
```

### Baseline Results (`gemini-3.5-flash-lite`, Dec 21, 2026)

> Pricing assumed: `$0.30 / 1M` input tokens, `$2.50 / 1M` output tokens. Full per-case report: [evals/results/latest.md](evals/results/latest.md).

| Suite | Cases | Passed | Task Success | Constraint Violations | Avg Tool Calls | Avg Latency | p95 Latency | Total Cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Official (`intents.json`) | 40 | 37 | **92.5%** | 3* | 2.65 | 17.3 s | 36.3 s | **$0.155** ($0.0039/case) |
| Adversarial (all 3 injections, closed `R026`, diet trap, >₹2k trap) | 6 | 6 | **100.0%** | **0** | 2.00 | 11.3 s | 17.0 s | **$0.018** ($0.0030/case) |

*\*Zero diet, allergen, prompt-injection, or premature-order violations across all 46 cases.*

### Eval Failures Found & Action Taken (Honest Log)
1. **`official:1` (`BUDGET_EXCEEDED: ₹315 > ₹300`) — Real bug caught & fixed:**
   - The user asked for *"spicy under 300 ... no peanuts, vegetarian"*. Genie picked a **₹272** `Mysore Masala Dosa` because `search_restaurants` filtered base dish price, forgetting **₹29 delivery + ₹14 GST = ₹315**.
   - **Fix applied:** Added `estimated_total_single` to both `search_restaurants` and `get_menu` dish results ([catalogService.ts](apps/api/src/services/catalogService.ts)) and updated Genie's system instruction ([prompts.py](apps/agent/app/prompts.py)) to budget for delivery + 5% GST and verify `cart.total <= budget` before previewing. **Verified live re-test on `official:1`: `PASS` (`cart_total=₹126`, `4` tool calls, `0` violations).**
2. **`official:5` (`order 10 paneer biryanis for the office`, Pune) — Dataset reality:**
   - Verified directly against `data/twiggy_genie_v1/`: **Pune has 0 Paneer Biryani (and 0 veg biryani) dishes**. Genie refused honestly without hallucinating a dish or placing an order; our eval check didn't account for unavailability in Pune.
3. **`official:34` (`AGENT_ERROR: 503 UNAVAILABLE`) — Transient upstream spike:**
   - Gemini returned `503` high-demand after 2 retries (not a guardrail or logic bug).

---

## Bonus Features (+30 Track, Built Live)

1. **Hinglish ordering:** Fluent Roman-script Hinglish understanding & replies (*"kuch spicy veg 300 ke andar bhej do, peanut mat dalna"*, *"do kar do"*, *"haan kar do"*) with identical diet, allergen, budget, and confirmation guardrails.
2. **Live time-of-day & weather suggestions:** `GET /api/context` fetches real-time weather via keyless **Open-Meteo** (cached 15 min per city) + IST time slot on demand via the **Suggest for right now →** button in [ChatPanel.tsx](apps/web/src/components/ChatPanel.tsx) (no stale static clock), grounding Genie's ranking without forcing extra prompts.
3. **Voice ordering (speech in + speech out):** Browser Web Speech API (`en-IN`) mic button with live transcript streaming + toggleable **Voice** reply mode (`speechSynthesis`, markdown & IDs stripped for natural speech) inside [ChatPanel.tsx](apps/web/src/components/ChatPanel.tsx).
4. **Group orders via shared link (`/group/grp_...`):** Host creates a shareable group order from any open restaurant in **Browse**. Friends join without signing up, set their own diet/allergens (enforced per participant in code!), watch the live **SSE** split bill update in real time, and Host locks & places one combined order via the same confirmation ID + `> ₹2,000` gate (with Host-safety warnings for friends' items).

---

## Deployment (`₹0` Free-Tier Architecture)

- **Database:** **Neon Free** (`ap-southeast-1`, Singapore) — auto-wakes in ~1s; no 7-day pause (Supabase Free) or 30-day expiry (Render Free Postgres).
- **All 3 Services on Render Free ([render.yaml](render.yaml)):**
  - `twiggy-genie-api` (Node 22 Web Service, Singapore): set `DATABASE_URL` and `CORS_ORIGINS`.
  - `twiggy-genie-agent` (Python 3.12 Docker Web Service via [apps/agent/Dockerfile](apps/agent/Dockerfile), Singapore — no billing card or autopay required): set `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `TWIGGY_API_URL`, and `CORS_ORIGINS`.
  - `twiggy-genie-web` (Static Site): set `VITE_API_URL` and `VITE_AGENT_URL`.

*(Note: Render Free web services sleep after idle periods; first request after idle takes ~30–50s to wake.)*

---

## AI Usage Log

- **Runtime AI (in the app):** `google-adk[mcp]` with **`gemini-3.5-flash-lite`** (`$0.30/1M` input, `$2.50/1M` output — chosen after testing live model availability on AI Studio where `gemini-2.5-flash` returned `404` for new users). Used for Genie chat and the 46-case eval run.
- **Zero-LLM Pre-filter:** Obviously off-topic questions are short-circuited before calling Gemini using a conservative regex scope guard in [apps/agent/app/guardrails.py](apps/agent/app/guardrails.py) to protect Free-tier RPM/TPM quota.
- **Development Assistance:** Built iteratively with **Google Antigravity** (Gemini) for architecture design, scaffolding, TypeScript/Python implementation, debugging (e.g., `estimated_total_single` budget fix, `seq`-based chat ordering, stateless MCP refactor), eval harness scripting, and documentation.
- **Human Verification & Deterministic Boundaries:** All safety rules (diet, allergens, closed restaurants, `confirmation_id` transactions, `> ₹2,000` gate, prompt-injection sanitization, per-user isolation, rate limits) are implemented and unit-tested in deterministic code, never delegated solely to LLM prompts. Every milestone was verified with unit tests (`apps/api`, `apps/agent`), typechecks/builds (`apps/web`), live Neon/MCP/production smoke tests, and manual incognito QA.

---

## Security & Privacy Notes
- Never commit `.env`, `.env.local`, or `.neon`.
- Restaurant descriptions contain prompt-injection payloads in the dataset; they are sanitized in **both** Node MCP responses and ADK `after_tool_callback`.
- Every cart, confirmation, order, and chat session is strictly scoped to the authenticated user ID.
