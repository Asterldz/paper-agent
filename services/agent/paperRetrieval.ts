import type { DocumentPageText, TextSelection } from '@/types/pdf';

export type RetrievalMode = 'bm25' | 'hybrid-rrf';

export interface PaperEvidence {
  pageNumber: number;
  text: string;
  score: number;
  bm25Score?: number;
  semanticScore?: number;
  retrievalMode?: RetrievalMode;
}

export interface PaperAgentPreparation {
  evidence: PaperEvidence[];
  evidencePages: number[];
  intent: 'summary' | 'compare' | 'lookup';
  searchTerms: string[];
  retrievalMode: RetrievalMode;
  trace: string[];
}

export interface EmbeddingPort {
  embed: (texts: string[], signal?: AbortSignal) => Promise<number[][]>;
}

export interface HybridRetrievalOptions {
  embeddings?: EmbeddingPort;
  signal?: AbortSignal;
  rrfK?: number;
}

interface PaperChunk extends PaperEvidence {
  id: string;
  tokens: string[];
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were', 'be', 'this', 'that', 'what', 'why', 'how',
  '请', '这篇', '论文', '文章', '什么', '哪些', '如何', '为什么', '进行', '一个', '以及', '可以', '作者', '研究',
]);

const SUMMARY_TERMS = /总结|概括|摘要|主要内容|核心贡献|整篇|summary|overview/i;
const COMPARE_TERMS = /比较|区别|差异|优缺点|相较|versus|\bvs\.?\b|compare|difference/i;

const BM25_K1 = 1.5;
const BM25_B = 0.75;

export function preparePaperAgent(pages: DocumentPageText[], question: string, selection: TextSelection | null): PaperAgentPreparation {
  const intent = SUMMARY_TERMS.test(question) ? 'summary' : COMPARE_TERMS.test(question) ? 'compare' : 'lookup';
  const searchTerms = tokenize(question).slice(0, 14);
  const chunks = createChunks(pages);
  const evidence = intent === 'summary'
    ? summaryEvidence(chunks, pages.length)
    : bm25Rank(chunks, searchTerms, intent === 'compare' ? 9 : 7);

  return finalizePreparation(evidence, intent, searchTerms, selection, 'bm25');
}

export async function prepareHybridPaperAgent(
  pages: DocumentPageText[],
  question: string,
  selection: TextSelection | null,
  options: HybridRetrievalOptions = {},
): Promise<PaperAgentPreparation> {
  const intent = SUMMARY_TERMS.test(question) ? 'summary' : COMPARE_TERMS.test(question) ? 'compare' : 'lookup';
  const searchTerms = tokenize(question).slice(0, 14);
  const chunks = createChunks(pages);
  if (intent === 'summary' || !chunks.length || !options.embeddings || !question.trim()) {
    const evidence = intent === 'summary'
      ? summaryEvidence(chunks, pages.length)
      : bm25Rank(chunks, searchTerms, intent === 'compare' ? 9 : 7);
    return finalizePreparation(evidence, intent, searchTerms, selection, 'bm25');
  }

  const limit = intent === 'compare' ? 9 : 7;
  const lexicalAll = bm25Rank(chunks, searchTerms, chunks.length);

  try {
    options.signal?.throwIfAborted();
    const candidates = chunks.slice(0, 64);
    const vectors = await options.embeddings.embed([question.trim(), ...candidates.map((item) => item.text)], options.signal);
    options.signal?.throwIfAborted();
    if (!Array.isArray(vectors) || vectors.length !== candidates.length + 1 || !vectors[0]?.length) {
      return finalizePreparation(capPerPage(lexicalAll, limit), intent, searchTerms, selection, 'bm25');
    }
    const queryVec = vectors[0];
    const semanticAll: Array<{ chunk: PaperChunk; score: number }> = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const vec = vectors[i + 1];
      if (!vec || vec.length !== queryVec.length) continue;
      const sim = cosineSimilarity(queryVec, vec);
      if (Number.isFinite(sim) && sim > 0) semanticAll.push({ chunk: candidates[i], score: sim });
    }
    semanticAll.sort((a, b) => b.score - a.score);
    if (!semanticAll.length) {
      return finalizePreparation(capPerPage(lexicalAll, limit), intent, searchTerms, selection, 'bm25');
    }

    const fused = reciprocalRankFusion(lexicalAll, semanticAll, options.rrfK ?? 60);
    return finalizePreparation(capPerPage(fused, limit), intent, searchTerms, selection, 'hybrid-rrf');
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return finalizePreparation(capPerPage(lexicalAll, limit), intent, searchTerms, selection, 'bm25');
  }
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function reciprocalRankFusion(
  lexical: Array<PaperEvidence & { id?: string }>,
  semantic: Array<{ chunk: { id: string; pageNumber: number; text: string }; score: number }>,
  k = 60,
): PaperEvidence[] {
  const byKey = new Map<string, { pageNumber: number; text: string; rrf: number; bm25Score?: number; semanticScore?: number }>();
  const keyOf = (pageNumber: number, text: string, id?: string) => id ?? `${pageNumber}:${text.slice(0, 120)}`;

  lexical.forEach((item, rank) => {
    const key = keyOf(item.pageNumber, item.text, item.id);
    const entry = byKey.get(key) ?? { pageNumber: item.pageNumber, text: item.text, rrf: 0 };
    entry.rrf += 1 / (k + rank + 1);
    entry.bm25Score = item.bm25Score ?? item.score;
    byKey.set(key, entry);
  });

  semantic.forEach((item, rank) => {
    const key = keyOf(item.chunk.pageNumber, item.chunk.text, item.chunk.id);
    const entry = byKey.get(key) ?? { pageNumber: item.chunk.pageNumber, text: item.chunk.text, rrf: 0 };
    entry.rrf += 1 / (k + rank + 1);
    entry.semanticScore = item.score;
    byKey.set(key, entry);
  });

  return Array.from(byKey.values())
    .sort((a, b) => (b.rrf - a.rrf) || ((b.semanticScore ?? 0) - (a.semanticScore ?? 0)) || ((b.bm25Score ?? 0) - (a.bm25Score ?? 0)))
    .map((item) => ({
      pageNumber: item.pageNumber,
      text: item.text,
      score: Number(item.rrf.toFixed(6)),
      bm25Score: item.bm25Score,
      semanticScore: item.semanticScore,
      retrievalMode: 'hybrid-rrf',
    }));
}

