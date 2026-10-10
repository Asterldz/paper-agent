import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { searchExternalPapers, validateSearchOptions } from '../services/agent/externalPaperServer';
import { createLiteratureTools, type LiteratureEnvironment } from '../services/agent/literatureTools';
import { runLiteratureGraph } from '../services/agent/literatureGraph';
import { RESEARCH_LIMITS } from '../services/agent/researchWorkflow';
import { DEFAULT_READING_POLICY } from '../services/agent/skillPolicy';
import { PaperMessage } from '../components/assistant/PaperMessage';
import { ResearchResults } from '../components/assistant/ResearchResults';
import { matchesExternalPaperId, sameExternalPaper } from '../services/agent/externalPaperIdentity';
import { GET } from '../app/api/papers/route';
import type { ExternalPaper, ExternalPaperRead } from '../types/externalPaper';

const arxiv = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2501.12345v2</id><title>EEG artifact removal with neural networks</title><published>2025-01-21T00:00:00Z</published><summary>Independent EEG recordings were used to compare artifact removal methods.</summary><author><name>A. Researcher</name></author></entry></feed>`;

test('topic search includes arXiv, filters years, preserves authors and merges duplicate DOI records', async () => {
  const urls: URL[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input)); urls.push(url);
    if (url.hostname === 'export.arxiv.org') return new Response(arxiv);
    if (url.hostname === 'api.crossref.org') return Response.json({ message: { items: [{ DOI: '10.1234/study', title: ['EEG primary study'], published: { 'date-parts': [[2024]] } }] } });
    return Response.json({ resultList: { result: [{ id: '1', source: 'PMC', pmcid: 'PMC1234', doi: '10.1234/study', title: 'EEG primary study', pubYear: '2024', abstractText: 'EEG study abstract.' },
      { id: '2', source: 'PMC', pmcid: 'PMC5678', title: 'Outdated study', pubYear: '2015' }] } });
  };
  const options = { yearFrom: 2023, yearTo: 2025, sort: 'newest' as const, limit: 3 };
  const result = await searchExternalPapers('EEG artifact removal', new AbortController().signal, fetcher, options);
  assert.equal(result.papers.length, 2); assert.equal(result.papers[0].provider, 'arXiv');
  assert.equal(result.papers[0].year, 2025); assert.equal(result.papers[0].publicationType, 'preprint');
  assert.deepEqual(result.papers[0].authors, ['A. Researcher']);
  assert.equal(result.papers[1].pmcid, 'PMC1234');
  assert.match(urls.find((url) => url.hostname === 'export.arxiv.org')!.searchParams.get('search_query')!, /submittedDate:\[202301010000 TO 202512312359\]/);
  assert.match(urls.find((url) => url.hostname === 'api.crossref.org')!.searchParams.get('filter')!, /from-pub-date:2023-01-01/);
  assert.match(urls.find((url) => url.hostname === 'www.ebi.ac.uk')!.searchParams.get('query')!, /FIRST_PDATE/);
  // Repeated metadata query reuses the daily arXiv cache.
  await searchExternalPapers('EEG artifact removal', new AbortController().signal, fetcher, options);
  assert.equal(urls.filter((url) => url.hostname === 'export.arxiv.org').length, 1);
});

test('research rejects invalid scope before network access, including API query parameters', async () => {
  for (const options of [{ yearFrom: 2025, yearTo: 2020 }, { yearFrom: NaN }, { limit: 1000 }]) assert.throws(() => validateSearchOptions(options));
  const response = await GET(new Request('http://localhost/api/papers?action=search&query=EEG&yearFrom=2025&yearTo=2020'));
  assert.equal(response.status, 400);
});

const papers: ExternalPaper[] = [1, 2, 3].map((n) => ({ id: `PMC${n}`, title: `Independent EEG study ${n}`, year: 2024, url: `https://europepmc.org/articles/PMC${n}`, provider: 'Europe PMC' }));
function environment(): LiteratureEnvironment {
  return { documentId: 'current', title: 'Current EEG paper', pages: [{ pageNumber: 1, text: 'The current EEG method was evaluated on independent subjects. Results and limitations depend on the dataset.' }],
    selection: null, listDocuments: async () => [], loadPages: async () => [], lookupTerms: () => [], signal: new AbortController().signal,
    research: { mode: 'compare', paperLimit: 3, search: { yearFrom: 2020, yearTo: 2025, sort: 'relevance' } },
    external: { search: async (_query, _signal, options) => { assert.equal(options?.yearFrom, 2020); return { papers, warnings: [] }; },
      read: async (id): Promise<ExternalPaperRead> => ({ paper: papers.find((paper) => paper.id === id)!, kind: id === 'PMC1' ? 'full-text' : id === 'PMC2' ? 'abstract' : 'metadata',
        pageKind: 'section', pages: id === 'PMC3' ? [] : [{ pageNumber: 1, text: 'The EEG method used a separate dataset and reported accuracy under controlled experimental conditions. Generalization to unseen subjects remains a limitation.' }], note: id === 'PMC2' ? 'Only abstract' : 'Read status' }) } };
}

