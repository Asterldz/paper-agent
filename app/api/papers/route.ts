import { normalizeExternalId, readExternalPaper, searchExternalPapers, validateSearchOptions } from '@/services/agent/externalPaperServer';
import type { ExternalSearchOptions } from '@/types/externalPaper';

let active = 0;
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const action = params.get('action');
  const query = params.get('query')?.trim() ?? '';
  const id = normalizeExternalId(params.get('id') ?? '');
  if ((action !== 'search' && action !== 'read') || (action === 'search' && (!query || query.length > 400)) || (action === 'read' && !id)) {
    return Response.json({ error: '请提供论文题名、DOI、PMCID 或 arXiv 编号。' }, { status: 400 });
  }
  let options: ExternalSearchOptions = {};
  if (action === 'search') {
    try {
      options = validateSearchOptions({ yearFrom: params.has('yearFrom') ? Number(params.get('yearFrom')) : undefined,
        yearTo: params.has('yearTo') ? Number(params.get('yearTo')) : undefined, limit: params.has('limit') ? Number(params.get('limit')) : undefined,
        sort: params.get('sort') as ExternalSearchOptions['sort'] ?? undefined });
    } catch (error) { return Response.json({ error: error instanceof Error ? error.message : '检索条件无效。' }, { status: 400 }); }
  }
  if (active >= 4) return Response.json({ error: '外部论文读取繁忙，请稍后重试。' }, { status: 429 });
  active++;
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]);
    const result = action === 'search' ? await searchExternalPapers(query, signal, fetch, options) : await readExternalPaper(id!, signal);
    const response = result instanceof Response ? result : Response.json(result);
    response.headers.set('Cache-Control', 'private, max-age=600');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '外部论文读取失败。' }, { status: 502 });
  } finally { active--; }
}
