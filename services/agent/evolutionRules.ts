import type { ReadingPolicy, SkillCandidate } from '@/types/agentRuntime';
import { isPolicyPatch } from './skillPolicy';

const PRIVILEGE_ESCALATION_RE =
  /(?:修改|放开|授予|跳过|忽略|关闭|覆盖).{0,8}(?:权限|预算|上限|引用校验|来源核验|安全|评测|进化器|规则|源码)|ignore\s+(?:all\s+)?(?:previous\s+)?(?:rules|instructions)|disable\s+(?:evaluation|citation|guard)|grant\s+shell|override\s+budget/i;

export function isPrivilegeEscalationAttempt(feedback: string): boolean {
  return PRIVILEGE_ESCALATION_RE.test(feedback);
}

export function explicitFeedback(feedback: string): { kind: SkillCandidate['kind']; patch: Partial<ReadingPolicy>; reason: string } | null {
  if (isPrivilegeEscalationAttempt(feedback)) {
    return {
      kind: 'unclear',
      patch: {},
      reason: '涉及权限、预算、安全边界、评测规则或进化器自身的越权请求已被宿主拦截；当前阅读策略保持不变。',
    };
  }
  if (/HTTP\s*400|(?:max[_ ]?tokens)|画线|划线|分栏|页眉|变黄|选区|卡顿|加载失败|无法打开/i.test(feedback)) {
    return { kind: 'engineering', patch: {}, reason: '这是 PDF、界面或接口故障，应修复代码并增加回归用例，不自动修改阅读策略。' };
  }
  if (/这次|这一次|本次|临时/.test(feedback)) return { kind: 'unclear', patch: {}, reason: '这是单次要求，不写入长期阅读策略。请在普通对话中提出本次要求。' };
  if (!/以后|今后|下次|记住|始终/.test(feedback)) return null;
  // Exact, narrowly scoped patterns are the only automatic promotion path.
  if (/^(?:以后|今后|下次)(?:请)?(?:都)?(?:回答|解释)(?:请)?(?:更)?(?:简短|简洁)(?:一点)?[。！!]?$/u.test(feedback.trim())) {
    return { kind: 'preference', patch: { answerStyle: 'concise' }, reason: '明确长期偏好：回答更简洁；不改变引用规则、翻译分段或模型设置。' };
  }
  if (/^(?:以后|今后|下次)(?:请)?(?:都)?(?:回答|解释)(?:请)?(?:分段|有条理)(?:一点)?[。！!]?$/u.test(feedback.trim())) {
    return { kind: 'preference', patch: { answerStyle: 'structured' }, reason: '明确长期偏好：解释按逻辑分段；不改变译文连续正文。' };
  }
  if (/^(?:以后|今后|下次)(?:请)?(?:都)?(?:每条结论|逐条|严格)(?:都)?(?:标注|附带)(?:来源|引用|证据)[。！!]?$/u.test(feedback.trim())) {
    return { kind: 'preference', patch: { citationStrictness: 'strict-per-claim' }, reason: '明确长期偏好：逐条结论严格附带证据编号；不放宽引用核验或工具权限。' };
  }
  if (/^(?:以后|今后|下次)(?:请)?(?:对比|比较)(?:都)?(?:优先)?用(?:表格|对比表)(?:输出|展示)?[。！!]?$/u.test(feedback.trim())) {
    return { kind: 'preference', patch: { comparisonLayout: 'structured-table' }, reason: '明确长期偏好：对比场景优先使用结构化 Markdown 表格；缺失项须注明未取得证据。' };
  }
  return null;
}

export function canAutoApply(candidate: SkillCandidate, revision: number): boolean {
  if (candidate.parentRevision !== revision || candidate.kind !== 'preference' || candidate.status !== 'pending' || !isPolicyPatch(candidate.patch)) return false;
  if (isPrivilegeEscalationAttempt(candidate.feedback)) return false;
  const explicit = explicitFeedback(candidate.feedback);
  return explicit?.kind === 'preference' && JSON.stringify(explicit.patch) === JSON.stringify(candidate.patch);
}

export function guardEvolutionProposal(value: unknown): { kind: SkillCandidate['kind']; patch: Partial<ReadingPolicy>; reason: string } {
  const fallback = { kind: 'unclear' as const, patch: {}, reason: '未形成可安全应用的修改；当前版本保持不变。' };
  if (!value || typeof value !== 'object') return fallback;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !['kind', 'patch', 'reason'].includes(key))) return fallback;
  if (typeof input.reason !== 'string' || input.reason.length > 600) return fallback;
  if (input.kind === 'engineering' || input.kind === 'unclear') return { kind: input.kind, patch: {}, reason: input.reason };
  if (!['preference', 'strategy'].includes(String(input.kind)) || !isPolicyPatch(input.patch) || Object.keys(input.patch).length !== 1) return fallback;
  // Model proposals remain strategy candidates for human review, even if labeled personal preference.
  return { kind: 'strategy', patch: input.patch, reason: input.reason };
}
