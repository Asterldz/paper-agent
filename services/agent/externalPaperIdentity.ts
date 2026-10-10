import type { ExternalPaper } from '@/types/externalPaper';

const DOI = /^10\.\d{4,9}\/[^\s<>"?#]+$/i;
const ARXIV = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i;

export function normalizeExternalId(input: string): string | null {
  const value = input.trim();
  if (/^PMC\d+$/i.test(value)) return value.toUpperCase();
  const doi = value.replace(/^doi:/i, '').replace(/^https:\/\/(?:dx\.)?doi\.org\//i, '');
  if (doi.length <= 250 && DOI.test(doi)) {
    const arxiv = doi.match(/^10\.48550\/arxiv\.(.+)$/i)?.[1];
    return arxiv && ARXIV.test(arxiv) ? `arxiv:${arxiv}` : `doi:${doi.toLowerCase()}`;
  }
  const arxiv = value.replace(/^arxiv:/i, '').replace(/^https:\/\/arxiv\.org\/(?:abs|pdf)\//i, '').replace(/\.pdf$/i, '');
  return ARXIV.test(arxiv) ? `arxiv:${arxiv}` : null;
}

export function externalIdKey(id: string): string {
  const normalized = normalizeExternalId(id) ?? id;
  return normalized.startsWith('arxiv:') ? normalized.replace(/v\d+$/, '') : normalized;
}

export function matchesExternalPaperId(id: string, paper: ExternalPaper): boolean {
  const requested = normalizeExternalId(id);
  if (!requested) return false;
  return [paper.id, paper.doi, paper.pmcid].some((value) => {
    if (!value) return false;
    const returned = normalizeExternalId(value);
    if (requested.startsWith('arxiv:') && /v\d+$/.test(requested)) return requested === returned;
    return returned !== null && externalIdKey(requested) === externalIdKey(returned);
  });
}

export function sameExternalPaper(a: ExternalPaper, b: ExternalPaper): boolean {
  return [a.id, a.doi, a.pmcid].some((id) => !!id && matchesExternalPaperId(externalIdKey(id), b));
}
