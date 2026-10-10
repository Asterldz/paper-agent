import type { ExternalPaper, ExternalPaperRead, ExternalSearchOptions } from '@/types/externalPaper';
import { normalizeExternalId, sameExternalPaper } from './externalPaperIdentity';
export { normalizeExternalId } from './externalPaperIdentity';

const PMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const CROSSREF = 'https://api.crossref.org/works';
const ARXIV_API = 'https://export.arxiv.org/api/query';
const HOSTS = new Set(['www.ebi.ac.uk', 'api.crossref.org', 'arxiv.org', 'export.arxiv.org']);

// Only identifier-derived requests to fixed academic services are permitted.
// Every redirect is checked; no user/model URL is ever used as a fetch target.
export async function fetchAcademic(url: string, signal: AbortSignal, fetcher: typeof fetch = fetch, maxBytes = 2_000_000): Promise<Response> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(18_000)]);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !HOSTS.has(target.hostname) || target.username || target.password || target.port) throw new Error('不支持该外部来源。');
    const response = await fetcher(target.toString(), { signal: timeout, redirect: 'manual', headers: { Accept: '*/*' } });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('论文来源返回了无效跳转。');
      url = new URL(location, target).toString(); continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`论文来源暂不可用（HTTP ${response.status}）。`); }
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw new Error('外部文件超过读取大小上限。'); }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('论文来源没有返回内容。');
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        timeout.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error('外部文件超过读取大小上限。');
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return new Response(bytes, { headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/octet-stream' } });
  }
  throw new Error('论文来源跳转次数过多。');
}

export function plainXml(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_match, code: string) => {
      const n = code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : Number(code);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }).replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (value) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' })[value] ?? value)
    .replace(/\s+/g, ' ').trim();
}

export function validateSearchOptions(options: ExternalSearchOptions = {}): ExternalSearchOptions {
  for (const year of [options.yearFrom, options.yearTo]) {
    if (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100)) throw new Error('年份应为 1900～2100 的整数。');
  }
  if (options.yearFrom !== undefined && options.yearTo !== undefined && options.yearFrom > options.yearTo) throw new Error('开始年份不能晚于结束年份。');
  if (options.sort !== undefined && !['relevance', 'newest'].includes(options.sort)) throw new Error('无效的排序方式。');
  if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 12)) throw new Error('候选数量应为 1～12 的整数。');
  return { ...options, limit: options.limit ?? 8, sort: options.sort ?? 'relevance' };
}

interface PmcRecord { id: string; source: string; title?: string; doi?: string; pmcid?: string; pubYear?: string; abstractText?: string; authorString?: string; journalInfo?: { journal?: { title?: string } } }
async function pmcSearch(query: string, signal: AbortSignal, fetcher: typeof fetch, options: ExternalSearchOptions = {}): Promise<ExternalPaper[]> {
  if (options.yearFrom || options.yearTo) query = `(${query}) AND FIRST_PDATE:[${options.yearFrom ?? 1900}-01-01 TO ${options.yearTo ?? 2100}-12-31]`;
  if (options.sort === 'newest') query += ' sort_date:y';
  const response = await fetchAcademic(`${PMC}/search?${new URLSearchParams({ query, format: 'json', resultType: 'core', pageSize: String(options.limit ?? 8) })}`, signal, fetcher);
  const data = await response.json() as { resultList?: { result?: PmcRecord[] } };
  return (data.resultList?.result ?? []).flatMap((item) => {
    const id = (item.pmcid ? normalizeExternalId(item.pmcid) : null) || (item.doi ? normalizeExternalId(item.doi) : null);
    if (!id || !item.title) return [];
    return [{ id, title: plainXml(item.title), doi: item.doi, pmcid: item.pmcid, year: Number(item.pubYear) || undefined,
      abstract: item.abstractText ? plainXml(item.abstractText).slice(0, 12000) : undefined,
      authors: item.authorString?.split(',').map((name) => name.trim()).filter(Boolean).slice(0, 10), venue: item.journalInfo?.journal?.title,
      url: item.pmcid ? `https://europepmc.org/articles/${item.pmcid}` : `https://doi.org/${item.doi}`, provider: 'Europe PMC' as const }];
  });
}

