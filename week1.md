## Week 1 (Days 1–7) — What we built + beginner instructions

This file is a **beginner-friendly** summary of Week 1 and how to run everything locally.

---

### Prerequisites (install these first)

- **Node.js**: latest LTS recommended
- **MongoDB Atlas** account (free tier is fine)
- **Redis** (required for BullMQ queue)
  - Windows options:
    - Run Redis in Docker (recommended)
    - Or use a local Redis install if you already have it

---

## Day 1 — Project foundation (DONE)

### What we did

- Created the clean root structure:
  - `frontend/`
  - `backend/`
- Added:
  - `.gitignore`
  - `README.md`
  - `.env.example`
- Initialized backend Express foundation:
  - `backend/src/app.js` with:
    - CORS
    - JSON parsing
    - `GET /api/health`
  - `backend/src/server.js` with:
    - env loading
    - MongoDB connection
    - server start
- Created a scalable folder structure for a GenAI MERN project (controllers/services/routes/models/middleware/utils/etc).

### How to verify

- After `.env` is set (see “Environment variables”), run:
  - `cd backend && npm run dev`
  - Visit `GET http://localhost:5000/api/health` → should return `{ "status": "ok" }`

---

## Day 2 — Repo ingestion (DONE)

### What we did

- Added cloning + file parsing:
  - Accept a GitHub repo URL
  - Shallow clone (`--depth=1`)
  - Parse only code-like files:
    - `.js .ts .jsx .tsx .py .java .go .md`
  - Ignore noisy directories:
    - `node_modules`, `.git`, `dist`, `build`, etc.
  - Enforced safety:
    - skip files > 1MB
    - cap repo total size (200MB)
    - cap number of files (10,000)
- Added `Repo` model:
  - name, githubUrl, localPath, status, totalFiles, createdBy, timestamps

### Day 2 steps (with purpose — “what is happening?”)

#### Step 1 — Install required packages

- **Command**
  - `cd backend && npm install simple-git fs-extra`
- **Purpose**
  - **`simple-git`**: a Node wrapper around Git so your server/worker can **clone repositories** programmatically.
  - **`fs-extra`**: file utilities (copy/remove/ensureDir/readFile) so you can safely **walk the cloned repo on disk**.

#### Step 2 — Create `Repo` model

- **File**
  - `backend/src/models/Repo.model.js`
- **Stores**
  - `name`: repo display name
  - `githubUrl`: the repo URL user submitted
  - `localPath`: where it was cloned on disk
  - `status`: tracks progress (you will use this for UI + job safety)
  - `totalFiles`: number of valid code files detected
  - `createdBy`: reserved for auth later
- **Purpose**
  - This is the “receipt” of ingestion. Without status + counts, you can’t debug indexing or show progress.

> Note: we started with a simpler status set (pending/indexing/completed/failed) and later expanded it to production-friendly states:
> `pending → indexing → chunked → embedding → ready → failed`.

#### Step 3 — Create repo route

- **File**
  - `backend/src/routes/repo.routes.js`
- **Endpoint**
  - `POST /api/repos`
- **Body**

```json
{ "githubUrl": "https://github.com/user/repo" }
```

- **Purpose**
  - This endpoint is the “ingestion trigger”. It validates input, creates a `Repo` record, and starts indexing (later moved into a queue for Day 7).

#### Step 4 — Build clone service

- **File**
  - `backend/src/services/github.service.js`
- **What it does**
  - Creates a local folder: `backend/tmp/repos/<repoId>`
  - Runs a shallow clone:
    - `--depth=1 --single-branch --no-tags`
- **Purpose**
  - Shallow clone avoids wasting disk and time on full Git history.
  - Local path becomes the workspace for parsing + chunking.

#### Step 5 — File parsing engine

- **File**
  - `backend/src/services/fileParser.service.js`
- **What it does**
  - Walks the repo folder and only keeps:
    - `.js .ts .jsx .tsx .py .java .go .md`
  - Ignores:
    - `.git`, `node_modules`, `dist`, `build`, binaries
  - Enforces safety:
    - skip files > 1MB
    - cap repo total size
    - cap max files (10,000)
- **Purpose**
  - This is your “signal extraction” stage: turn a repo into a clean list of code files without noise.

#### Step 6 — Update repo metadata + status

