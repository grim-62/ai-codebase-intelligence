const OpenAI = require('openai');

const { generateEmbedding } = require('./embedding.service');
const { retrieveHybridChunks } = require('./retrieval.service');
const { SYSTEM_QA_PROMPT } = require('../constants/prompts');
const { countTokens } = require('../utils/tokenizer');
const logger = require('../config/logger');
const { openAiApiKey } = require('../config/env');
const { recordUsage } = require('./usage.service');
const { addDailyCost } = require('./cache.service');

let cachedClient = null;
function getOpenAIClient() {
  if (cachedClient) return cachedClient;
  if (!openAiApiKey) {
    throw new Error('OPENAI_API_KEY is not configured');
  }
  cachedClient = new OpenAI({ apiKey: openAiApiKey });
  return cachedClient;
}

const MAX_CONTEXT_TOKENS = 4000;
const MAX_RETRIES = 2;
const LLM_TIMEOUT_MS = 30000;

function buildContext(chunks, maxTokens = MAX_CONTEXT_TOKENS) {
  const sorted = [...chunks].sort((a, b) => b.score - a.score);

  let totalTokens = 0;
  const used = [];
  const parts = [];

  for (const chunk of sorted) {
    const header = `FILE: ${chunk.filePath}\n\n`;
    const text = `${header}${chunk.content}`;
    const tokens = countTokens(text);

    if (totalTokens + tokens > maxTokens) {
      break;
    }

    totalTokens += tokens;
    used.push(chunk);
    parts.push(text);
  }

  const contextText = parts.join('\n\n-----\n\n');
  return {
    contextText,
    usedChunks: used,
    totalTokens,
  };
}

function parseAnswerContent(content) {
  try {
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.answer !== 'string') return null;
    if (!Array.isArray(parsed.sources)) return null;
    return {
      answer: parsed.answer,
      sources: parsed.sources.map((s) => String(s)),
    };
  } catch (err) {
    return null;
  }
}

function applyHallucinationGuard(rawResult, allowedFilePaths) {
  const allowed = new Set(allowedFilePaths);
  const filteredSources = rawResult.sources.filter((src) => allowed.has(src));
  return {
    answer: rawResult.answer,
    sources: filteredSources,
  };
}

async function answerQuestion(repo, question) {
  const overallStart = Date.now();

  const embeddingStart = Date.now();
  const queryEmbedding = await generateEmbedding(question);
  const embeddingMs = Date.now() - embeddingStart;

  const { chunks, elapsedMs: retrievalMs, passesThreshold } = await retrieveHybridChunks({
    repoId: repo._id,
    queryEmbedding,
    queryText: question,
    topK: 6,
  });

  if (!passesThreshold || !chunks.length) {
    const overallMs = Date.now() - overallStart;
    return {
      answer: 'Not enough relevant context found.',
      sources: [],
      meta: {
        timings: {
          embeddingMs,
          retrievalMs,
          llmMs: 0,
          totalMs: overallMs,
        },
        context: {
          chunksUsed: 0,
          contextTokens: 0,
        },
        llmUsage: undefined,
      },
    };
  }

  const { contextText, usedChunks, totalTokens: contextTokens } = buildContext(chunks);

  const filePaths = usedChunks.map((c) => c.filePath);

  const messages = [
    {
      role: 'system',
      content: SYSTEM_QA_PROMPT,
    },
    {
      role: 'user',
      content: [
        'CONTEXT:',
        contextText || '(no relevant context found)',
        '',
        `QUESTION: ${question}`,
      ].join('\n'),
    },
  ];

  let lastError;
  let rawParsed = null;
  let llmUsage = null;
  let llmMs = 0;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    const attemptStart = Date.now();

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

      const openai = getOpenAIClient();
      const response = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: attempt === 0
          ? messages
          : [
              ...messages,
              {
                role: 'system',
                content:
                  'Your previous response did not match the required JSON schema. Respond again with a valid JSON object exactly matching the specified shape.',
              },
            ],
        signal: controller.signal,
      });

      clearTimeout(timeout);

      llmMs += Date.now() - attemptStart;

      const choice = response.choices[0];
      const content = choice.message.content;

      const parsed = parseAnswerContent(content);
      if (!parsed) {
        lastError = new Error('Failed to parse JSON answer from model');
        llmUsage = response.usage || null;
        continue;
      }

      rawParsed = parsed;
      llmUsage = response.usage || null;
      break;
    } catch (err) {
      lastError = err;
      llmMs += Date.now() - attemptStart;
    }
  }

  if (!rawParsed) {
    throw lastError || new Error('Failed to get valid answer from model');
  }

  const guarded = applyHallucinationGuard(rawParsed, filePaths);

  const overallMs = Date.now() - overallStart;

  if (llmUsage) {
    const usageDoc = await recordUsage({
      repoId: repo._id,
      question,
      promptTokens: llmUsage.prompt_tokens,
      completionTokens: llmUsage.completion_tokens,
      totalTokens: llmUsage.total_tokens,
      responseTimeMs: overallMs,
      retrievalTimeMs: retrievalMs,
      llmTimeMs: llmMs,
      contextTokens,
      sourcesCount: guarded.sources.length,
    });
    await addDailyCost({ repoId: String(repo._id), costUsd: usageDoc.costTotalUsd || 0 });
  }

  logger.info('QA answer generated', {
    repoId: String(repo._id),
    question,
    fileCount: usedChunks.length,
    contextTokens,
    embeddingMs,
    retrievalMs,
    llmMs,
    totalMs: overallMs,
    topScores: chunks.map((c) => c.score),
  });

  return {
    answer: guarded.answer,
    sources: guarded.sources,
    meta: {
      timings: {
        embeddingMs,
        retrievalMs,
        llmMs,
        totalMs: overallMs,
      },
      context: {
        chunksUsed: usedChunks.length,
        contextTokens,
      },
      llmUsage: llmUsage || undefined,
    },
  };
}