export function createOpenAIEmbeddingPort(config: { baseUrl: string; apiKey: string; model: string; timeoutMs?: number }): EmbeddingPort {
  const cache = new Map<string, number[]>();
  const maxCacheEntries = 512;
  const endpoint = `${config.baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/embeddings`;

  return {
    async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
      const results: Array<number[] | undefined> = new Array(texts.length);
      const missingIndices: number[] = [];
      const missingTexts: string[] = [];

      texts.forEach((text, index) => {
        const key = `${config.model}:${text.slice(0, 200)}:${text.length}`;
        const hit = cache.get(key);
        if (hit) results[index] = hit;
        else { missingIndices.push(index); missingTexts.push(text.slice(0, 2000)); }
      });

      if (missingTexts.length) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 15_000);
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(config.apiKey.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
            },
            body: JSON.stringify({ model: config.model, input: missingTexts }),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(`Embedding HTTP ${response.status}`);
          const payload = (await response.json()) as { data?: Array<{ index: number; embedding: number[] }> };
          const items = Array.isArray(payload.data) ? payload.data : [];
          for (const item of items) {
            const targetIdx = missingIndices[item.index];
            if (targetIdx === undefined || !Array.isArray(item.embedding)) continue;
            results[targetIdx] = item.embedding;
            const key = `${config.model}:${texts[targetIdx].slice(0, 200)}:${texts[targetIdx].length}`;
            if (cache.size >= maxCacheEntries) {
              const oldest = cache.keys().next().value;
              if (oldest !== undefined) cache.delete(oldest);
            }
            cache.set(key, item.embedding);
          }
        } finally {
          clearTimeout(timeout);
          signal?.removeEventListener('abort', onAbort);
        }
      }

      if (results.some((vec) => !vec)) throw new Error('Incomplete embedding response');
      return results as number[][];
    },
  };
}

export function buildEvidenceContext(preparation: PaperAgentPreparation): string {
  return preparation.evidence.map((item, index) => (
    `<evidence id="E${index + 1}" page="${item.pageNumber}">\n${item.text}\n</evidence>`
  )).join('\n\n');
}

function finalizePreparation(
  ranked: PaperEvidence[],
  intent: PaperAgentPreparation['intent'],
  searchTerms: string[],
  selection: TextSelection | null,
  retrievalMode: RetrievalMode,
): PaperAgentPreparation {
  const evidence = [...ranked];
  if (selection?.selectedText.trim()) {
    evidence.unshift({ pageNumber: selection.pageNumber, text: selection.selectedText.trim().slice(0, 1600), score: Number.POSITIVE_INFINITY, retrievalMode });
  }
  const uniqueEvidence = deduplicateEvidence(evidence).slice(0, 10);
  const evidencePages = Array.from(new Set(uniqueEvidence.map((item) => item.pageNumber))).sort((a, b) => a - b);
  const modeLabel = retrievalMode === 'hybrid-rrf' ? 'BM25 + 向量 RRF 混合检索' : 'BM25 词法检索';
  const trace = [
    intent === 'summary' ? '规划：抽取研究目标、方法、结果与局限' : intent === 'compare' ? '规划：分别检索比较对象与共同评价维度' : '规划：定位问题中的核心概念',
    searchTerms.length ? `检索（${modeLabel}）：${searchTerms.slice(0, 6).join('、')}` : `检索（${modeLabel}）：扫描论文结构与关键页面`,
    evidencePages.length ? `证据：第 ${evidencePages.join('、')} 页` : '证据：没有找到高相关片段',
    '校验：要求结论绑定真实页码',
  ];
  return { evidence: uniqueEvidence, evidencePages, intent, searchTerms, retrievalMode, trace };
}

