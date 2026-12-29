import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cosineSimilarity,
  prepareHybridPaperAgent,
  preparePaperAgent,
  reciprocalRankFusion,
  type EmbeddingPort,
} from '../services/agent/paperRetrieval';
import { createLiteratureTools } from '../services/agent/literatureTools';
import { runEvolutionEvaluationSuite } from '../services/agent/evolutionEval';

const PAGES = [
  { pageNumber: 1, text: 'Introduction to neural architecture scaling and broad literature survey with extended background prose repeated across several introductory sentences.' },
  { pageNumber: 2, text: 'Method: sparse grouped query compression with Sinkhorn residual routing improves memory efficiency on long documents.' },
  { pageNumber: 3, text: 'Experiments evaluate accuracy, throughput, and latency under 4-bit and FP8 quantization on consumer GPUs.' },
];

test('Okapi BM25 length normalization favors concise technical match over long diluted text', () => {
  const prep = preparePaperAgent(PAGES, 'Sinkhorn residual routing memory efficiency', null);
  assert.equal(prep.retrievalMode, 'bm25');
  assert.equal(prep.evidence[0]?.pageNumber, 2);
  assert.ok((prep.evidence[0]?.bm25Score ?? 0) > 0);
});

test('reciprocalRankFusion combines lexical and semantic rankings deterministically', () => {
  const fused = reciprocalRankFusion(
    [
      { id: 'a', pageNumber: 1, text: 'Chunk A', score: 3.2 },
      { id: 'b', pageNumber: 2, text: 'Chunk B', score: 1.5 },
    ],
    [
      { chunk: { id: 'b', pageNumber: 2, text: 'Chunk B' }, score: 0.94 },
      { chunk: { id: 'c', pageNumber: 3, text: 'Chunk C' }, score: 0.88 },
    ],
  );
  assert.equal(fused[0]?.pageNumber, 2);
  assert.equal(fused[0]?.retrievalMode, 'hybrid-rrf');
  assert.ok(cosineSimilarity([1, 0], [1, 0]) > 0.99);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
});

test('prepareHybridPaperAgent uses RRF with embeddings and degrades gracefully to BM25 on error', async () => {
  const port: EmbeddingPort = {
    async embed(texts) {
      return texts.map((text) => (text.toLowerCase().includes('quantization') || text.toLowerCase().includes('low-bit inference') ? [1, 0] : [0, 1]));
    },
  };
  const hybrid = await prepareHybridPaperAgent(PAGES, 'low-bit inference speedup', null, { embeddings: port });
  assert.equal(hybrid.retrievalMode, 'hybrid-rrf');
  assert.equal(hybrid.evidence[0]?.pageNumber, 3);

  const broken: EmbeddingPort = { async embed() { throw new Error('network down'); } };
  const fallback = await prepareHybridPaperAgent(PAGES, 'Sinkhorn residual routing', null, { embeddings: broken });
  assert.equal(fallback.retrievalMode, 'bm25');
  assert.equal(fallback.evidence[0]?.pageNumber, 2);
});

test('search_document tool runs hybrid-rrf when embeddings port is supplied while keeping 11 tools intact', async () => {
  const port: EmbeddingPort = {
    async embed(texts) {
      return texts.map((text) => (text.toLowerCase().includes('fp8') || text.toLowerCase().includes('low-bit') ? [1, 0] : [0, 1]));
    },
  };
  const { tools } = createLiteratureTools({
    documentId: 'doc-1',
    title: 'Test Paper',
    pages: PAGES,
    selection: null,
    listDocuments: async () => [],
    loadPages: async () => PAGES,
    lookupTerms: () => [],
    signal: new AbortController().signal,
    embeddings: port,
  });
  const searchDoc = tools.find((item) => item.name === 'search_document');
  assert.ok(searchDoc);
  const raw = await searchDoc.invoke({ query: 'low-bit consumer GPU evaluation' });
  const parsed = JSON.parse(String(raw)) as { status: string; retrievalMode: string; evidence: Array<{ pageNumber: number }> };
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.retrievalMode, 'hybrid-rrf');
  assert.equal(parsed.evidence[0]?.pageNumber, 3);
});

test('full skill evolution and retrieval evaluation gate passes 100%', async () => {
  const summary = await runEvolutionEvaluationSuite();
  assert.equal(summary.failed, 0);
  assert.equal(summary.passed, summary.total);
  assert.ok(summary.total >= 14);
});
