import type { ExternalPaper, ExternalPaperRead, ExternalSearchOptions } from './externalPaper';

export type ResearchMode = 'related' | 'insights' | 'compare';

export interface ResearchRequest {
  mode: ResearchMode;
  paperLimit: number;
  search: ExternalSearchOptions;
}

export interface ResearchSearch {
  query: string;
  options: ExternalSearchOptions;
  searchedAt: number;
  papers: ExternalPaper[];
  warnings: string[];
}

export interface ResearchRead {
  paper: ExternalPaper;
  access: ExternalPaperRead['kind'] | 'unavailable';
  evidenceIds: string[];
  note: string;
}

export interface ResearchActivity {
  searches: ResearchSearch[];
  reads: ResearchRead[];
}

export interface ResearchReport extends ResearchActivity {
  request?: ResearchRequest;
  gaps: string[];
}
