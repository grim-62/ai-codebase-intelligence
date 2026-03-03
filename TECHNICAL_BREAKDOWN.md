## 1️⃣ Problem Statement

Modern developers frequently need to understand and reason about unfamiliar or large codebases quickly:

- **Unfamiliar repositories are slow to onboard into.** Reading files manually or grepping through hundreds of modules is inefficient and error‑prone.
- **Large codebases exceed LLM context limits.** Naively stuffing entire files or huge diffs into prompts leads to truncation, missed context, and brittle behavior.
- **Naive RAG implementations are inefficient and expensive.** Re‑embedding entire repos, re‑running vector search for identical queries, or retrieving poorly chosen chunks drives up latency and cost.
- **Most systems are not incremental, observable, or cost‑aware.** They treat indexing as a one‑off script, don’t track usage, and can’t explain “what does 10k queries cost?”.

This project implements a **production‑oriented, incremental, cost‑aware code intelligence system** that:

- Indexes GitHub repositories asynchronously.
- Maintains intelligent, metadata‑rich code chunks.
- Supports hybrid retrieval (vector + keyword) with re‑ranking.
- Streams grounded answers with citations.
- Tracks usage, cost, and performance with real metrics.

---

## 2️⃣ High‑Level Architecture

### Request + indexing flow

1. **User (Frontend)**
   - Submits a GitHub repo URL.

2. **Backend API (`/api/repos`)**
   - Validates URL.
   - Creates a `Repo` document with `status: pending`.
   - Enqueues an indexing job into **BullMQ** (`repo-indexing` queue).
   - Returns **202 Accepted** immediately.

3. **Worker (BullMQ + Redis)**
   - Processes `index-repo` jobs:
     - **Clone/Sync**: shallow clone repo into `backend/tmp/repos/<repoId>` (or update existing clone).
     - **Parse**: walk the repo; keep only relevant file types; enforce size + file count limits.
     - **Chunk**: language‑aware splitting into ~300–800 token chunks with metadata and hashes.
     - **Embed**: batch embeddings for chunks; store vectors in MongoDB Atlas Vector Search.
     - **Update**: mark repo `ready`, store `latestCommitHash`, `lastSyncedAt`, embedding stats.

4. **Incremental Sync (`/api/repos/:id/sync`)**
   - Enqueues `sync-repo` job:
     - Fetch latest shallow snapshot.
     - Compare HEAD commit hash to `latestCommitHash`; skip if unchanged.
     - Diff at file level (using stored `fileHash` per filePath).
     - Only re‑chunk/re‑embed changed/new files; delete chunks of removed files.

### Query + answer flow

1. **User (Frontend)**
   - Selects a `Repo` and types a question (Dashboard → RAG Chat).

2. **Backend API (`/api/repos/:repoId/query` or `/query-stream`)**
   - Normalizes query string.
   - Builds a **cache key** from `SHA256(repoId + normalizedQuery)`.
   - **Checks Redis**:
     - If hit → returns cached answer (or streams it) without touching the LLM.
     - If miss → enforces daily query/cost limits and continues.

3. **Embedding + hybrid retrieval**
   - Generates query embedding via OpenAI.
   - Calls **hybrid retrieval**:
     - Vector candidates from MongoDB Atlas `$vectorSearch`.
     - Keyword score (based on file path + content).
     - Final score = `0.7 * vectorScore + 0.3 * normalizedKeywordScore`.
     - Enforces max chunks per file for diversity.
     - Filters out low‑similarity results via vector score threshold.

4. **Context building & QA**
   - Sorts chunks by finalScore.
   - Builds context up to ~4k tokens.
   - Constructs a **grounding system prompt** requiring citations and “Not found in repository” when unsupported.
   - Calls LLM (JSON response for `/query`, streaming for `/query-stream`).
   - Applies a **hallucination guard**: only allow sources (file paths) that exist in retrieved chunks.