- **What it does**
  - Saves `totalFiles`
  - Updates status through the pipeline stages
  - On failure: marks status `failed` and logs the reason
- **Purpose**
  - Status and counts make your system observable and recoverable.

#### Step 7 — Repo status endpoint

- **Endpoint**
  - `GET /api/repos/:id`
- **Returns**
  - `status`, `totalFiles`, `createdAt` (and later `chunkCount`)
- **Purpose**
  - This is how the frontend can show progress and disable querying until the repo is ready.

### Day 2 deliverables (what “done” means)

- ✅ Repo cloning works
- ✅ Shallow clone only
- ✅ File filtering works
- ✅ Valid file count tracked
- ✅ Status tracking
- ✅ Clean error handling (failed repos are marked failed, not crashing the server)

### How to verify

- `POST /api/repos` with body:

```json
{ "githubUrl": "https://github.com/user/repo" }
```

- Then poll:
  - `GET /api/repos/:id`

---

## Day 3 — Intelligent chunking (DONE)

### What we did

- Added token counter:
  - `gpt-3-encoder`
  - `countTokens(text)` helper
- Added `Chunk` model:
  - repoId, filePath, language, content, hash (SHA-256), tokenCount, embedding (empty), embeddedAt
  - index on `{ repoId, filePath }`
- Built intelligent chunking:
  - JS/TS: split by function/class/export boundaries
  - Python: split by def/class
  - Markdown: split by headings
  - Token-aware sizing:
    - target 300–800 tokens
    - hard max 1200 tokens
  - Caps:
    - max chunks per repo (20,000)
- Stored chunks in MongoDB.

### Day 3 steps (with purpose)

#### Step 1 — Create `Chunk` model

- **File**
  - `backend/src/models/Chunk.model.js`
- **Stores**
  - `repoId`, `filePath`, `language`, `content`, `hash`, `tokenCount`, `embedding` (empty initially), timestamps
- **Purpose**
  - The chunk is the “knowledge unit” you will embed and retrieve. Indexes let you re-index efficiently later.

#### Step 2 — Token counter utility

- **Install**
  - `cd backend && npm install gpt-3-encoder`
- **File**
  - `backend/src/utils/tokenizer.js`
- **Purpose**
  - Token-aware chunking prevents overflows and keeps retrieval efficient. Without token counts, chunk size is guesswork.

#### Step 3 — Intelligent chunking strategy

- **File**
  - `backend/src/services/chunking.service.js`
- **How it chunks**
  - JS/TS: by function/class/export boundaries + blank-line blocks
  - Python: by def/class
  - Markdown: by headings
  - If a block > 1500 tokens: split further by paragraphs
- **Targets**
  - 300–800 tokens per chunk
  - hard max 1200 tokens
- **Purpose**
  - Better chunks → better retrieval → fewer hallucinations → lower cost.

#### Step 4 — Metadata enrichment (hashing)

- **Hash**
  - SHA‑256 of chunk content
- **Purpose**
  - Lets you detect changes later and re-embed only changed chunks.

#### Step 5 — Store chunks in DB + log distribution

- **What happens**
  - `insertMany` chunks into MongoDB
  - update `Repo.chunkCount`
  - log: total chunks, avg tokens, largest chunk
- **Purpose**
  - This is your quality control for chunk size.

#### Step 6 — Hard limits

- Reject files > 1MB
- Reject repos > 10,000 files
- Cap max chunks per repo (20k)
- **Purpose**
  - Prevents “Linux kernel repo” from crashing your server and burning your wallet.

### How to verify

- After indexing completes, confirm `chunkCount` on repo and `chunks` in MongoDB:
  - `Repo.chunkCount` should be > 0 for real repos

---

## Day 4 — Embeddings + Atlas Vector Search (DONE)

### What we did

- Installed OpenAI SDK and created:
  - `embedding.service.js` (batch embedding)
- Stored embeddings on `Chunk.embedding` and timestamped with `embeddedAt`.
- Enforced repo lifecycle statuses:
  - `pending → indexing → chunked → embedding → ready → failed`
- MongoDB Atlas Vector Search is used for retrieval:
  - `$vectorSearch` on `Chunk.embedding`

### Day 4 steps (with purpose)

#### Step 1 — Create vector index in MongoDB Atlas

- **Collection**
  - `chunks`