async function streamAnswerQuestion(repo, question, { onToken }) {
  const overallStart = Date.now();

  const embeddingStart = Date.now();
  const queryEmbedding = await generateEmbedding(question);
  const embeddingMs = Date.now() - embeddingStart;

  const { chunks, elapsedMs: retrievalMs, passesThreshold } = await retrieveHybridChunks({
    repoId: repo._id,
    queryEmbedding,
    queryText: question,
    topK: 6,
  });

  if (!passesThreshold || !chunks.length) {
    if (onToken) {
      onToken('Not enough relevant context found.');
    }
    const overallMs = Date.now() - overallStart;
    return {
      answer: 'Not enough relevant context found.',
      sources: [],
      meta: {
        timings: {
          embeddingMs,
          retrievalMs,
          llmMs: 0,
          totalMs: overallMs,
        },
        context: {
          chunksUsed: 0,
          contextTokens: 0,
        },
        llmUsage: undefined,
      },
    };
  }

  const { contextText, usedChunks, totalTokens: contextTokens } = buildContext(chunks);
  const filePaths = Array.from(new Set(usedChunks.map((c) => c.filePath)));

  const messages = [
    {
      role: 'system',
      content:
        'You are an AI assistant answering questions about a codebase. Use ONLY the provided context snippets and their file paths. Do not mention files or functions that are not present in the context. Provide a clear natural language answer; citations will be handled separately.',
    },
    {
      role: 'user',
      content: [
        'CONTEXT:',
        contextText || '(no relevant context found)',
        '',
        `QUESTION: ${question}`,
      ].join('\n'),
    },
  ];

  let answerText = '';
  let llmMs = 0;
  let streamUsage = null;

  const attemptStart = Date.now();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

  const openai = getOpenAIClient();
  const stream = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    stream: true,
    stream_options: { include_usage: true },
    messages,
    signal: controller.signal,
  });

  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta?.content || '';
    if (chunk.usage) {
      streamUsage = chunk.usage;
    }
    if (delta) {
      answerText += delta;
      if (onToken) {
        onToken(delta);
      }
    }
  }

  clearTimeout(timeout);
  llmMs = Date.now() - attemptStart;
  const overallMs = Date.now() - overallStart;

  logger.info('QA streaming answer generated', {
    repoId: String(repo._id),
    question,
    fileCount: usedChunks.length,
    contextTokens,
    embeddingMs,
    retrievalMs,
    llmMs,
    totalMs: overallMs,
    topScores: chunks.map((c) => c.score),
  });

  if (streamUsage) {
    const usageDoc = await recordUsage({
      repoId: repo._id,
      question,
      promptTokens: streamUsage.prompt_tokens,
      completionTokens: streamUsage.completion_tokens,
      totalTokens: streamUsage.total_tokens,
      responseTimeMs: overallMs,
      retrievalTimeMs: retrievalMs,
      llmTimeMs: llmMs,
      contextTokens,
      sourcesCount: filePaths.length,
    });
    await addDailyCost({ repoId: String(repo._id), costUsd: usageDoc.costTotalUsd || 0 });
  }

  return {
    answer: answerText,
    sources: filePaths,
    meta: {
      timings: {
        embeddingMs,
        retrievalMs,
        llmMs,
        totalMs: overallMs,
      },
      context: {
        chunksUsed: usedChunks.length,
        contextTokens,
      },
      llmUsage: streamUsage || undefined,
    },
  };
}

module.exports = {
  answerQuestion,
  buildContext,
  streamAnswerQuestion,
};

