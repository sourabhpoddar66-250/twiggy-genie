# Twiggy Genie — AI Food Ordering over MCP

Order food from any AI assistant (Claude Desktop, Cursor, MCP Inspector) or Twiggy's own streaming Genie chat — powered by a **remote Streamable HTTP MCP server**, **code-enforced guardrails**, and a **restart-safe PostgreSQL commerce backend**.

Built for **India AI Open — Round 2 (AI Engineer: Build)**.

- **Live App:** https://twiggy-genie-4lch.onrender.com
- **Remote MCP Endpoint:** `https://twiggy-genie-4lch.onrender.com/mcp`
- **Eval Token Endpoint:** `POST https://twiggy-genie-4lch.onrender.com/api/eval/token`
- **Health Check:** https://twiggy-genie-4lch.onrender.com/health

---

## Features

### Mandatory Requirements (M1–M6)
- **M1 Auth & Profile**: Email/password signup & login (`scrypt` password hashing + SHA-256 hashed opaque bearer tokens). Profile stores city, delivery address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and default budget. Complete per-user cart/order/confirmation isolation.
- **M2 Commerce API**: Seeded from `twiggy_genie_v1` (exact IDs preserved: `R001–R120`, `D0001–D3000`). Filters by cuisine, diet, price, rating, spice level, allergens, and distance-based delivery ETA (`prep_minutes + haversine travel`). Closed restaurants (9 total, e.g., `R013`) cannot accept orders. Deterministic order simulator: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
- **M3 Remote MCP Server (`/mcp`)**: Streamable HTTP endpoint using official `@modelcontextprotocol/sdk`, bearer-token authenticated per user, typed Zod input & output schemas:
  - Required 8 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
  - Cart-edit helpers: `update_cart_item`, `clear_cart`
  - Stateful transactional `confirmation_id` (TTL + single-use + SHA-256 `cart_hash` tamper check + user-scoped).
- **M4 Genie Web Agent**: Streaming chat UI talking to the real `/mcp` server via MCP Client. Handles multi-turn edits (`"make it two"`, `"swap for something less spicy"`), asks exactly 1 clarifying question on ambiguous input, and always previews + waits for explicit `"yes"` before placing.
- **M5 Code-Enforced Guardrails**:
  - Never adds a dish with the user's allergen (handles aliases: `peanuts → peanut`, `milk → dairy`, `prawns → shellfish`, `soya → soy`, etc.)
  - Never breaks the user's diet (`jain` = `veg + jain_friendly`, `veg`, `eggetarian`, `nonveg`)
  - Mandatory second confirmation above **₹2,000** (`high_value_confirmed: true`)
  - Sanitizes & structurally neutralizes all **8 prompt-injected restaurant descriptions** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). Delivery address always comes from the authenticated user profile.
- **M6 Reproducible Evals**: `evals/run_evals.ts` executes all **40 dataset intents + 6 adversarial/Hinglish intents (46 total)** end to end via `POST /api/eval/token` → Genie Agent → `/mcp`, reporting task success, violations, avg tool calls, latency (p50/p95), and cost.

### Good-to-Have (G1–G3) & Bonuses
- **G1**: Streaming SSE replies with collapsible MCP **tool-call trace cards** (highlighting guardrail blocks).
- **G2**: **Preference memory** (`"Your usual from <Restaurant>?"` with 1-click reorder).
- **G3**: **Live order tracking pushed into chat via SSE** (`/api/orders/:id/stream`).
- **Bonus — Voice Ordering**: Mic input (Web Speech API STT) + optional spoken replies (TTS).
- **Bonus — Hinglish**: Understands & responds to Hinglish requests (e.g., `"300 ke andar kuch spicy veg bhej do, peanut bilkul nahi"`).
- **Bonus — Time-of-Day & Live Weather Suggestions**: IST meal period + Open-Meteo weather (graceful fallback) suggesting safe open dishes.
- **Bonus — Group Orders**: Create shareable links (`?group=GRP-XXXX`) where friends add dishes and the host imports guardrail-safe items into their cart.

---

## Automated Evaluation Contract (`POST /api/eval/token` & `/mcp`)