- **Index name**
  - `chunk_embedding_index`
- **Field**
  - `embedding`
- **Dimensions**
  - Must match the embedding model (we use **1536** for `text-embedding-3-small`)
- **Purpose**
  - This index is what makes semantic search fast. If dims mismatch, vector search breaks.

#### Step 2 — Install LLM SDK

- `cd backend && npm install openai`
- **Purpose**
  - Gives the backend a standard client for embedding + chat calls.

#### Step 3 — Embedding logic

- **File**
  - `backend/src/services/embedding.service.js`
- **Rules implemented**
  - trim text
  - skip empty chunks
  - batch requests (default 50)
  - store `embeddedAt`
- **Purpose**
  - Batching is how you scale and keep costs predictable.

#### Step 4 — Batch embedding pipeline

- **Function**
  - `embedRepoChunks(repoId)`
- **Purpose**
  - Embeds every chunk for a repo and persists embeddings in bulk (fast + reliable).

#### Step 5 — Repo lifecycle status transitions

- `pending → indexing → chunked → embedding → ready → failed`
- **Purpose**
  - Clean states make UI + debugging easy and prevent “half indexed” chaos.

### Atlas setup (beginner steps)

1. Create a MongoDB Atlas cluster.
2. Create a database user + allow your IP.
3. Put your Mongo connection string into `.env` as `MONGO_URI`.
4. Create a Vector Search index on **chunks** collection:
   - Index name: `chunk_embedding_index`
   - Field path: `embedding`
   - Type: `knnVector`
   - Dimensions: **1536** (matches `text-embedding-3-small`)
   - Similarity: cosine (recommended)

Example index definition:

```json
{
  "fields": [
    {
      "type": "knnVector",
      "path": "embedding",
      "numDimensions": 1536,
      "similarity": "cosine"
    }
  ]
}
```

---

## Day 5 — Retrieval + Answer Engine (RAG) (DONE)

### What we did

- Retrieval service:
  - vector search filtered by repoId
  - returns top-K chunks with similarity scores
- Context builder:
  - packs retrieved chunks into context up to a token limit (default ~4000)
- QA service:
  - builds grounded prompt
  - calls LLM
  - returns structured result (`answer`, `sources`)
  - hallucination guard:
    - sources are filtered to only file paths that exist in retrieved chunks

### Day 5 steps (with purpose)

#### Step 1 — Retrieval service

- **File**
  - `backend/src/services/retrieval.service.js`
- **Purpose**
  - Vector search finds the most relevant code chunks for a question (this is the “R” in RAG).

#### Step 2 — Context window management

- **Function**
  - `buildContext(chunks, maxTokens=4000)`
- **Purpose**
  - Prevents dumping too much context and blowing the model’s context window.

#### Step 3 — Prompt rules (anti-hallucination)

- **File**
  - `backend/src/constants/prompts.js`
- **Purpose**
  - Forces grounding and forces “Not found in repository” when context is missing.

#### Step 4 — QA service

- **File**
  - `backend/src/services/qa.service.js`
- **Purpose**
  - Orchestrates: embed question → retrieve chunks → build context → call LLM → validate JSON → guard citations.

#### Step 5 — API endpoint

- `POST /api/repos/:repoId/query`
- **Purpose**
  - The “ask a repo a question” endpoint.

#### Step 6 — Hallucination guard

- Ensures returned sources match retrieved file paths.
- **Purpose**
  - Prevents “confident wrong file paths”.

### How to verify

- After repo is `ready`, call:
  - `POST /api/repos/:repoId/query`

Body:

```json
{ "question": "Where is authentication handled?" }
```

---

## Day 6 — Frontend + streaming UX (DONE)

### What we did

- Backend streaming endpoint:
  - SSE: `GET /api/repos/:repoId/query-stream?question=...`
  - streams tokens in real time
  - ends with a `done` event including sources and timings
- Frontend:
  - React + Vite setup
  - TailwindCSS-only UI (no custom CSS rules)
  - Light/Dark theme toggle (persisted via `localStorage`)
  - Dashboard:
    - add repo by URL
    - view status
    - chat is disabled unless repo is `ready`
  - Chat UI:
    - streaming answer
    - sources listed under the answer

### Day 6 steps (with purpose)

#### Step 1 — Streaming backend (SSE)

