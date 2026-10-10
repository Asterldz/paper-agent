'use client';

import type { AgentRunReport } from '@/types/agentRuntime';
import type { ExternalPaper } from '@/types/externalPaper';
import { sameExternalPaper } from '@/services/agent/externalPaperIdentity';

const labels = { 'full-text': '已取得全文片段', abstract: '仅摘要', metadata: '只有题录', unavailable: '不可读取' };

function sourceUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && ['doi.org', 'europepmc.org', 'arxiv.org'].includes(url.hostname) && !url.username && !url.password) return url.toString();
  } catch { /* Invalid source metadata stays plain text. */ }
}

export function ResearchResults({ report, content }: { report: AgentRunReport; content: string }) {
  const research = report.research;
  if (!research) return null;
  const papers: ExternalPaper[] = [];
  for (const paper of [...research.searches.flatMap((search) => search.papers), ...research.reads.map((read) => read.paper)]) {
    const index = papers.findIndex((candidate) => sameExternalPaper(candidate, paper));
    if (index < 0) papers.push(paper);
    else papers[index] = { ...papers[index], ...paper };
  }
  const exportResearch = () => {
    const metadata = research.searches.map((search) => `- ${new Date(search.searchedAt).toISOString()} · ${search.query} · ${search.options.yearFrom ?? '不限'}—${search.options.yearTo ?? '不限'}`).join('\n');
    const sources = report.sources.map((source) => `- [${source.id}] ${source.title} · ${source.locator ?? `PDF 第 ${source.pageNumber} 页`}${source.url ? ` · ${source.url}` : ''}`).join('\n');
    const url = URL.createObjectURL(new Blob([`# 文献研究结果\n\n${content}\n\n## 来源\n${sources}\n\n## 检索记录\n${metadata}\n\n## 覆盖缺口\n${research.gaps.map((gap) => `- ${gap}`).join('\n') || '请按已读取范围核对原文。'}\n`], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `paper-research-${report.runId}.md`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="research-results">
    <details>
      <summary>候选 {papers.length} 篇 · 取得证据 {research.reads.filter((read) => read.evidenceIds.length).length} 篇</summary>
      {research.searches.map((search, index) => <p className="my-2 text-[#7b818c]" key={index}>检索词：{search.query}<br />时间：{new Date(search.searchedAt).toLocaleString()} · {search.options.yearFrom ?? '不限'}—{search.options.yearTo ?? '不限'}</p>)}
      {papers.map((paper) => {
        const read = research.reads.find((item) => sameExternalPaper(item.paper, paper));
        const url = sourceUrl(paper.url);
        return <article className="research-paper-card" key={paper.id}>
          <p className="font-medium">{url ? <a href={url} rel="noopener noreferrer" target="_blank">{paper.title} ↗</a> : paper.title}</p>
          <p className="text-[#7b818c]">{paper.year ?? '年份未知'} · {paper.provider}{paper.publicationType === 'preprint' ? ' · 预印本' : ''}{paper.venue && paper.venue !== paper.provider ? ` · ${paper.venue}` : ''}</p>
          <p className={read?.evidenceIds.length ? 'text-[#527267]' : 'text-[#8a713d]'}>{read ? `${labels[read.access]} · 证据 ${read.evidenceIds.length} 条` : '候选，尚未读取'}</p>
          {read ? <p className="mt-1 text-[#7b818c]">{read.note}</p> : null}
          {paper.abstract ? <details className="mt-1 text-[#7b818c]"><summary>查看来源摘要</summary><p className="mt-1">{paper.abstract}</p></details> : null}
        </article>;
      })}
    </details>
    {research.gaps.map((gap) => <p className="mt-1 text-amber-800" key={gap}>{gap}</p>)}
    <button className="mt-2 underline" onClick={exportResearch} type="button">导出研究结果 Markdown</button>
  </div>;
}