test('conversation-selected research captures scope once without a UI-selected task', async () => {
  const env = environment(); delete env.research;
  let activations = 0;
  env.onResearchActivated = (request) => { activations++; assert.equal(request.mode, 'insights'); assert.equal(request.paperLimit, 2); };
  env.external!.search = async (_query, _signal, options) => {
    assert.deepEqual(options, { yearFrom: 2020, yearTo: 2025, sort: 'newest', limit: 8 });
    return { papers, warnings: [] };
  };
  const kit = createLiteratureTools(env);
  const search = kit.tools.find((tool) => tool.name === 'search_external_papers')!;
  await search.invoke({ query: 'EEG artifacts', purpose: 'insights', paperLimit: 2, yearFrom: 2020, yearTo: 2025, sort: 'newest' });
  await search.invoke({ query: 'EEG denoising', purpose: 'compare', paperLimit: 4, yearFrom: 1900, yearTo: 2100, sort: 'relevance' });
  await search.invoke({ query: 'EEG independent components', purpose: 'related' });
  assert.equal(activations, 1);
  const request = (env as LiteratureEnvironment).research;
  assert.equal(request?.mode, 'compare'); assert.equal(request?.paperLimit, 2);
  assert.equal(kit.research.searches.length, 3);
});

test('conversation tool arguments cannot bypass scope validation or host limits', async () => {
  const env = environment(); delete env.research;
  let searches = 0, activations = 0;
  env.external!.search = async () => { searches++; return { papers, warnings: [] }; };
  env.onResearchActivated = () => { activations++; };
  const search: StructuredToolInterface = createLiteratureTools(env).tools.find((tool) => tool.name === 'search_external_papers')!;
  for (const args of [{ query: 'EEG', yearFrom: 2025, yearTo: 2020 }, { query: 'EEG', paperLimit: 100 },
    { query: 'EEG', purpose: 'unlimited' }, { query: 'EEG', timeoutMs: 999999 }]) await assert.rejects(search.invoke(args));
  assert.equal(searches, 0); assert.equal(activations, 0); assert.equal(env.research, undefined);
});

test('the unified dialogue activates research mid-run and keeps the deeper workflow available', async () => {
  const env = environment(); delete env.research;
  let decisions = 0;
  const result = await runLiteratureGraph({ env, question: '查找 2020—2025 年的两篇 EEG 论文，并与当前论文对比方法与局限', history: [], skill: '',
    policy: DEFAULT_READING_POLICY, revision: 0, runId: 'unified-dialogue', onChunk: () => {}, onEvent: () => {}, model: {
      decide: async (messages) => {
        decisions++;
        const prompt = messages[0] as SystemMessage;
        assert.match(String(prompt.content), /用户不需要选择任务/);
        if (decisions > 4) assert.match(String(prompt.content), /联网研究任务/);
        const calls = decisions === 1 ? [{ id: 'local', name: 'search_document', args: { query: 'EEG method' } }]
          : decisions === 2 ? [{ id: 'term', name: 'lookup_terms', args: { text: 'EEG artifacts' } }]
            : decisions === 3 ? [{ id: 'page', name: 'read_page', args: { page: 1 } }]
              : decisions === 4 ? [{ id: 'online', name: 'search_external_papers', args: { query: 'EEG artifact removal', purpose: 'compare', paperLimit: 2, yearFrom: 2020, yearTo: 2025 } }]
                : decisions === 5 ? papers.slice(0, 2).map((paper) => ({ id: paper.id, name: 'read_external_paper', args: { id: paper.id, query: 'method data results limitations' } })) : [];
        return new AIMessage({ content: calls.length ? '' : 'Ready', tool_calls: calls });
      },
      answer: async function* (messages) {
        const context = JSON.parse(String(messages.at(-1)!.content));
        assert.equal(context.research.request.mode, 'compare'); assert.equal(context.research.reads.length, 2);
        yield '对比基于实际阅读片段，第二篇仅有摘要。[E1]';
      },
    } });
  assert.equal(decisions, 6); assert.equal(result.report.modelCalls, 7); assert.equal(result.report.toolCalls, 6);
  assert.equal(result.report.research?.request?.paperLimit, 2); assert.equal(result.report.stopReason, 'complete');
});