interface CrossrefRecord { DOI?: string; title?: string[]; abstract?: string; published?: { 'date-parts'?: number[][] }; author?: Array<{ given?: string; family?: string }>; 'container-title'?: string[]; type?: string }
function crossrefPaper(item: CrossrefRecord): ExternalPaper | null {
  const id = item.DOI && normalizeExternalId(item.DOI);
  if (!id || !item.title?.[0]) return null;
  return { id, title: plainXml(item.title[0]), doi: item.DOI, year: item.published?.['date-parts']?.[0]?.[0],
    abstract: item.abstract ? plainXml(item.abstract).slice(0, 12000) : undefined,
    authors: item.author?.map((author) => [author.given, author.family].filter(Boolean).join(' ')).filter(Boolean).slice(0, 10), venue: item['container-title']?.[0], publicationType: item.type,
    url: `https://doi.org/${item.DOI}`, provider: 'Crossref' };
}

export function parseArxivFeed(xml: string): ExternalPaper[] {
  if (!/<feed\b/i.test(xml)) throw new Error('arXiv 未返回有效的论文列表。');
  return Array.from(xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)).flatMap((match) => {
    const entry = match[1];
    const field = (tag: string) => plainXml(entry.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1] ?? '');
    const returnedId = field('id').replace(/^https?:\/\/arxiv.org\/abs\//, '');
    const id = normalizeExternalId(returnedId);
    const title = field('title');
    if (!id?.startsWith('arxiv:') || !title) return [];
    return [{ id, title, provider: 'arXiv' as const, doi: field('arxiv:doi') || `10.48550/arXiv.${returnedId.replace(/v\d+$/, '')}`, url: `https://arxiv.org/abs/${returnedId}`,
      year: Number(field('published').slice(0, 4)) || undefined, abstract: field('summary').slice(0, 12000), publicationType: 'preprint',
      authors: Array.from(entry.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)).map((author) => plainXml(author[1])).slice(0, 10),
      venue: field('arxiv:journal_ref') || 'arXiv' }];
  });
}

// Per-process serialized requests and daily metadata cache follow arXiv's API guidance.
const arxivClients = new WeakMap<typeof fetch, { queue: Promise<unknown>; lastStartedAt: number; cache: Map<string, { expires: number; xml: string }> }>();
async function arxivFeed(params: URLSearchParams, signal: AbortSignal, fetcher: typeof fetch): Promise<string> {
  let client = arxivClients.get(fetcher);
  if (!client) { client = { queue: Promise.resolve(), lastStartedAt: 0, cache: new Map() }; arxivClients.set(fetcher, client); }
  const state = client;
  const key = params.toString();
  const run = state.queue.catch(() => {}).then(async () => {
    signal.throwIfAborted();
    const cached = state.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.xml;
    const delay = Math.max(0, state.lastStartedAt + 3000 - Date.now());
    if (delay) await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
      signal.addEventListener('abort', abort, { once: true });
    });
    signal.throwIfAborted();
    state.lastStartedAt = Date.now();
    const xml = await (await fetchAcademic(`${ARXIV_API}?${params}`, signal, fetcher)).text();
    if (!/<feed\b/i.test(xml)) throw new Error('arXiv 未返回有效的论文列表。');
    state.cache.set(key, { expires: Date.now() + 24 * 60 * 60_000, xml });
    while (state.cache.size > 64) state.cache.delete(state.cache.keys().next().value!);
    return xml;
  });
  state.queue = run;
  return run;
}