5. **Response, caching, & logging**
   - Caches final answer + sources + timings in Redis (TTL).
   - Records usage:
     - prompt/completion/total tokens
     - per‑query cost
     - response time
     - cache hit/miss
   - Returns:
     - JSON (`/query`) or SSE events (`/query-stream`) to the frontend.

### Observability & cost

- **Usage DB** (`Usage` model) stores per‑query stats and cost.
- **Admin endpoints**:
  - `/api/admin/metrics` – global counters and averages.
  - `/api/admin/metrics/daily` – time‑series (queries, tokens, cost).
- **Admin UI** (`/admin`) visualizes totals, cache hit rate, and daily charts.
- **Health**: `/api/health` returns DB/Redis/queue status and uptime.

### Simple diagram (textual)

```txt
User -> Frontend (React/Tailwind) -> Backend API (Express)
  -> BullMQ Queue (Redis)
     -> Worker (Node)
         -> GitHub (clone/fetch)
         -> File Parser
         -> Chunking
         -> Embedding (OpenAI)
         -> MongoDB (chunks + vectors)

User Query -> Backend
  -> Redis Cache (check)
  -> Embedding (OpenAI)
  -> Hybrid Retrieval (Mongo Vector + keyword)
  -> Re-ranking + diversity
  -> LLM (OpenAI) -> Streaming SSE
  -> Redis Cache (store)
  -> Usage DB (Mongo)
```

---

## 3️⃣ Key Design Decisions

### Chunk size ~300–800 tokens, max 1200

**Why not fixed 1,000‑character chunks?**

- Chunks should capture **semantic units** (functions, classes, headings), not arbitrary character boundaries.
- 300–800 tokens:
  - Keeps enough context for the LLM to reason about a function or related code “block”.
  - Leaves room to include several chunks in context without blowing the 8k–16k token window.
- 1200‑token hard max:
  - Ensures no single chunk dominates the context window.
  - Forces further splitting of rare very large blocks (e.g., giant functions or markdown sections).

This is a tradeoff between:

- **Semantic coherence** (long enough to be meaningful),
- **Context packing efficiency** (multiple chunks per query),
- **Avoiding overflow** (hard cap).

### Hybrid search instead of vector‑only

**Vector search alone**:

- Captures semantic similarity but can underweight exact symbol names, filenames, or domain‑specific keywords.
- Can return semantically related but **not code‑grounded** chunks.

**Hybrid approach**:

- Combines:
  - `vectorScore` (semantic closeness)
  - `keywordScore` (frequency of normalized query tokens in filePath + content)
- Final ranking:

```txt
finalScore = 0.7 * vectorScore + 0.3 * normalizedKeywordScore
```

Effects:

- Anchors retrieval on both **meaning** and **hard text matches** like `AuthController`, `rateLimit`, `User.model`.
- Reduces cases where vector search alone returns generic utility chunks, improving effective precision.

### Why `topK = 6`

- Small experiments showed:
  - `topK = 4` sometimes misses a secondary relevant file (e.g., controller + model).
  - `topK = 8` increases context size and noise with diminishing returns.
- `topK = 6`:
  - Typically yields 3–5 distinct files after diversity limiting.
  - Keeps answer focused while providing enough surface area to cover multi‑file logic.

The actual number can be tuned later based on real query logs, but 6 is a deliberate middle ground for **token cost vs coverage**.

### Why Redis for query cache

- Extremely fast in‑memory store, optimized for:
  - **Read heavy workloads** (frequent repeated queries).
  - **TTL semantics** – easy to expire cached answers after 24h.
- Allows:
  - Normalized query → hashed key (`SHA256(repoId + normalizedQuery)`).
  - **Shared cache** across API instances in a horizontally scaled setup.

Alternatives like in‑process LRU caches wouldn’t work well across multiple instances; Redis is the right level for a **global query cache**.

### Why diff‑based re‑indexing