test('ordinary conversation with external tools available never forces online research', async () => {
  const env = environment(); delete env.research;
  let searches = 0;
  env.external!.search = async () => { searches++; return { papers, warnings: [] }; };
  const result = await runLiteratureGraph({ env, question: '你好', history: [], skill: '', policy: DEFAULT_READING_POLICY, revision: 0,
    runId: 'ordinary-dialogue', onChunk: () => {}, onEvent: () => {}, model: { decide: async () => new AIMessage('Ready'), answer: async function* () { yield '你好！'; } } });
  assert.equal(searches, 0); assert.equal(result.report.modelCalls, 2); assert.equal(result.report.toolCalls, 0);
  assert.equal(result.report.research, undefined); assert.equal(env.research, undefined);
});

test('research graph searches then reads multiple papers and carries coverage gaps into the answer', async () => {
  let round = 0;
  const result = await runLiteratureGraph({ env: environment(), question: 'Compare EEG methods with the current paper', history: [], skill: '', policy: DEFAULT_READING_POLICY,
    revision: 0, runId: 'research-test', onChunk: () => {}, onEvent: () => {}, model: {
      decide: async () => {
        round++;
        if (round === 1) return new AIMessage({ content: '', tool_calls: [{ id: 'local', name: 'search_document', args: { query: 'EEG method' } }, { id: 'search', name: 'search_external_papers', args: { query: 'EEG artifact removal', yearFrom: 1900 } }] });
        if (round === 2) return new AIMessage({ content: '', tool_calls: papers.map((paper) => ({ id: paper.id, name: 'read_external_paper', args: { id: paper.id, query: 'method dataset results limitations' } })) });
        return new AIMessage('Ready');
      },
      answer: async function* (messages) {
        const final = messages.at(-1) as HumanMessage;
        const context = JSON.parse(String(final.content));
        assert.equal(context.research.reads.length, 3);
        assert.ok(context.research.gaps.some((gap: string) => gap.includes('仅取得摘要')));
        assert.ok(context.evidence.some((source: { sourceKind?: string }) => source.sourceKind === 'abstract'));
        yield '| 论文 | 方法 |\n| --- | --- |\n| 当前论文 | EEG [E1] |\n仅根据已取得证据比较。';
      },
    } });
  assert.equal(result.report.toolCalls, 5);
  assert.equal(result.report.research?.searches.length, 1);
  assert.deepEqual(result.report.research?.reads.map((read) => read.access), ['full-text', 'abstract', 'metadata']);
  assert.equal(result.report.research?.reads[2].evidenceIds.length, 0);
  assert.ok(result.report.research?.gaps.some((gap) => gap.includes('实际取得 2 篇')));
});

test('research without tool calls stops within its budget and records that no online evidence was obtained', async () => {
  let decisions = 0;
  const result = await runLiteratureGraph({ env: environment(), question: 'Find and compare papers', history: [], skill: '', policy: DEFAULT_READING_POLICY,
    revision: 0, runId: 'no-research', onChunk: () => {}, onEvent: () => {}, model: { decide: async () => { decisions++; return new AIMessage('Ready'); },
      answer: async function* () { yield 'No online evidence was obtained.'; } } });
  assert.equal(decisions, RESEARCH_LIMITS.planningRounds); assert.equal(result.report.toolCalls, 0);
  assert.equal(result.report.stopReason, 'budget');
  assert.ok(result.report.research?.gaps.includes('尚未执行外部文献检索。'));
});