async function arxivPaper(id: string, signal: AbortSignal, fetcher: typeof fetch): Promise<ExternalPaper> {
  const papers = parseArxivFeed(await arxivFeed(new URLSearchParams({ id_list: id.slice(6) }), signal, fetcher));
  const paper = papers.find((item) => item.id.replace(/v\d+$/, '') === id.replace(/v\d+$/, ''));
  if (!paper) throw new Error('未找到对应 arXiv 论文。');
  if (/v\d+$/.test(id) && paper.id !== id) throw new Error('arXiv 返回的论文版本与请求不符。');
  return paper;
}

async function arxivSearch(query: string, signal: AbortSignal, fetcher: typeof fetch, options: ExternalSearchOptions): Promise<ExternalPaper[]> {
  const terms = query.match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)?.slice(0, 12) ?? [];
  if (!terms.length) return [];
  let search = terms.map((term) => `all:${term}`).join(' AND ');
  if (options.yearFrom || options.yearTo) search += ` AND submittedDate:[${options.yearFrom ?? 1900}01010000 TO ${options.yearTo ?? 2100}12312359]`;
  return parseArxivFeed(await arxivFeed(new URLSearchParams({ search_query: search, start: '0', max_results: String(options.limit ?? 8),
    sortBy: options.sort === 'newest' ? 'submittedDate' : 'relevance', sortOrder: 'descending' }), signal, fetcher));
}

export async function searchExternalPapers(query: string, signal: AbortSignal, fetcher: typeof fetch = fetch, searchOptions: ExternalSearchOptions = {}) {
  const options = validateSearchOptions(searchOptions);
  const id = normalizeExternalId(query);
  if (id?.startsWith('arxiv:')) return { papers: [await arxivPaper(id, signal, fetcher)], warnings: [] };
  const providers = ['Europe PMC', 'Crossref', 'arXiv'];
  const results = await Promise.allSettled([
    pmcSearch(id?.startsWith('doi:') ? `DOI:"${id.slice(4)}"` : id?.startsWith('PMC') ? `PMCID:${id}` : query, signal, fetcher, id ? {} : options),
    (async () => {
      if (id?.startsWith('PMC')) return [];
      const params = new URLSearchParams({ 'query.bibliographic': query, rows: String(options.limit), sort: options.sort === 'newest' ? 'published' : 'relevance', order: 'desc' });
      const filters = [options.yearFrom ? `from-pub-date:${options.yearFrom}-01-01` : '', options.yearTo ? `until-pub-date:${options.yearTo}-12-31` : ''].filter(Boolean);
      if (filters.length) params.set('filter', filters.join(','));
      const url = id?.startsWith('doi:') ? `${CROSSREF}/${encodeURIComponent(id.slice(4))}` : `${CROSSREF}?${params}`;
      const data = await (await fetchAcademic(url, signal, fetcher)).json() as { message: CrossrefRecord & { items?: CrossrefRecord[] } };
      return (id ? [data.message] : data.message.items ?? []).map(crossrefPaper).filter((item): item is ExternalPaper => !!item);
    })(),
    id ? Promise.resolve([]) : arxivSearch(query, signal, fetcher, options),
  ]);
  signal.throwIfAborted();
  const papers: ExternalPaper[] = []; const warnings: string[] = [];
  results.forEach((result, index) => { if (result.status === 'rejected') warnings.push(`${providers[index]} 检索未完成：${result.reason instanceof Error ? result.reason.message : '服务不可用'}`); });
  // Interleave provider rankings so a single source cannot consume every result slot.
  for (let rank = 0; rank < (options.limit ?? 8); rank++) for (const result of results) {
    const paper = result.status === 'fulfilled' ? result.value[rank] : undefined;
    if (!paper) continue;
    if (!id && (options.yearFrom || options.yearTo) && (!paper.year || paper.year < (options.yearFrom ?? 1900) || paper.year > (options.yearTo ?? 2100))) continue;
    const duplicate = papers.findIndex((item) => sameExternalPaper(item, paper));
    if (duplicate < 0) papers.push(paper);
    else {
      const existing = papers[duplicate];
      const preferred = paper.pmcid ? paper : existing.pmcid ? existing : paper.provider === 'arXiv' ? paper : existing;
      papers[duplicate] = { ...existing, ...paper, ...preferred, abstract: preferred.abstract || existing.abstract || paper.abstract };
    }
  }
  if (options.sort === 'newest' && !id) papers.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  return { papers: papers.slice(0, options.limit), warnings };
}

