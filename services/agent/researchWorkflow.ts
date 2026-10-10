import type { DocumentPageText } from '@/types/pdf';
import type { ResearchActivity, ResearchRequest } from '@/types/research';
import type { EvidenceSource } from '@/types/agentRuntime';
import { preparePaperAgent, type PaperEvidence } from './paperRetrieval';

export const RESEARCH_LIMITS = Object.freeze({ planningRounds: 6, toolCalls: 12, timeoutMs: 180_000, outputChars: 24000 });

export function researchInstructions(request?: ResearchRequest): string {
  if (!request) return '';
  const goal = request.mode === 'related' ? '查找相关文献，输出推荐阅读顺序和与主题的关联；题录或摘要只能支持初步筛选。'
    : request.mode === 'insights' ? '阅读候选后给出文献洞察：共识、分歧、研究局限和可能的下一步。研究机会须标注为推断。'
      : '阅读后对比论文。按研究问题、方法、数据/样本、实验条件、指标与结果、局限生成 Markdown 对比表，再给出有证据的异同。';
  return `联网研究任务：${goal}
先根据用户主题或当前论文提炼简短英文关键词，调用 search_external_papers；保留用户选定年份和排序。可用第二组关键词补查，不能将候选题名当作原文结论。优先选择与问题相关、带 PMCID 或来自 arXiv 的候选以增加取得全文的机会。
${request.mode === 'related' ? '按需读取最相关候选。' : `从候选中选择最多 ${request.paperLimit} 篇与问题有关的独立论文，调用 read_external_paper 取得证据。同一论文的不同来源/版本不能算不同研究。`}
若与当前论文比较，先用 search_document 读取当前论文。只有实际返回的 evidence 可支持结论。逐篇注明全文片段、仅摘要或不可读取；未取得证据的表格项写“未取得证据”，不可补写数字。
不同数据集、样本和评价指标下的性能数字不能直接排名。区分文献事实、跨文献归纳与待验证的推断。说明检索时间、关键词和覆盖缺口；本次是有限文献调查，不声称穷尽领域或证明不存在其他研究。`;
}

// Cover the question and multiple research dimensions without sending entire papers.
export function researchEvidence(pages: DocumentPageText[], query: string): PaperEvidence[] {
  const groups = [
    preparePaperAgent(pages, query, null).evidence,
    preparePaperAgent(pages, 'method dataset participants sample experimental conditions', null).evidence,
    preparePaperAgent(pages, 'results metrics accuracy limitations discussion', null).evidence,
    preparePaperAgent(pages, 'summary', null).evidence,
  ];
  const seen = new Set<string>();
  const selected: PaperEvidence[] = [];
  for (let index = 0; index < 3; index++) for (const group of groups) {
    const item = group[index];
    if (!item) continue;
    const key = `${item.pageNumber}:${item.text}`;
    if (!seen.has(key)) { seen.add(key); selected.push(item); }
    if (selected.length === 5) return selected;
  }
  return selected;
}

export function researchGaps(request: ResearchRequest | undefined, activity: ResearchActivity, sources: EvidenceSource[]): string[] {
  if (!request) return [];
  const gaps: string[] = [];
  if (!activity.searches.length) gaps.push('尚未执行外部文献检索。');
  else if (!activity.searches.some((search) => search.papers.length)) gaps.push('本次检索没有返回可用候选，不能据此断言该方向没有相关研究。');
  if (request.mode !== 'related') {
    const withEvidence = activity.reads.filter((read) => read.evidenceIds.length);
    if (withEvidence.length < request.paperLimit) gaps.push(`目标阅读 ${request.paperLimit} 篇外部论文，实际取得 ${withEvidence.length} 篇的相关证据。`);
    if (request.mode === 'compare' && new Set(sources.map((source) => source.documentId)).size < 2) gaps.push('不足两篇独立论文的证据，无法形成有依据的跨文献对比。');
  }
  if (activity.reads.some((read) => read.access === 'abstract')) gaps.push('部分论文仅取得摘要，实验细节和完整局限仍需核对全文。');
  return gaps;
}

export function pendingResearchStep(request: ResearchRequest | undefined, activity: ResearchActivity): string | null {
  if (!request) return null;
  if (!activity.searches.length) return '还没有执行联网检索，请先调用 search_external_papers。';
  const candidates = new Set(activity.searches.flatMap((search) => search.papers.map((paper) => paper.id)));
  if (request.mode !== 'related' && activity.reads.length < Math.min(request.paperLimit, candidates.size)) {
    return '洞察与对比需要读取候选论文。请调用 read_external_paper；若来源不可用，保留失败记录并说明缺口。';
  }
  return null;
}
