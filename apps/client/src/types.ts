export type CitationStyle = 'harvard-ctr' | 'apa' | 'mla' | 'vancouver';
export type ExportFormat = 'pdf' | 'docx' | 'doc' | 'rtf' | 'html' | 'txt' | 'md';

export type AuthorName = {
  given?: string;
  family?: string;
  literal?: string;
};

export type AcademicSource = {
  id: string;
  provider: 'semantic-scholar' | 'crossref' | 'pubmed' | 'openalex';
  title: string;
  authors: AuthorName[];
  year?: number;
  containerTitle?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  articleNumber?: string;
  accessDate?: string;
  doi?: string;
  url?: string;
  abstract?: string;
  pubmedId?: string;
  semanticScholarId?: string;
};

export type SearchResponse = {
  query: string;
  results: AcademicSource[];
};

export type DocumentParseResponse = {
  fileName: string;
  fileType: string;
  html: string;
};

export type CitationEntry = {
  id: string;
  source: AcademicSource;
  insertedAt: number;
};

export type CitationFilterBucket = {
  label: string;
  minYear: number;
  maxYear: number;
};

export type CitationResponse = {
  bibliographyString: string;
  filterBuckets: CitationFilterBucket[];
  sourceCount: number;
};

export type WorkspaceRole = 'owner' | 'editor' | 'viewer';

export type WorkspaceMember = {
  userId: string;
  role: WorkspaceRole;
};

export type Workspace = {
  workspaceId: string;
  name: string;
  ownerId: string;
  members: WorkspaceMember[];
};