export function parsePmcFullText(xml: string, paper: ExternalPaper): ExternalPaperRead {
  const pmcid = xml.match(/<article-id\b[^>]*pub-id-type=["'](?:pmcid|pmc)["'][^>]*>([\s\S]*?)<\/article-id>/i)?.[1];
  if (!pmcid || `PMC${plainXml(pmcid).replace(/^PMC/i, '')}` !== paper.pmcid) throw new Error('返回全文的论文编号不匹配。');
  const body = xml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1];
  if (!body) throw new Error('该来源没有提供可读取的正文。');
  const paragraphs = Array.from(body.matchAll(/<(?:p|title)\b[^>]*>([\s\S]*?)<\/(?:p|title)>/gi)).map((match) => plainXml(match[1])).filter(Boolean);
  const text = paragraphs.join('\n');
  if (text.length < 100) throw new Error('全文没有足够的可提取文字。');
  const pages = paragraphs.map((text, index) => ({ pageNumber: index + 1, text }));
  return { paper, kind: 'full-text', pages, pageKind: 'section', note: '已取得开放全文；定位编号为在线正文段落，并非 PDF 页码。仅检索出的片段用于回答。' };
}

export async function readExternalPaper(id: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<ExternalPaperRead | Response> {
  const normalized = normalizeExternalId(id);
  if (!normalized) throw new Error('无效的论文编号。');
  id = normalized;
  if (id.startsWith('arxiv:')) {
    const paper = await arxivPaper(id, signal, fetcher);
    try {
      const pdf = await fetchAcademic(`https://arxiv.org/pdf/${id.slice(6)}`, signal, fetcher, 12_000_000);
      const bytes = await pdf.arrayBuffer();
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('来源没有返回 PDF。');
      return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'X-Paper-Metadata': encodeURIComponent(JSON.stringify({ ...paper, abstract: undefined })) } });
    } catch (error) {
      signal.throwIfAborted();
      return abstractOnly(paper, `PDF 未取得：${error instanceof Error ? error.message : '来源不可用'}`);
    }
  }
  const { papers, warnings } = await searchExternalPapers(id, signal, fetcher);
  const paper = papers.find((item) => item.id === id || (id.startsWith('doi:') && item.doi?.toLowerCase() === id.slice(4)));
  if (!paper) throw new Error(warnings.length ? warnings.join('；') : '未找到对应论文，或来源未收录。');
  if (paper.pmcid) {
    try {
      const xml = await (await fetchAcademic(`${PMC}/${paper.pmcid}/fullTextXML`, signal, fetcher, 6_000_000)).text();
      return parsePmcFullText(xml, paper);
    } catch (error) {
      signal.throwIfAborted();
      return abstractOnly(paper, `开放全文未取得：${error instanceof Error ? error.message : '来源不可用'}`);
    }
  }
  return abstractOnly(paper, '当前来源未提供可自动读取的开放全文，可通过来源链接访问或手动导入 PDF。');
}

function abstractOnly(paper: ExternalPaper, note: string): ExternalPaperRead {
  return { paper, kind: paper.abstract ? 'abstract' : 'metadata', pageKind: 'section',
    pages: paper.abstract ? [{ pageNumber: 1, text: paper.abstract }] : [], note: `${note} ${paper.abstract ? '仅取得摘要，不代表已阅读正文。' : '只有题录，不含原文证据。'}` };
}