- `GET /api/repos/:repoId/query-stream?question=...`
- **Purpose**
  - Streams tokens in real-time so the UI feels instant (modern LLM UX).

#### Step 2 — Chat UI components

- `frontend/src/components/chat/ChatInput.jsx`
- `frontend/src/components/chat/ChatMessage.jsx`
- `frontend/src/components/chat/ChatWindow.jsx`
- **Purpose**
  - Clean separation: UI components stay simple; streaming logic lives in a hook.

#### Step 3 — Streaming hook

- `frontend/src/hooks/useStreaming.js`
- **Purpose**
  - Owns EventSource lifecycle, streaming state, and errors.

#### Step 4 — Sources display

- File paths shown under each assistant response.
- **Purpose**
  - Makes the system auditable and credible.

#### Step 5 — Repo readiness control

- UI disables queries until status is `ready`.
- **Purpose**
  - Prevents “broken flow” user experience.

---

## Day 7 — Production-aware hardening (DONE)

### What we did

- **Async queue-based indexing**
  - BullMQ + Redis
  - API enqueues job and returns instantly
  - Worker runs clone → parse → chunk → embed
  - Start worker with:
    - `cd backend && npm run worker`
- **Rate limiting**
  - Global limiter (100 req / 15min)
  - Stricter limiter on query endpoints (30 req / 15min)
- **Usage tracking persisted**
  - `Usage` model stores:
    - tokens, estimated cost, response time, retrieval time, etc.
  - `GET /api/repos/:id/usage`
- **Timeout guardrails**
  - LLM requests have a timeout (AbortController)
- **Dev discipline**
  - removed debug route(s)
  - structured logging already in `config/logger.js`

### Day 7 steps (with purpose)

#### Step 1 — Background queue (BullMQ + Redis)

- **Files**
  - `backend/src/queues/repo.queue.js` (enqueue jobs)
  - `backend/src/jobs/indexRepo.job.js` (worker)
- **Purpose**
  - Makes indexing async and reliable. The API returns instantly and work happens in a worker.

#### Step 2 — Rate limiting

- Global limiter (basic protection)
- Stricter query limiter (wallet protection)
- **Purpose**
  - Prevents abuse and surprise bills.

#### Step 3 — Token + cost tracking (persisted)

- **Model**
  - `backend/src/models/Usage.model.js`
- **Endpoint**
  - `GET /api/repos/:id/usage`
- **Purpose**
  - You can now answer: “what do 10 queries cost?” with real numbers.

#### Step 4 — Timeout + fail-safes

- LLM request timeout
- Hard caps already exist on repo size/files/chunks
- **Purpose**
  - Keeps the system stable under stress.

#### Step 5 — Clean logs

- Structured JSON logger
- **Purpose**
  - Debugging and production monitoring become possible.

#### Step 6 — Clean up dev chaos

- Debug routes removed
- Env example updated
- **Purpose**
  - Discipline and a shippable system.

---

## Environment variables (copy/paste guide)

1. Copy `.env.example` → `.env` at the **project root**.
2. Fill in:

- `PORT=5000`
- `MONGO_URI=...` (from Atlas)
- `OPENAI_API_KEY=...`
- `OPENAI_EMBEDDING_MODEL=text-embedding-3-small`
- `EMBEDDING_DIM=1536`
- `REDIS_URL=redis://localhost:6379`
- `VITE_API_BASE_URL=http://localhost:5000`

---

## Running locally (beginner checklist)

### 1) Start Redis

If you have Docker installed, run:

```bash
docker run --name rag-redis -p 6379:6379 -d redis:7
```

### 2) Start backend API

```bash
cd backend
npm install
npm run dev
```

### 3) Start the worker (queue processor)

In a second terminal:

```bash
cd backend
npm run worker
```

### 4) Start frontend

```bash
cd frontend
npm install
npm run dev
```

Open the URL shown by Vite (example: `http://localhost:5174/`) and go to **Dashboard**.

---

## Common beginner problems (quick fixes)

- **Worker fails immediately**
  - You are missing `MONGO_URI` or Redis isn’t running.
- **Vector search returns empty / errors**
  - Atlas Vector Index isn’t created or dimensions mismatch (must be 1536).
- **Repo stays stuck in pending**
  - Worker is not running (start `npm run worker`).
- **Query input disabled**
  - Repo status is not `ready` yet.

