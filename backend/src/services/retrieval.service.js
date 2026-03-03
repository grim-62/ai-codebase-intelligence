const mongoose = require('mongoose');

const Chunk = require('../models/Chunk.model');
const logger = require('../config/logger');

const DEFAULT_TOP_K = 6;
const DEFAULT_CANDIDATES = 40;
const DEFAULT_MAX_PER_FILE = 2;

const DEFAULT_VECTOR_WEIGHT = 0.7;
const DEFAULT_KEYWORD_WEIGHT = 0.3;

const DEFAULT_MIN_VECTOR_SCORE = 0.65;

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_\/\.-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function keywordScore({ queryTokens, filePath, content }) {
  if (!queryTokens.length) return 0;

  const hay = `${filePath}\n${content}`.toLowerCase();
  let score = 0;

  for (const t of queryTokens) {
    if (t.length < 2) continue;
    // Count occurrences (bounded, cheap)
    const matches = hay.split(t).length - 1;
    score += Math.min(matches, 10);

    // Slight boost if it appears in file path
    if (String(filePath || '').toLowerCase().includes(t)) {
      score += 3;
    }
  }

  return score;
}

function normalizeScores(values) {
  if (!values.length) return [];
  const max = Math.max(...values);
  if (max <= 0) return values.map(() => 0);
  return values.map((v) => v / max);
}

function diversifyByFile(chunks, maxPerFile = DEFAULT_MAX_PER_FILE) {
  const counts = new Map();
  const out = [];

  for (const c of chunks) {
    const k = c.filePath;
    const prev = counts.get(k) || 0;
    if (prev >= maxPerFile) continue;
    counts.set(k, prev + 1);
    out.push(c);
  }

  return out;
}

async function retrieveRelevantChunks(repoId, queryEmbedding, topK = DEFAULT_TOP_K) {
  // Backwards-compatible wrapper (vector-only)
  return retrieveHybridChunks({
    repoId,
    queryEmbedding,
    queryText: '',
    topK,
    useKeyword: false,
  });
}

async function retrieveHybridChunks({
  repoId,
  queryEmbedding,
  queryText,
  topK = DEFAULT_TOP_K,
  candidates = DEFAULT_CANDIDATES,
  maxPerFile = DEFAULT_MAX_PER_FILE,
  vectorWeight = DEFAULT_VECTOR_WEIGHT,
  keywordWeight = DEFAULT_KEYWORD_WEIGHT,
  minVectorScore = DEFAULT_MIN_VECTOR_SCORE,
  useKeyword = true,
} = {}) {
  const limit = topK > 0 ? topK : DEFAULT_TOP_K;
  const candidateLimit = Math.max(limit, candidates);
  const start = Date.now();

  const vectorCandidates = await Chunk.collection
    .aggregate([
      {
        $vectorSearch: {
          index: 'chunk_embedding_index',
          path: 'embedding',
          queryVector: queryEmbedding,
          numCandidates: 100,
          limit: candidateLimit,
          filter: {
            repoId: new mongoose.Types.ObjectId(repoId),
          },
        },
      },
      {
        $project: {
          filePath: 1,
          language: 1,
          content: 1,
          tokenCount: 1,
          vectorScore: { $meta: 'vectorSearchScore' },
        },
      },
    ])
    .toArray();

  const queryTokens = useKeyword ? tokenize(queryText) : [];
  const kwScores = vectorCandidates.map((c) =>
    useKeyword
      ? keywordScore({ queryTokens, filePath: c.filePath, content: c.content })
      : 0
  );
  const kwNorm = normalizeScores(kwScores);

  const rescored = vectorCandidates.map((c, idx) => {
    const vectorScore = Number(c.vectorScore || 0);
    const keywordScoreRaw = kwScores[idx];
    const keywordScoreNorm = kwNorm[idx];
    const finalScore =
      vectorWeight * vectorScore + (useKeyword ? keywordWeight * keywordScoreNorm : 0);

    return {
      ...c,
      vectorScore,
      keywordScore: keywordScoreRaw,
      keywordScoreNorm,
      finalScore,
      // Keep legacy property for any older callers
      score: finalScore,
    };
  });

  rescored.sort((a, b) => b.finalScore - a.finalScore);
  const diversified = diversifyByFile(rescored, maxPerFile);
  const selected = diversified.slice(0, limit);

  const elapsedMs = Date.now() - start;

  const passesThreshold = selected.length > 0 && selected[0].vectorScore >= minVectorScore;

  logger.info('Hybrid retrieval completed', {
    repoId,
    topK: limit,
    candidates: candidateLimit,
    returned: selected.length,
    elapsedMs,
    query: String(queryText || '').slice(0, 200),
    selectedChunks: selected.map((c) => ({
      filePath: c.filePath,
      vectorScore: c.vectorScore,
      keywordScore: c.keywordScore,
      finalScore: c.finalScore,
      tokenCount: c.tokenCount,
    })),
    passesThreshold,
  });

  return {
    chunks: passesThreshold ? selected : [],
    elapsedMs,
    passesThreshold,
  };
}

module.exports = {
  retrieveRelevantChunks,
  retrieveHybridChunks,
  DEFAULT_TOP_K,
};

