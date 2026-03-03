## AI Codebase Intelligence – 30 Day Plan

This file expands the 30‑day execution plan into **daily objectives**. It aligns with the weekly roadmap from the PDF and the detailed Day 1–3 specs you’ve already defined.

### Legend

- **[DONE]** – Implemented in this repo.
- **[PLANNED]** – Not implemented yet.

---

### Week 1 – Core Infrastructure

**Day 1 – Project & Infra Skeleton** **[DONE]**
- Create root project structure (`frontend/`, `backend/`).
- Add `.gitignore`, `README.md`, `.env.example`.
- Initialize Git repository and first commit.
- Backend:
  - Initialize Node/Express project.
  - Add `app.js` with:
    - CORS.
    - JSON body parsing.
    - `/api/health` route.
  - Add `server.js` with:
    - Env loading.
    - MongoDB connection via Mongoose.
    - Server start with logging.
- Frontend:
  - Create Vite React app scaffold.
  - Set up base folders (`app`, `components`, `pages`, `services`, `hooks`, `context`, `utils`, `styles`).

**Day 2 – Repo Ingestion Spine** **[DONE]**
- Backend dependencies:
  - Install `simple-git`, `fs-extra`, `mongoose`, `express`, `cors`, `dotenv`, `nodemon`.
- Data model:
  - Create `Repo` model with:
    - `name`, `githubUrl`, `localPath`, `status`, `totalFiles`, `createdBy`, timestamps.
- API:
  - `POST /api/repos`:
    - Validate GitHub URL.
    - Create repo with `status: pending`.
    - Trigger background cloning (non-blocking).
    - Return repo ID and initial status.
  - `GET /api/repos/:id`:
    - Return `status`, `totalFiles`, `chunkCount` (later), timestamps.
- Services:
  - GitHub clone service:
    - Shallow clone with `--depth=1 --single-branch --no-tags`.
    - Clone into `backend/tmp/repos/<repoId>`.
    - Handle errors and update `status` (`indexing`, `completed`, `failed`).
  - File parser:
    - Walk repo tree.
    - Include only `.js`, `.ts`, `.jsx`, `.tsx`, `.py`, `.java`, `.go`, `.md`.
    - Ignore `node_modules`, `.git`, `dist`, `build`, etc.
    - Skip files > 1 MB.
    - Enforce max total repo size (e.g. 200 MB).
    - Enforce max number of files (e.g. 10,000).

**Day 3 – Intelligent Chunking & Metadata** **[DONE]**
- Install tokenizer:
  - `gpt-3-encoder` and `utils/tokenizer.js` with `countTokens(text)`.
- Chunk model:
  - Create `Chunk` model with:
    - `repoId`, `filePath`, `language`, `content`, `hash`, `tokenCount`, `embedding`, timestamps.
    - Index on `{ repoId, filePath }`.
- Chunking service:
  - Design language-aware splitting:
    - JS/TS: `function`, `class`, `export`, large blocks separated by blank lines.
    - Python: `def`, `class`.
    - Markdown: headings.
    - Fallback: paragraph / blank-line blocks.
  - Token-aware sizing:
    - Target 300–800 tokens per chunk.
    - Hard max 1200 tokens per chunk.
    - For blocks > 1500 tokens, split by paragraphs and, if needed, by character windows.
  - Metadata:
    - Compute `tokenCount` per chunk.
    - Compute `hash` (SHA‑256) per chunk.
  - Limits:
    - Reject / split files that would create extreme chunks.
    - Cap total chunks per repo (e.g. 20k).
  - Persistence:
    - `insertMany` into `Chunk` collection.
    - Update `Repo.chunkCount`.
  - Logging:
    - Log total chunks, average tokens, and largest chunk per repo.

**Day 4 – Embedding Pipeline Design** **[PLANNED]**
- Choose embedding model(s) and dimensionality.
- Design embedding storage schema (in MongoDB or dedicated vector store).
- Define batch size for embedding jobs.
- Design retry and backoff strategy for failed embedding calls.
- Sketch API surface for:
  - “Embed new repo chunks”.
  - “Re-embed changed chunks only”.