function createChunks(pages: DocumentPageText[]): PaperChunk[] {
  return pages.flatMap((page) => {
    const paragraphs = page.text
      .replace(/\r/g, '')
      .split(/\n{1,}/)
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .filter((part) => part.length >= 24);
    const groups: string[] = [];
    let current = '';
    for (const paragraph of paragraphs) {
      if (!current || current.length + paragraph.length + 1 <= 850) current = current ? `${current} ${paragraph}` : paragraph;
      else { groups.push(current); current = paragraph; }
    }
    if (current) groups.push(current);
    return groups.map((text, idx) => ({ id: `p${page.pageNumber}-c${idx}`, pageNumber: page.pageNumber, text, score: 0, tokens: tokenize(text) }));
  });
}

function bm25Rank(chunks: PaperChunk[], queryTokens: string[], limit: number): Array<PaperEvidence & { id: string }> {
  if (!chunks.length) return [];
  if (!queryTokens.length) {
    return chunks.slice(0, limit).map((chunk) => ({ id: chunk.id, pageNumber: chunk.pageNumber, text: chunk.text, score: 0, bm25Score: 0, retrievalMode: 'bm25' }));
  }
  const totalDocs = chunks.length;
  const avgDocLen = chunks.reduce((sum, item) => sum + item.tokens.length, 0) / totalDocs || 1;
  const documentFrequency = new Map<string, number>();
  for (const chunk of chunks) {
    for (const token of new Set(chunk.tokens)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  }
  const uniqueQuery = Array.from(new Set(queryTokens));
  const phrase = queryTokens.filter((token) => token.length >= 4).join(' ');

  const scored = chunks.map((chunk) => {
    const counts = new Map<string, number>();
    for (const token of chunk.tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    const docLen = chunk.tokens.length || 1;
    const lengthNorm = 1 - BM25_B + BM25_B * (docLen / avgDocLen);
    let score = 0;
    for (const token of uniqueQuery) {
      const tf = counts.get(token) ?? 0;
      if (!tf) continue;
      const df = documentFrequency.get(token) ?? 0;
      const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
      score += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * lengthNorm));
    }
    if (phrase && chunk.text.toLocaleLowerCase().includes(phrase)) score += 2.0;
    return { id: chunk.id, pageNumber: chunk.pageNumber, text: chunk.text, score, bm25Score: score, retrievalMode: 'bm25' as const };
  }).filter((chunk) => chunk.score > 0)
    .sort((a, b) => b.score - a.score);

  return limit >= chunks.length ? scored : capPerPage(scored, limit);
}

function capPerPage<T extends PaperEvidence>(items: T[], limit: number): T[] {
  const counts = new Map<number, number>();
  const picked: T[] = [];
  for (const item of items) {
    const seen = counts.get(item.pageNumber) ?? 0;
    if (seen >= 2) continue;
    counts.set(item.pageNumber, seen + 1);
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}

function summaryEvidence(chunks: PaperChunk[], totalPages: number): PaperEvidence[] {
  const sectionTerms = ['abstract', 'introduction', 'method', 'methodology', 'experiment', 'results', 'discussion', 'conclusion', 'limitation'];
  const sectionChunks = bm25Rank(chunks, sectionTerms, 8);
  const representativePages = new Set([1, 2, Math.max(1, Math.ceil(totalPages / 2)), Math.max(1, totalPages - 1), totalPages]);
  const representatives = chunks
    .filter((chunk) => representativePages.has(chunk.pageNumber))
    .slice(0, 7)
    .map((chunk) => ({ pageNumber: chunk.pageNumber, text: chunk.text, score: 0, retrievalMode: 'bm25' as const }));
  return deduplicateEvidence([...sectionChunks, ...representatives]).slice(0, 10);
}

function deduplicateEvidence(evidence: PaperEvidence[]): PaperEvidence[] {
  const seen = new Set<string>();
  return evidence.filter((item) => {
    const signature = `${item.pageNumber}:${item.text.slice(0, 120).toLocaleLowerCase()}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}

function tokenize(value: string): string[] {
  const normalized = value.toLocaleLowerCase().normalize('NFKC');
  const latin = normalized.match(/[a-z][a-z0-9_-]{1,}/g) ?? [];
  const chineseRuns = normalized.match(/[\u3400-\u9fff]{2,}/g) ?? [];
  const chinese = chineseRuns.flatMap((run) => {
    const tokens = [run];
    for (let index = 0; index < run.length - 1; index += 1) tokens.push(run.slice(index, index + 2));
    return tokens;
  });
  return [...latin, ...chinese].filter((token) => !STOP_WORDS.has(token));
}
