# Lead-Recovery Automation Service

Minimal Node.js service for a lead-recovery offer workflow: intake, deterministic scoring, Stripe webhook, and dashboard metrics. No framework bloat; SQLite + event logging; policy-safe status flags for AI-only operation.

## Requirements

- Node.js 18+
- SQLite (via `better-sqlite3`)

## Setup

1. **Clone or copy the project** into a directory.

2. **Install dependencies**
   ```bash
   cd lead-recovery
   npm install
   ```

3. **Environment**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set:
   - `STRIPE_SECRET_KEY` — Stripe API secret (for future API use).
   - `STRIPE_WEBHOOK_SECRET` — From Stripe Dashboard → Webhooks → your endpoint → Signing secret.
   - `PORT` (optional) — default `3000`.

4. **Initialize database**  
   The server creates the DB and tables on first run. To init explicitly:
   ```bash
   npm run init-db
   ```

5. **Run**
   ```bash
   npm start
   ```
   Server listens on `PORT` (default 3000). Logs are JSON to stdout.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/intake` | Store lead and compute fit score. Body: `name`, `email` (required); `company`, `niche` (optional). Returns stored lead with `score` and `status`. |
| `POST` | `/score` | Compute fit score and decision only. Same body as intake. Returns `{ score, decision }`. |
| `POST` | `/webhook/stripe` | Stripe webhook. On `checkout.session.completed`: marks payment as paid, logs events, triggers kickoff (event logged). Send Stripe webhook URL: `https://your-host/webhook/stripe`. |
| `GET`  | `/dashboard` | JSON metrics: `leads`, `qualified`, `proposals_sent`, `paid_count`, `cash_collected`. |
| `POST` | `/leads/:id/proposal-sent` | Log a “proposal sent” event for lead `:id` (used for `proposals_sent` in dashboard). |

## Database (SQLite)

- **File**: `data/lead-recovery.db` (override with `SQLITE_PATH`).
- **Tables**:
  - `leads` — id, name, company, email, niche, score, status, created_at.  
    `status`: `blocked` | `requires_review` | `approved`.
  - `events` — id, lead_id, type, payload_json, created_at. Every state change and key action is logged here.
  - `payments` — id, lead_id, amount (cents), status, created_at.

## Scoring (deterministic)

- Implemented in `lib/scoring.js`; config in `config/scoring.js`.
- Same inputs always yield the same score (0–100) and decision.
- Decision thresholds: `approved` (≥75), `requires_review` (≥50), else `blocked`.

## Stripe webhook

- Use **Signing secret** from Stripe for `STRIPE_WEBHOOK_SECRET`.
- Webhook handler verifies signature; on `checkout.session.completed` it:
  - Resolves `lead_id` from `client_reference_id` or `metadata.lead_id`.
  - Inserts a row in `payments` with `status = 'paid'`.
  - Logs `payment_received` and `kickoff_triggered` events.
- For Checkout, set `client_reference_id` or `metadata.lead_id` to the lead id when creating the session.

## Policy-safe status flags

- `blocked` — below review threshold; do not advance.
- `requires_review` — human or policy review before approval.
- `approved` — above approval threshold; safe to send proposals and accept payment.

All status transitions and important actions are written to `events` for an auditable log.

## Logging

- Structured JSON logs to stdout: `ts`, `level`, `message`, and optional data.
- `LOG_LEVEL` env: `debug` | `info` | `warn` | `error` (default `info`).

## Example

```bash
# Score only
curl -s -X POST http://localhost:3000/score -H "Content-Type: application/json" \
  -d '{"name":"Jane","company":"Acme","email":"jane@acme.com","niche":"B2B"}'

# Intake (store lead)
curl -s -X POST http://localhost:3000/intake -H "Content-Type: application/json" \
  -d '{"name":"Jane","company":"Acme","email":"jane@acme.com","niche":"B2B"}'

# Dashboard
curl -s http://localhost:3000/dashboard
```