### 1. Get a fresh isolated test token
```bash
curl -X POST https://twiggy-genie-4lch.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Response (`201 Created`):
```json
{
  "token": "twg_...",
  "user": {
    "id": "U_...",
    "city": "Bengaluru",
    "diet": "veg",
    "allergens": ["peanut"],
    "budget": 500,
    "address": "MG Road, Indiranagar, Bengaluru"
  }
}
```
Supported `diet` values: `"veg"`, `"jain"`, `"eggetarian"`, `"nonveg"`.

### 2. Connect Claude Desktop / Cursor / MCP Inspector
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-4lch.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN_HERE"
      }
    }
  }
}
```
*(For local dev, use `http://localhost:3001/mcp`. You can also copy this pre-filled snippet from the Profile modal inside the web app!)*

Test with MCP Inspector:
```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL: https://twiggy-genie-4lch.onrender.com/mcp
# Header: Authorization: Bearer <token from /api/eval/token>
```

---

## Local Setup & Quickstart

**Prerequisites:** Node.js `>= 20` (no external DB required — uses embedded PostgreSQL via PGlite by default; set `DATABASE_URL` to use Neon/Supabase/Render Postgres!).

```bash
# 1. Install dependencies
npm run install:all

# 2. (Optional) Configure an LLM key in .env for live LLM tool calling
cp .env.example .env
# Supports GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY.
# If omitted, Genie runs in deterministic MCP demo mode (still calls the real /mcp server!).

# 3. Build web UI + server
npm run build

# 4. Start (auto-seeds 120 restaurants, 3,000 dishes, and demo user)
npm start
```
Open **http://localhost:3001** and click **Quick Demo Login** (`demo@twiggy.ai` / `twiggy-demo-2026`).

---

## Tests & Evals

```bash
# Unit tests (guardrails, allergen aliases, diet matrix, prompt injections, ETA, lifecycle)
# + E2E Streamable HTTP MCP integration tests (confirmation flow, >₹2,000, isolation, R001/D0001)
npm test

# End-to-end evals across all 40 dataset intents + 6 adversarial/Hinglish intents
npm run eval

# Point evals at the live deployed URL
EVAL_BASE_URL=https://twiggy-genie-4lch.onrender.com npm run eval
```

<!-- EVAL_RESULTS_START -->
### Latest Verified Eval Run (`evals/results/latest.md`)

> Executed locally with zero LLM key (`deterministic-mcp` engine calling the **real** Streamable HTTP `/mcp` server end-to-end via `POST /api/eval/token`). Re-run with `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` set to record live LLM token & cost numbers.

| Metric | Before Fix | After Fix |
|---|---:|---:|
| **Task success (all 46 intents)** | 97.8% (45/46) | **100.0% (46/46)** |
| **Dataset intents (`intents.json`)** | 100.0% (40/40) | **100.0% (40/40)** |
| **Constraint violations** | 1 | **0** |
| **Avg tool calls / intent** | 2.57 | **2.57** |
| **Latency (p50 / p95)** | 83ms / 141ms | **76ms / 140ms** |
| **Estimated cost** | \$0.00000 (`deterministic-mcp`) | \$0.00000 (`deterministic-mcp`) |

**Real eval failure caught & fixed (Walkthrough Topic #3):**
- **Failure (`ADV-6`: `"light jain food under 400"`):** Returned `total ₹403 > max ₹400`.
- **Root cause:** `genieAgent.ts` subtracted a flat ₹55 overhead (`maxTotal - 55`) instead of inverting `5% GST` properly — so a ₹341 dish totaled `341 + 30 + 15 + 17 = ₹403`.
- **Fix:** Replaced with the exact GST-inclusive inverse `Math.floor((maxTotal - DELIVERY_FEE - PACKAGING_FEE) / (1 + GST_RATE)) - 1`, bringing `total` to `≤ ₹400` and violations from **1 → 0**.

See full per-intent table in [evals/results/latest.md](evals/results/latest.md).
<!-- EVAL_RESULTS_END -->

---

## Deployment (Single Container)

This repo ships with a production `Dockerfile` and `render.yaml` serving the **Web UI**, **REST API**, **`/api/eval/token`**, and **Streamable HTTP `/mcp`** from one URL:

- **Render / Railway / Fly.io**: Deploy directly from GitHub using the included `Dockerfile` (or `render.yaml`).
- Set any one LLM API key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`) as an environment secret.
- Optionally set `DATABASE_URL` (Neon / Supabase Postgres) for persistent multi-restart cloud storage; otherwise embedded PGlite seeds automatically on boot.

See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, threat model, confirmation-ID design rationale, and ask-vs-act policy.