- Full re‑embedding for every sync is:
  - Expensive (tokens * cost).
  - Slow (reprocessing entire repo for one small change).
- By storing:
  - `latestCommitHash` on `Repo`
  - `fileHash` per filePath on `Chunk`
we can:

- Skip sync entirely if HEAD commit hash is unchanged.
- Only re‑chunk and re‑embed **new or modified files**.
- Delete chunks for removed files.

This reduces:

- Indexing latency.
- Embedding cost.
- Unnecessary compute on large or frequently updated repos.

---

## 4️⃣ Cost Analysis

> Note: exact costs depend on your configured prices; the formulas below show how to reason about them with the system’s metrics.

Assume:

- `C_p` = prompt cost per 1K tokens (USD)
- `C_c` = completion cost per 1K tokens (USD)
- Average query usage:
  - `T_p` prompt tokens
  - `T_c` completion tokens

Then:

```txt
cost_per_query = (T_p / 1000) * C_p + (T_c / 1000) * C_c
```

From the `Usage` collection we can compute:

- `avgTokensPerQuery = totalTokens / totalQueries`
- `avgCostPerQuery = totalCostUsd / totalQueries`
- For N queries:
  - `cost(N) ≈ avgCostPerQuery * N`

### Example (hypothetical, using metrics)

Suppose metrics report:

- `avgTokensPerQuery ≈ 2,000`
- Model pricing:
  - `C_p = $0.002 / 1K`
  - `C_c = $0.002 / 1K`
- Rough split: `T_p = 1,500`, `T_c = 500`.

Then:

```txt
prompt cost ≈ (1500 / 1000) * 0.002 = $0.003
completion cost ≈ (500 / 1000) * 0.002 = $0.001
cost_per_query ≈ $0.004
```

- **1,000 queries**: ≈ **$4**
- **10,000 queries**: ≈ **$40**

Once real prices are configured in `.env`, the system calculates these costs per query and aggregates them so you can answer:

- “What does 10k queries cost?” with real data rather than guesses.

Embeddings cost is similar:

- `embeddingCostPer1k * tokensEmbedded` aggregated per repo via `Repo.totalEmbeddingTokens` and `Repo.totalEmbeddingCostUsd`.

---

## 5️⃣ Performance Observations

The system records per‑query performance in `Usage` and aggregates via `/api/admin/metrics` and `/api/admin/metrics/daily`:

- **Average query time** (`avgQueryTimeMs`)
- **Average embedding time** per repo (`avgEmbeddingTimeMs`)
- **Cache hit rate**:
  - `hits / (hits + misses)` from Redis counters
- **Per‑day curves**:
  - queries/day
  - tokens/day
  - cost/day

Qualitatively:

- **Hybrid retrieval** yields more focused chunks:
  - Higher fraction of chunks directly mentioning key symbols or file names.
  - Fewer generic utility chunks reaching the LLM.
- **Cache**:
  - Repeated identical questions within a day bypass the LLM completely.
  - Directly reduces latency and variable cost.

As query volume grows, these metrics allow tuning:

- `topK`
- retrieval thresholds
- cache TTL
- rate limits

based on observed latency and cost trends.

---

## 6️⃣ Scaling Strategy (if 100× growth)

Assume:

- 10,000 repos
- 1M queries/month

### Storage & indexing

- Move from a single MongoDB cluster to a **larger tier** or dedicated cluster.
- Consider a dedicated **vector DB** (e.g. Atlas Search indexing tuned, or external service) if:
  - Vector search CPU dominates.
  - We need advanced ANN features or multi‑tenant isolation.
- Distribute:
  - Worker processes across multiple nodes, consuming from the same BullMQ queues.
  - Embedding jobs into dedicated “embedding” queues with tuned concurrency.

### Backend API scaling

- Run multiple backend API instances behind a load balancer.
- Terminate TLS at the load balancer or ingress.
- Make sure:
  - Redis and Mongo remain the single sources of truth for cache and state.