test('research reading cap prevents extra requests and keeps individual failed reads visible', async () => {
  const env = environment(); env.research!.paperLimit = 2;
  let reads = 0;
  env.external!.read = async (id) => { reads++; if (id === 'PMC1') throw new Error('HTTP 403'); return { paper: papers[1], kind: 'abstract', pageKind: 'section', pages: [{ pageNumber: 1, text: 'An EEG method was tested under limited experimental conditions.' }], note: 'Only abstract' }; };
  const kit = createLiteratureTools(env);
  await kit.tools.find((tool) => tool.name === 'search_external_papers')!.invoke({ query: 'EEG' });
  for (const id of ['PMC1', 'PMC2', 'PMC3']) await kit.tools.find((tool) => tool.name === 'read_external_paper')!.invoke({ id, query: 'EEG' });
  assert.equal(reads, 2); assert.equal(kit.research.reads[0].access, 'unavailable');
  assert.equal(kit.research.reads[1].access, 'abstract'); assert.equal(kit.sources.length, 1);
});

test('a mismatched paper response cannot enter the research evidence', async () => {
  const env = environment();
  env.external!.read = async () => ({ paper: papers[1], kind: 'full-text', pageKind: 'section', pages: [{ pageNumber: 1, text: 'A wrong paper reports impressive EEG method accuracy.' }], note: 'Wrong source' });
  const kit = createLiteratureTools(env);
  await kit.tools.find((tool) => tool.name === 'search_external_papers')!.invoke({ query: 'EEG' });
  const result = JSON.parse(await kit.tools.find((tool) => tool.name === 'read_external_paper')!.invoke({ id: 'PMC1', query: 'accuracy' }));
  assert.equal(result.status, 'unavailable'); assert.equal(kit.sources.length, 0);
  assert.equal(kit.research.reads[0].access, 'unavailable');
});

test('arXiv versions count as one study but explicit requested versions must match', () => {
  const base = { ...papers[0], id: 'arxiv:2501.12345v2', doi: '10.48550/arXiv.2501.12345', provider: 'arXiv' as const };
  assert.equal(sameExternalPaper(base, { ...base, id: 'arxiv:2501.12345v1' }), true);
  assert.equal(matchesExternalPaperId('arxiv:2501.12345', base), true);
  assert.equal(matchesExternalPaperId('arxiv:2501.12345v1', base), false);
  const html = renderToStaticMarkup(createElement(ResearchResults, { content: 'Evidence [E1]', report: { runId: 'versions', framework: 'LangGraph', skillVersion: 'test', policyRevision: 0,
    modelCalls: 1, toolCalls: 2, elapsedMs: 1, firstTokenMs: 1, sources: [], trace: [], warnings: [], stopReason: 'complete',
    research: { searches: [{ query: 'EEG', options: {}, searchedAt: 0, papers: [{ ...base, id: 'arxiv:2501.12345v1' }], warnings: [] }],
      reads: [{ paper: base, access: 'full-text', evidenceIds: ['E1'], note: 'Read full text' }], gaps: [] } } }));
  assert.match(html, /候选 1 篇/); assert.match(html, /已取得全文片段/); assert.ok(!html.includes('候选，尚未读取'));
});

test('comparison tables render citation buttons while untrusted HTML remains escaped text', () => {
  const html = renderToStaticMarkup(createElement(PaperMessage, { content: '| 论文 | 结论 |\n| --- | --- |\n| A | 证据 [E1] <img src=x onerror=alert(1)> |',
    sources: [{ id: 'E1', documentId: 'current', title: 'Study', pageNumber: 2, text: 'Evidence' }], onSource: () => {} }));
  assert.match(html, /<table/); assert.match(html, /<button/); assert.match(html, /&lt;img/); assert.ok(!html.includes('<img'));
});
