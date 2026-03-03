## AI Codebase Intelligence

Production-oriented GitHub repository indexing + RAG system:

- Ingest a GitHub repo (async queue)
- Parse + filter source files
- Intelligent chunking (token-aware)
- Embeddings stored in MongoDB Atlas Vector Search
- Hybrid retrieval (vector + keyword + diversity)
- Grounded answers with sources
- Streaming responses (SSE)
- Redis caching + daily guardrails
- Admin metrics dashboard

---

## 30-Day Roadmap

- **Week 1 – Core Infrastructure**
  - Set up MERN stack project structure.
  - Implement authentication (JWT or GitHub OAuth).
  - Configure MongoDB Atlas (later with Vector Search).
  - Build repository ingestion (clone, parse, ignore binaries).
  - Design intelligent chunking strategy (function/class level).
  - Batch embeddings and store with metadata.

- **Week 2 – Retrieval & QA Engine**
  - Implement vector search with top‑K retrieval.
  - Tune similarity thresholds.
  - Design grounded system prompt with citation enforcement.
  - Return structured JSON responses.
  - Implement streaming responses to frontend.

- **Week 3 – Production Depth**
  - Add background job queue for async indexing.
  - Track token usage and cost estimation.
  - Create dashboard for usage metrics.
  - Implement diff‑based re‑indexing strategy.

- **Week 4 – Polish & Deployment**
  - Add rate limiting and security controls.
  - Improve UI/UX and indexing status indicators.
  - Deploy frontend and backend.
  - Create architecture diagram.
  - Write detailed README with trade‑offs and cost analysis.

**End Goal:** A deployed AI-powered platform that indexes GitHub repositories, performs intelligent retrieval, answers architectural questions with grounded citations, tracks token costs, and demonstrates production-grade system design.

---

## Current Progress Snapshot

- **Day 1 – Project & Infra**
  - **Status**: ✅ Completed
  - **Done**:
    - Clean root structure with `frontend/` and `backend/`.
    - Base `.gitignore`, `.env.example`, and initial `README`.
    - Backend Express app with `/api/health`, CORS, JSON parsing.
    - MongoDB connection via Mongoose and env config.
    - Basic folder structure for controllers, services, routes, models, middleware, utils (frontend and backend).

- **Day 2 – Repo Ingestion Spine**
  - **Status**: ✅ Completed
  - **Done**:
    - Installed `simple-git` and `fs-extra`.
    - `Repo` model with `name`, `githubUrl`, `localPath`, `status`, `totalFiles`, `createdBy`, timestamps.
    - `POST /api/repos` to accept a GitHub URL, validate, create a repo record with `status: pending`, and queue background cloning.
    - `GET /api/repos/:id` to check `status`, `totalFiles`, timestamps (for progress UI later).
    - Git clone service with:
      - Shallow clone (`--depth=1 --single-branch --no-tags`).
      - Local clone path under `backend/tmp/repos/<repoId>`.
      - Clean error handling and `status` transitions (`pending → indexing → completed/failed`).
    - File parsing engine that:
      - Walks the repo tree.
      - Keeps only `.js`, `.ts`, `.jsx`, `.tsx`, `.py`, `.java`, `.go`, `.md`.
      - Ignores `node_modules`, `.git`, `dist`, `build`, etc.
      - Skips files > 1 MB and caps total repo size.
      - Enforces a max file count (10,000).

- **Day 3 – Chunking & Metadata**
  - **Status**: ✅ Completed
  - **Done**:
    - `Chunk` model with `repoId`, `filePath`, `language`, `content`, `hash`, `tokenCount`, `embedding`, timestamps, plus index on `{ repoId, filePath }`.
    - Tokenizer utility using `gpt-3-encoder` with `countTokens(text)` helper.
    - Intelligent chunking service that:
      - Splits code by semantic boundaries:
        - JS/TS: `export`, `class`, `function`, large blocks separated by blank lines.
        - Python: `def`, `class`.
        - Markdown: headings.
        - Fallback: paragraph / blank-line chunks.
      - Targets **300–800 tokens** per chunk with **hard max 1200**.
      - Further splits overly large blocks (paragraph-based and, if needed, by character window).
      - Computes:
        - `tokenCount` (via tokenizer).
        - `hash` (SHA‑256) per chunk for later change detection.
      - Enforces:
        - Hard cap of **20,000 chunks per repo**.
      - Persists chunks with `insertMany`.
    - Repo update:
      - `Repo.chunkCount` added and updated after chunking.
      - Logging of:
        - `totalChunks`
        - `avgTokensPerChunk`
        - `maxTokens` (largest chunk)

- **Days 4–11**
  - **Status**: ✅ Completed
  - **Done**:
    - Embeddings + vector search
    - Retrieval + QA engine
    - Streaming + frontend integration
    - Queue-based indexing + rate limiting
    - Usage + cost tracking + caching + admin metrics

- **Days 12–30**
  - **Status**: ⏳ Planned

---

## Project structure

- `backend/` – Express API + worker + queue + ingestion pipeline
- `frontend/` – Vite + React + Tailwind UI

---

## Environment setup

Copy `.env.example` → `.env` at repo root and fill at least:

- `MONGO_URI`
- `REDIS_URL`
- `OPENAI_API_KEY`

If you want real cost numbers, set:

- `LLM_PROMPT_COST_PER_1K_USD`
- `LLM_COMPLETION_COST_PER_1K_USD`
- `EMBEDDING_COST_PER_1K_USD`

---

## Docker (one command)

Prereqs: Docker Desktop.

```bash
docker-compose up --build
```

- Frontend: `http://localhost:3000`
- Backend: `http://localhost:5000`
- Health: `GET http://localhost:5000/api/health`
- Admin: `http://localhost:3000/admin`

---

## Manual run (local dev)

1. Start Redis.
2. Backend API:
   - `cd backend && npm install && npm run dev`
3. Worker:
   - `cd backend && npm run worker`
4. Frontend:
   - `cd frontend && npm install && npm run dev`

---

## API endpoints (quick)

- `POST /api/repos` – enqueue indexing job
- `POST /api/repos/:id/sync` – enqueue incremental sync job
- `GET /api/repos` – list repos
- `GET /api/repos/:id` – repo status
- `GET /api/repos/:id/usage` – usage + cache hit rate per repo
- `POST /api/repos/:repoId/query` – JSON answer
- `GET /api/repos/:repoId/query-stream?question=...` – streaming answer (SSE)
- `GET /api/admin/metrics` – system metrics
- `GET /api/admin/metrics/daily?days=7` – daily time series
- `GET /api/health` – DB/Redis/queue status + uptime

---

## Live demo URL

Add your deployment URL here after deploying (Render/Railway/Fly/etc).