### Query optimization

- Increase reliance on:
  - Query caching (higher hit rates).
  - Retrieval caching (optionally caching selected chunk IDs for certain queries).
- Batch:
  - Embedding calls where possible (especially for multi‑question workloads).

### Observability

- Add:
  - Prometheus + Grafana
  - Centralized logs (ELK / Loki)
  - Alerts on:
    - high error rate
    - queue backlog
    - LLM latency spikes

### Multi‑tenant and tiering

- Introduce:
  - per‑user/per‑org limits
  - paid tiers with higher caps
  - background reindex windows

Overall design is intentionally:

- **stateless** at the API layer
- **queue‑driven** for heavy work
- **cache‑backed** for repeated queries

so it can scale horizontally with relatively few conceptual changes.

---

## 7️⃣ Limitations

Honest limitations and tradeoffs:

- **LLM hallucination risk**
  - Guardrails reduce, but don’t fully eliminate, hallucination.
  - Answers are still only as good as retrieved context + model.

- **Large monorepos**
  - Current caps (file size, file count, repo size) prevent worst‑case blowups.
  - Very large monorepos may require:
    - per‑directory indexing
    - stronger language‑aware parsing
    - pre‑filtering by service/component.

- **Embedding drift**
  - If the embedding model changes or version upgrades, old vectors may be sub‑optimal.
  - Requires re‑embedding or dual‑indexing strategies.

- **No fine‑tuned models**
  - Currently relies on general‑purpose LLM behavior with strong prompting.

- **Basic keyword scoring**
  - Keyword layer is intentionally simple (no BM25/TF‑IDF yet).
  - Enough for signal, but not as rich as specialized text search engines.

---

## 8️⃣ Future Improvements

Potential next steps:

- **Multi‑repo search**
  - Allow cross‑repo queries and organization‑level insights.

- **Code graph awareness**
  - Build a graph of dependencies (calls, imports, ownership).
  - Use it to steer retrieval beyond text similarity.

- **AST‑based chunking**
  - Parse code into ASTs.
  - Chunk along structural boundaries (functions, classes, modules) more precisely.

- **Semantic diff detection**
  - Instead of only file hashes, consider semantic changes (e.g., function signatures) to trigger re‑embedding.

- **Query intent classification**
  - Detect if a query is about:
    - architecture
    - specific function
    - performance
    - security
  - Route to different retrieval strategies or prompt templates.

- **Better UI/UX**
  - Richer diff views, code previews, and interactive explanations.

---

## 9️⃣ Interview Ammo (Prepared Answers)

**Biggest technical challenge?**

- Designing an ingestion pipeline that is:
  - async
  - incremental
  - cost‑aware
  - resilient to large repos
without making the codebase brittle or over‑engineered.

**Biggest performance bottleneck today?**

- LLM latency on cold cache misses, especially for complex questions.
- Secondary bottleneck: embedding throughput for large repos (initial index or heavy sync).

**Hardest bug?**

- Early on, retrieving too many chunks from the same file led to “tunnel vision” answers.
  - Fix: diversity guard (max chunks per file) + hybrid scoring to elevate distinct files.

**What would you change if you rebuilt from scratch?**

- Lean even harder into:
  - config‑driven retrieval strategies (per‑project tuning).
  - more explicit tracing around each pipeline stage.
  - earlier introduction of dedicated metric dashboards (Prometheus/Grafana) instead of ad‑hoc logs.

**Where does it break at scale?**

- Single Mongo cluster and Redis instance will become bottlenecks at very high tenant/query counts.
- Would need:
  - sharded or larger Mongo clusters.
  - Redis clustering or managed Redis.
  - horizontal worker pools with stronger job partitioning.

---

In short:

> I built an async, incremental, hybrid‑retrieval RAG system for codebases that is cost‑aware, observable, and designed with scaling paths in mind.

This document captures the reasoning behind those decisions so they can be defended in technical interviews and design discussions.

