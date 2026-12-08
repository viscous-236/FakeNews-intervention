# FakeNews Intervention Platform

A full-stack, accountability-driven social publishing platform implementing a wave-based Bayesian reward–penalty reputation framework for misinformation intervention, paired with an asynchronous RoBERTa fake-news classifier, human-in-the-loop moderation, and immutable ledger auditing.

> **Mathematical Core:** $Q_i(w+1) = Q_i(w) + \sigma_i \cdot R_i(w)$ where $R_i(w) = n_i^+(w) - n_i^-(w) + n_i^{\text{adj}}(w)$

Inspired by _"Towards A Platform-Level Reward-Penalty Framework for Misinformation Intervention on Social Media"_, the system strictly separates automated ML risk signaling from human governance: AI predictions advise moderators and warn readers, while reputation rewards and penalties are computed server-side across discrete waves using arbitrary-precision arithmetic (`decimal.js`).

---

## Table of Contents

- [Key Features](#key-features)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Quick Start (Local Development)](#quick-start-local-development)
- [Reputation & Scoring Model](#reputation--scoring-model)
- [Project Structure](#project-structure)
- [Configuration & Environment Variables](#configuration--environment-variables)
- [Available Scripts & CLI Utilities](#available-scripts--cli-utilities)
- [Testing & Verification](#testing--verification)
- [Security, Observability & Operations](#security-observability--operations)
- [Documentation](#documentation)

---

## Key Features

- **Social Publishing & Feeds**: Create posts (20–500 chars) with optional source URLs and up to 4 WebP-transcoded images, edit within a configurable window (`EDIT_WINDOW_MINUTES`), comment, like, reshare with quote commentary, follow/block users, and exchange direct messages.
- **Asynchronous ML Risk Detection**: Posts are queued in PostgreSQL (`detection_results`) and evaluated asynchronously by a Python FastAPI service running `hamzab/roberta-fake-news-classification` (SafeTensors, local offline inference). Detector outages degrade gracefully without blocking posting or feeds.
- **Wave-Based Reputation Engine**:
  - Zero client-side score arithmetic — every score (`q`), sensitivity (`sigma`), tier, and wave projection is computed server-side inside PostgreSQL transactions.
  - Discrete **Reputation Waves** lock finalized outcomes into an immutable ledger (`user_wave_reputation`) verified against 6 mathematical invariants ($I_1$–$I_6$).
  - Transparent `/score` dashboard with step-line wave history (`WaveLedgerChart`), event breakdowns, and server-projected next-wave score.
- **Human-in-the-Loop Governance & Appeals**:
  - Database constraints prevent the AI detector from ever marking a post `fake` autonomously (`auto_real` only applies to low-risk, unflagged posts after a delay window).
  - Admin Review Queue (`/admin/queue`), Post Review Workspace with automated conflict-of-interest enforcement, Appeals Adjudication (`/admin/appeals`), User Management, Audit Logs, Wave Finalization, and System Analytics.
  - Pre-finalization retraction: unliking or deleting a reshare before wave finalization cleanly voids unfinalized events (`interaction_retracted`).
- **Real-Time Updates**: Authenticated WebSocket server (`/ws`) pushing live notifications and direct messages.
- **Production-Grade Hardening**: Argon2id password hashing, SHA-256 hashed `HttpOnly` session cookies, strict `Origin` CSRF validation, Helmet CSP headers, multi-tier rate limiting, Prometheus `/metrics`, Sentry error reporting, and Pino log redaction.

---

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>React 19 SPA (Vite + Tailwind)"]
    API["Core API & Workers<br/>Node.js + Express 5 + WebSocket (:3000)"]
    PG[("PostgreSQL 16<br/>Ledger, Posts, Queue (:5433)")]
    Detector["ML Detector Service<br/>FastAPI + RoBERTa-base (:8001)"]
    S3[("SeaweedFS / S3<br/>Media Storage (:9000)")]
    SMTP[("Mailpit / SMTP<br/>Transactional Mail (:1025)")]

    Browser -- "HTTPS / REST + WS" --> API
    API -- "Transactional SQL" --> PG
    API -- "POST /v1/predict (X-Detector-Key)" --> Detector
    API -- "AWS SDK v3 (WebP Uploads)" --> S3
    API -- "Nodemailer Outbox" --> SMTP
```

### Background Workers (`apps/api/src/index.ts`)
On startup, the API server starts five background loops alongside the HTTP/WebSocket server:
1. **Detection Worker**: Claims `queued` detection rows with lease fencing, calls `POST /v1/predict`, and retries transient failures with configurable exponential backoff.
2. **Auto-Real Job**: Issues narrow `auto_real` assessments for low-risk (`p_fake <= REAL_THRESHOLD_LOW`), unreported posts after `AUTO_REAL_DELAY_MINUTES`.
3. **Wave Scheduler**: Optionally auto-finalizes waves on `WAVE_AUTO_FINALIZE_INTERVAL_HOURS` (disabled when `0`).
4. **Email Outbox**: Delivers queued password-reset and notification emails via SMTP.
5. **Media Cleanup**: Reclaims orphaned uploaded media objects.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 19, TypeScript 5.7, Vite 5, React Router 7, TanStack Query 5, Tailwind CSS 3, Recharts 3, `@fontsource/ibm-plex-sans` & `ibm-plex-mono` |
| **Backend API** | Node.js (22+ / 24), Express 5, TypeScript, Zod, `decimal.js`, `pg`, `ws`, `sharp`, `argon2`, `pino` |
| **Shared Contracts** | `@app/shared` workspace package (Zod schemas & domain enums) |
| **ML Detector** | Python 3.12, FastAPI, Uvicorn, PyTorch 2.5, HuggingFace Transformers, SafeTensors (`hamzab/roberta-fake-news-classification`) |
| **Data & Infra** | PostgreSQL 16 (`node-pg-migrate`), SeaweedFS (S3-compatible object storage), Mailpit (local SMTP) |
| **Testing & QA** | Vitest, Supertest, Testing Library, Pytest, Ruff, Mypy, Playwright, `@axe-core/playwright`, Autocannon |

---

## Prerequisites

- **Node.js**: v22+ (v24 recommended, see [`.nvmrc`](.nvmrc))
- **Docker & Docker Compose**: For PostgreSQL 16, SeaweedFS, Mailpit, and containerized Detector
- **Python 3.12**: Required only if running or testing `services/detector` locally outside Docker

---

## Quick Start (Local Development)

### 1. Clone and Configure Environment

```bash
git clone <repository-url>
cd mini-btp
cp .env.example .env
```

> The defaults in [`.env.example`](.env.example) work out of the box with `docker-compose.yml`.

### 2. Start Infrastructure Services

Start PostgreSQL (`:5433`), SeaweedFS S3 (`:9000`), and Mailpit (`:1025` SMTP / `:8025` UI):

```bash
docker compose up -d postgres seaweedfs mailpit
```

### 3. Install Dependencies & Build Shared Package

```bash
npm ci
npm run build -w packages/shared
```

### 4. Run Database Migrations

```bash
npm run db:migrate
```

### 5. Create an Administrator Account

```bash
npx tsx scripts/create-admin.ts \
  --username admin \
  --email admin@example.com \
  --password "StrongAdminPassword123!" \
  --display-name "Platform Admin"
```

### 6. Start the ML Detector Service

**Option A — Via Docker Compose** *(downloads ~500 MB RoBERTa weights at build time)*:

```bash
docker compose up -d --build detector
```

**Option B — Local Python Virtual Environment**:

```bash
cd services/detector
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python scripts/download_model.py
DETECTOR_API_KEY=test-detector-key PORT=8001 MODEL_DIR=artifacts uvicorn app.main:app --host 0.0.0.0 --port 8001
```

### 7. Start API & Web Dev Servers

```bash
# Terminal 1: Backend API & WebSocket server (http://localhost:3000)
npm run dev:api

# Terminal 2: Frontend Vite dev server (http://localhost:5173)
npm run dev:web
```

Open **[http://localhost:5173](http://localhost:5173)** in your browser, and inspect captured local emails at **[http://localhost:8025](http://localhost:8025)**.

---

## Reputation & Scoring Model

All calculations run inside PostgreSQL transactions using `decimal.js` (`precision: 28`, `ROUND_HALF_EVEN`):

- **Wave Reward ($R$)**: $R_i(w) = n_i^+(w) - n_i^-(w) + n_i^{\text{adj}}(w)$
- **Score Update**: $Q_i(w+1) = Q_i(w) + \sigma_i \cdot R_i(w)$, initialized at $Q_i(1) = 0$ with user sensitivity $\sigma_i \in [0, 1]$.
- **Tiers** (configured via `.env`):
  - `trusted`: $Q \ge 3.000$ (`Q_TRUSTED_MIN`)
  - `neutral`: $-1.500 < Q < 3.000$
  - `low`: $Q \le -1.500$ (`Q_LOW_MAX`)

### Reputation Event Kinds

| Event Kind | Value | Trigger |
|---|---:|---|
| `RESPONSIBLE_POST` | `+1` | Post assessed as `real` (`admin` or `auto_real`), capped per wave (`MAX_RESPONSIBLE_POST_EVENTS_PER_WAVE`) |
| `RESPONSIBLE_RESHARE` | `+1` | Reshare of an `admin`-verified `real` post, capped per wave (`MAX_RESPONSIBLE_RESHARE_EVENTS_PER_WAVE`) |
| `VALID_REPORT` | `+1` | Report on a post subsequently assessed as `fake` by an admin, capped per wave (`MAX_VALID_REPORT_EVENTS_PER_WAVE`) |
| `MISINFO_POST` | `-1` | Flat penalty for the author of an admin-assessed `fake` post (never scales with viral reach) |
| `MISINFO_RESHARE` | `-1` | Reshare of an admin-assessed `fake` post (voided if retracted prior to wave finalization) |
| `MISINFO_LIKE` | `-1` | Like on an admin-assessed `fake` post (voided if unliked prior to wave finalization) |
| `REVERSAL` | `+1` / `-1` | Automatic correction if an assessment is superseded or an appeal is overturned |

### Ledger Invariants ($I_1$–$I_6$)
Administrators and CI can audit the entire ledger at any time via `POST /api/v1/admin/verify-scores` or `npx tsx scripts/verify-scores.ts`:
- **$I_1$**: Wave continuity ($Q_{\text{before}}(w) = Q_{\text{after}}(w-1)$)
- **$I_2$**: Equation 1 & 2 exact parity
- **$I_3$**: Live user $Q$ matches the latest finalized ledger plus eligible/pending state
- **$I_4$**: Sensitivity $\sigma$ consistency
- **$I_5$**: Event count parity between ledger rows and counted `reputation_events`
- **$I_6$**: Immutability of finalized waves (no new events target closed waves)

---

## Project Structure

```text
.
├── apps/
│   ├── api/                        # Express 5 + PostgreSQL 16 API, workers, scoring engine
│   │   ├── src/
│   │   │   ├── db/migrations/      # SQL schema migrations (0001–0006)
│   │   │   ├── detection/          # Detector HTTP client, worker & admin queue controls
│   │   │   ├── jobs/               # Background loops (autoReal, waveScheduler, emailOutbox, mediaCleanup)
│   │   │   ├── middleware/         # Auth, Helmet/CSP, Origin check, rate limiters, Zod validation
│   │   │   ├── modules/            # Feature modules (auth, posts, feed, social, score, governance, admin, messages, etc.)
│   │   │   ├── realtime/           # WebSocket hub and server (/ws)
│   │   │   ├── scoring/            # Pure Equation 1/2 math, event generator, wave finalization, verifier
│   │   │   └── storage/            # S3/SeaweedFS media upload & Sharp WebP processing
│   │   └── test/                   # Vitest integration & security suites (no mocks)
│   └── web/                        # React 19 SPA (Vite + Tailwind + Recharts)
│       ├── src/
│       │   ├── api/                # API client & TanStack Query hooks
│       │   ├── components/         # UI primitives, layout shell, posts, scoring charts, admin components
│       │   ├── pages/              # Route views (Home, PostDetail, Profile, Score, Appeals, Messages, Admin/*)
│       │   └── copy.ts             # Centralized UI copy contract
│       └── DESIGN.md               # Framed-sheet design system & token specification
├── packages/
│   └── shared/                     # Shared TypeScript enums and Zod schemas (@app/shared)
├── services/
│   └── detector/                   # Python 3.12 FastAPI RoBERTa inference microservice
│       ├── app/                    # FastAPI routes (/v1/predict, /healthz, /v1/model-info), preprocessing, model loader
│       ├── artifacts/              # Metadata, thresholds, and downloaded model directory
│       ├── scripts/                # Model downloader, LIAR evaluator, threshold selector
│       └── tests/                  # Pytest unit and contract tests
├── e2e/                            # Playwright E2E + axe-core WCAG 2.1 AA accessibility specs
├── scripts/                        # Operational CLI scripts (create-admin, create-user, backup/restore, load-test, verify)
├── tools/fault-server/             # Real HTTP fault injector used solely for testing detector resilience
├── docs/                           # Architecture decisions, security threat model, datasets, OpenAPI, deployment guide
└── docker-compose.yml              # Local Postgres 16, SeaweedFS S3, Mailpit, and Detector containers
```

---

## Configuration & Environment Variables

See [`.env.example`](.env.example) for the complete annotated configuration. Key settings include:

| Variable | Description | Default / Local Value |
|---|---|---|
| `PORT` | Express API listening port | `3000` |
| `APP_ORIGIN` | Allowed origin for CORS/CSRF `Origin` checks and links | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL 16 connection string | `postgresql://postgres:postgres@localhost:5433/app` |
| `DETECTOR_URL` | Base URL of the FastAPI detector service | `http://localhost:8001` |
| `DETECTOR_API_KEY` | Shared secret sent via `X-Detector-Key` header | `test-detector-key` |
| `FAKE_THRESHOLD_HIGH` / `REAL_THRESHOLD_LOW` | Probability thresholds for `likely_fake` / `likely_real` bands | `0.65` / `0.35` |
| `PUBLIC_SCORE_VISIBILITY` | `tier_only` (private $Q$) or `full` (displays $Q$ publicly alongside names) | `tier_only` |
| `S3_ENDPOINT` / `S3_BUCKET` | S3-compatible endpoint and bucket (SeaweedFS / R2) | `http://localhost:9000` / `app-media` |
| `SMTP_HOST` / `SMTP_PORT` | SMTP host and port (Mailpit locally) | `localhost` / `1025` |
| `METRICS_TOKEN` | Bearer token required for `GET /metrics` (mandatory in production) | — |
| `SENTRY_DSN` | Optional Sentry DSN for error tracking | — |

---

## Available Scripts & CLI Utilities

### Root Workspace Scripts

| Command | Purpose |
|---|---|
| `npm run dev:api` | Start API server with `tsx watch` (`http://localhost:3000`) |
| `npm run dev:web` | Start Vite frontend dev server (`http://localhost:5173`) |
| `npm run build` | Build `@app/shared`, `@app/api` (including migration copy), and `@app/web` |
| `npm run lint` | Run ESLint across the repository |
| `npm run format:check` | Check formatting with Prettier |
| `npm run typecheck` | Run TypeScript checks across all workspaces |
| `npm test` | Run Vitest suites across all workspaces |
| `npm run db:migrate` | Apply SQL migrations to the configured `DATABASE_URL` |
| `npm run docs:openapi` | Regenerate [`docs/openapi.yaml`](docs/openapi.yaml) |

### Operational & Verification Scripts

```bash
# Create a standard user (or pass --admin)
npx tsx scripts/create-user.ts --username alice --email alice@example.com --password "Password123!" --display-name "Alice"

# Create an admin user
npx tsx scripts/create-admin.ts --username admin --email admin@example.com --password "AdminPass123!" --display-name "Admin"

# Audit all reputation invariants (I1-I6)
npx tsx scripts/verify-scores.ts

# Run full end-to-end verification (Postgres, Detector, Post, Assessment, Wave Rollover, Invariants)
npx tsx scripts/verify-full-system.ts

# Run concurrent API benchmark with autocannon
npx tsx scripts/load-test.ts
```

---

## Testing & Verification

The project enforces a **no-mock policy** across backend tests: API integration suites execute against real PostgreSQL 16 (`app_test` on `:5433`), SeaweedFS (`:9000`), Mailpit (`:1025`), and the real ML detector container (`:8001` or `:18001`). Only detector fault-handling tests use the local HTTP fault server (`tools/fault-server`).

### 1. Backend & Frontend Suites (Vitest)

```bash
# Ensure Docker services (postgres, seaweedfs, mailpit, detector) are running
npm test

# Run API tests with coverage (scoring engine targets 100% coverage)
npm run test:coverage -w apps/api

# Run detector fault-handling tests only
npm test -w apps/api -- test/detection

# Run Web UI unit/component tests
npm test -w apps/web
```

> If you run the dedicated detector test container on port `18001`, set `DETECTOR_URL=http://127.0.0.1:18001` and `REAL_DETECTOR_CONTAINER=fakenews-detector-tests` so lifecycle restart tests can manage it.

### 2. Detector Microservice Tests (Pytest, Ruff, Mypy)

```bash
cd services/detector
pytest -q
ruff check .
mypy app
```

### 3. End-to-End & Accessibility Tests (Playwright + axe-core)

Validates user journeys and WCAG 2.1 AA compliance across auth, feeds, social interactions, admin review, appeals, and wave finalization:

```bash
npx playwright test
```

---

## Security, Observability & Operations

- **Health & Readiness Probes**:
  - `GET /healthz` — Liveness probe (`200 {"status":"ok"}`)
  - `GET /readyz` — Readiness probe verifying PostgreSQL connectivity, applied migrations, and live detector status (`{ db, migrations, detector }`)
- **Prometheus Metrics**: `GET /metrics` exposes process metrics, `http_requests_total`, and `http_request_duration_seconds` guarded by `Authorization: Bearer <METRICS_TOKEN>`.
- **Database Backups & Restore**:
  ```bash
  # Create a compressed pg_dump archive in backups/
  ./scripts/backup.sh

  # Restore from a dump archive
  ./scripts/restore.sh backups/<backup_file>.dump
  ```
- **Production Deployment**: See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for Render, Neon PostgreSQL, Cloudflare R2, and detector container build instructions.

---

## Documentation

- [`docs/DECISIONS.md`](docs/DECISIONS.md) — Architecture and policy decisions (`DEC-001` through `DEC-017`)
- [`docs/SECURITY.md`](docs/SECURITY.md) — Threat model, authentication specs, CSP, rate limits, and invariants
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Container setup, memory footprint, and production deployment guide
- [`docs/DATASETS.md`](docs/DATASETS.md) — LIAR benchmark evaluation dataset documentation and limitations
- [`docs/openapi.yaml`](docs/openapi.yaml) — OpenAPI specification for the REST API
- [`services/detector/MODEL_CARD.md`](services/detector/MODEL_CARD.md) — RoBERTa model card, label mapping, and preprocessing pipeline
- [`apps/web/DESIGN.md`](apps/web/DESIGN.md) — UI design system tokens, typography, and accessibility checks
- [`plan/feature-reward-penalty-platform-1.md`](plan/feature-reward-penalty-platform-1.md) — Master implementation specification and traceability matrix