**Day 5 – Embedding Implementation (Backend)** **[PLANNED]**
- Implement embedding service abstraction (no direct OpenAI coupling in controllers).
- Implement batch embedding:
  - Fetch chunks without embeddings (or with stale hashes).
  - Call embedding provider in batches.
  - Store embeddings alongside chunk metadata.
- Add safeguards:
  - Rate limits.
  - Circuit breaker for provider failures.
  - Logging for latency and errors.

**Day 6 – Embedding Jobs & Scheduling** **[PLANNED]**
- Introduce a basic job mechanism (even if it’s just in-process queues initially).
- Job types:
  - `EMBED_REPO_CHUNKS`.
  - `REEMBED_CHANGED_CHUNKS`.
- Wire:
  - After `Repo` status becomes `completed` (chunking done), enqueue embedding job.
  - Ensure jobs are idempotent and safe to re-run.

**Day 7 – Week 1 Review & Hardening** **[PLANNED]**
- Review ingestion and chunking performance on:
  - Small repos.
  - Medium repos.
  - Large/bad repos (many files, big binaries, etc.).
- Validate:
  - Chunk size distribution (avg, p95, max).
  - Status flows (`pending → indexing → completed/failed`).
  - Error paths for bad GitHub URLs.
- Document decisions and open questions for Week 2.

---

### Week 2 – Retrieval & QA Engine

**Day 8 – Vector Search Abstraction** **[PLANNED]**
- Define a search interface that hides implementation details (MongoDB Vector Search vs other providers).
- Methods:
  - `indexChunk(chunk)`.
  - `indexChunks(chunks)`.
  - `search(queryEmbedding, k, filters)`.
- Decide on similarity metric and default `k` (e.g. cosine, `k=10`).

**Day 9 – Initial Retrieval Pipeline** **[PLANNED]**
- Implement backend endpoint:
  - `POST /api/query` (internal prototype):
    - Accept: `repoId`, `query`, optional filters.
    - Steps:
      - Embed query.
      - Run vector search.
      - Return matched chunks + metadata (no LLM yet).
- Ensure results are ordered by similarity score and include file paths.

**Day 10 – Similarity Tuning & Filters** **[PLANNED]**
- Add server-side filters:
  - Restrict to a repo or set of repos.
  - Optional language filter.
  - Optional file-path prefix filter.
- Add configurable similarity threshold:
  - Drop low-signal matches.
  - Return “no good context” when below threshold.

**Day 11 – Grounded Answer Schema Design** **[PLANNED]**
- Design prompt “envelope” and response schema (JSON) for QA:
  - Inputs:
    - User question.
    - Top‑K chunks with metadata.
  - Outputs:
    - `answer`.
    - `citations` (file paths + line ranges if available).
    - `reasoning` (concise, optional).
- Define rules for:
  - Citing only from retrieved chunks.
  - Not fabricating file paths or APIs.

**Day 12 – QA Orchestrator (Backend)** **[PLANNED]**
- Implement QA orchestration service:
  - Accept user query + repo context.
  - Call embedding + retrieval.
  - Call LLM with strict system prompt.
  - Parse and validate structured JSON response.
- Add strong logging for:
  - Query.
  - Retrieved chunks.
  - LLM response (for debugging).

**Day 13 – Streaming Responses** **[PLANNED]**
- Implement backend streaming (chunked transfer) for `/api/query`.
- Update plan for frontend:
  - Use `EventSource` / `fetch` streaming / WebSockets (to be chosen).
  - Render partial answers while streaming.

**Day 14 – Week 2 Testing & Tuning** **[PLANNED]**
- Test retrieval + QA on:
  - Repos with clear architectural patterns.
  - Mixed-language repos.
- Measure:
  - Relevance of top‑K results.
  - Failure modes (no relevant chunks, contradictory chunks).
- Adjust:
  - Thresholds.
  - `k` value.
  - Prompt constraints.

---

### Week 3 – Production Depth

**Day 15 – Background Job Queue** **[PLANNED]**
- Replace basic `setImmediate` background work with a more robust queue:
  - Consider `bullmq`, `Agenda`, or a minimal custom queue backed by Mongo.
- Jobs:
  - Repo cloning/indexing.
  - Embedding.
  - Re-indexing.
- Add job monitoring/logging.

**Day 16 – Token Usage Tracking** **[PLANNED]**
- Implement a `Usage` model:
  - Track tokens and cost per:
    - Embedding call.
    - LLM QA call.
  - Aggregate by:
    - `repoId`.
    - `userId`.
- Add hooks in embedding + QA services to record usage.

**Day 17 – Cost Estimation & Limits** **[PLANNED]**
- Add per-repo and per-user soft limits:
  - Maximum tokens per day.
  - Maximum cost per month (configurable).
- Implement:
  - Warning thresholds.
  - Hard stops when limits are exceeded.

**Day 18 – Metrics Dashboard (Backend)** **[PLANNED]**
- Implement backend endpoints for:
  - Usage over time.
  - Per-repo/ per-user cost stats.
  - Indexing status and duration.
  - Error rates.

**Day 19 – Metrics Dashboard (Frontend)** **[PLANNED]**
- Frontend pages/components:
  - Summary dashboard (cards for total repos, total chunks, total tokens, cost).
  - Repo detail view:
    - Status.
    - File count.
    - Chunk count.
    - Last indexed at.
  - Usage charts (basic, even if static at first).

**Day 20 – Diff-Based Re-indexing Strategy** **[PLANNED]**
- Design approach for:
  - Detecting changed files via:
    - Git commits.
    - Chunk hashes.
  - Re-chunking and re-embedding only changed files.
- Implement prototype:
  - Compare new file hash / chunk hashes to stored ones.
  - Queue re-index jobs only for changed items.

**Day 21 – Week 3 Hardening** **[PLANNED]**
- Stress-test:
  - Many simultaneous repos.
  - Many jobs in queue.
  - High query throughput.
- Optimize:
  - DB indexes.
  - Queue concurrency.
  - Logging noise vs signal.

---

### Week 4 – Polish & Deployment

**Day 22 – Security & Rate Limiting** **[PLANNED]**
- Implement:
  - Basic auth (JWT or GitHub OAuth wiring).
  - Rate limiting on:
    - Ingestion endpoints.
    - QA endpoints.
  - Input sanitization and validation across the API.

**Day 23 – Frontend UX for Ingestion** **[PLANNED]**
- Build frontend flows for:
  - Submitting a repo URL.
  - Polling and displaying ingestion + chunking + embedding status.
  - Surfacing errors (too large, too many files, failed clone, etc.).

**Day 24 – Frontend UX for QA** **[PLANNED]**
- Implement:
  - Query input + results view.
  - Display of:
    - Answer text.
    - Cited files and paths.
    - Raw chunks (optional debug view).
  - Streaming UI for partial answers.

**Day 25 – End-to-End QA Scenarios** **[PLANNED]**
- Test complete flow:
  - Ingest repo → chunk → embed → query → answer with citations.
- Document:
  - Example repos.
  - Example questions and expected answers.

**Day 26 – Deployment Pipeline (Backend)** **[PLANNED]**
- Set up:
  - Environment-specific configs.
  - Production MongoDB Atlas cluster with Vector Search (if used).
  - CI/CD pipeline for backend (build + test + deploy).

**Day 27 – Deployment Pipeline (Frontend)** **[PLANNED]**
- Configure:
  - Frontend build and deployment (e.g. Vercel, Netlify, or similar).
  - Environment variables for API base URLs.
  - Basic error monitoring and logging hooks.

**Day 28 – Architecture & Docs** **[PLANNED]**
- Create:
  - High-level architecture diagram (ingestion, chunking, embeddings, retrieval, QA, frontend).
  - Sequence diagrams for:
    - Repo ingestion.
    - Query execution.
  - Written description of major components and trade-offs.

**Day 29 – Final Polish & Cleanup** **[PLANNED]**
- Fix rough edges:
  - Inconsistent logs.
  - Error messages that are too generic.
  - Minor UI issues.
- Clean up:
  - Dead code.
  - TODOs that won’t be addressed in this phase (mark them clearly).

**Day 30 – Readme, Demos, and Handover** **[PLANNED]**
- Write final, detailed `README` describing:
  - Architecture.
  - Key design decisions and trade-offs.
  - Cost model and scaling considerations.
  - How to run locally and in production.
- Prepare:
  - Example demo flows.
  - A short “How to extend this system” section.

