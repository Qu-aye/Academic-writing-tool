import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AcademicSource, CitationEntry, CitationStyle } from '../types';

const VALID_STYLES: CitationStyle[] = ['harvard-ctr', 'apa', 'mla', 'vancouver'];

type RemovedCitationEvent = {
  citationId: string;
  nonce: number;
};

type DocumentContextValue = {
  style: CitationStyle;
  setStyle: (style: CitationStyle) => void;
  activeDocumentId: string | null;
  setActiveDocumentId: (id: string | null) => void;
  activeWorkspaceId: string | null;
  setActiveWorkspaceId: (id: string | null) => void;
  bibliography: CitationEntry[];
  citationsById: Record<string, CitationEntry>;
  upsertCitation: (source: AcademicSource) => string;
  removeCitation: (citationId: string) => void;
  getCitationNumber: (citationId: string) => number | undefined;
  clearCitations: () => void;
  hydrateDocumentCitations: (style: string | undefined, sources: unknown[]) => void;
  requestNewDraft: () => void;
  newDraftVersion: number;
  clearVersion: number;
  removedCitationEvent: RemovedCitationEvent | null;
};

const DEFAULT_STYLE: CitationStyle = 'harvard-ctr';
const DocumentContext = createContext<DocumentContextValue | null>(null);

export function normalizeSourceKey(source: AcademicSource): string {
  return (
    source.doi?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').toLowerCase() ??
    source.pubmedId ??
    source.semanticScholarId ??
    `${source.title.toLowerCase().replace(/\W+/g, '-')}-${source.year ?? 'nd'}`
  );
}

function isAcademicSource(value: unknown): value is AcademicSource {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<AcademicSource>;
  return typeof candidate.title === 'string' && Array.isArray(candidate.authors);
}

export function DocumentProvider({ children }: PropsWithChildren) {
  const [style, setStyle] = useState<CitationStyle>(DEFAULT_STYLE);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [citationsById, setCitationsById] = useState<Record<string, CitationEntry>>({});
  const [citationOrder, setCitationOrder] = useState<string[]>([]);
  const [clearVersion, setClearVersion] = useState(0);
  const [newDraftVersion, setNewDraftVersion] = useState(0);
  const [removedCitationEvent, setRemovedCitationEvent] = useState<RemovedCitationEvent | null>(null);
  const citationsRef = useRef(citationsById);
  citationsRef.current = citationsById;

  const bibliography = useMemo(
    () =>
      citationOrder
        .map((id) => citationsById[id])
        .filter((entry): entry is CitationEntry => Boolean(entry)),
    [citationOrder, citationsById],
  );

  const getCitationNumber = useCallback(
    (citationId: string) => {
      const index = citationOrder.indexOf(citationId);
      return index >= 0 ? index + 1 : undefined;
    },
    [citationOrder],
  );

  const upsertCitation = useCallback((source: AcademicSource) => {
    const key = normalizeSourceKey(source);
    if (citationsRef.current[key]) {
      return key;
    }

    const entry: CitationEntry = {
      id: key,
      source,
      insertedAt: Date.now(),
    };

    setCitationsById((current) => {
      if (current[key]) return current;
      return { ...current, [key]: entry };
    });
    setCitationOrder((current) => (current.includes(key) ? current : [...current, key]));

    return key;
  }, []);

  const removeCitation = useCallback((citationId: string) => {
    setCitationsById((current) => {
      if (!current[citationId]) return current;
      const next = { ...current };
      delete next[citationId];
      return next;
    });
    setCitationOrder((current) => current.filter((id) => id !== citationId));
    setRemovedCitationEvent((prev) => ({
      citationId,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  const clearCitations = useCallback(() => {
    setCitationsById({});
    setCitationOrder([]);
    setClearVersion((v) => v + 1);
  }, []);

  const requestNewDraft = useCallback(() => {
    setActiveDocumentId(null);
    setCitationsById({});
    setCitationOrder([]);
    setClearVersion((v) => v + 1);
    setNewDraftVersion((v) => v + 1);
  }, []);

  const hydrateDocumentCitations = useCallback((nextStyle: string | undefined, sources: unknown[]) => {
    const resolvedStyle: CitationStyle =
      nextStyle && VALID_STYLES.includes(nextStyle as CitationStyle)
        ? (nextStyle as CitationStyle)
        : DEFAULT_STYLE;

    setStyle(resolvedStyle);

    const nextById: Record<string, CitationEntry> = {};
    const nextOrder: string[] = [];

    sources.forEach((rawSource, index) => {
      if (!isAcademicSource(rawSource)) {
        return;
      }
      const key = normalizeSourceKey(rawSource);
      if (!nextById[key]) {
        nextById[key] = {
          id: key,
          source: rawSource,
          insertedAt: Date.now() + index,
        };
        nextOrder.push(key);
      }
    });

    setCitationsById(nextById);
    setCitationOrder(nextOrder);
  }, []);

  const value = useMemo<DocumentContextValue>(
    () => ({
      style,
      setStyle,
      activeDocumentId,
      setActiveDocumentId,
      activeWorkspaceId,
      setActiveWorkspaceId,
      bibliography,
      citationsById,
      upsertCitation,
      removeCitation,
      getCitationNumber,
      clearCitations,
      hydrateDocumentCitations,
      requestNewDraft,
      newDraftVersion,
      clearVersion,
      removedCitationEvent,
    }),
    [
      style,
      activeDocumentId,
      activeWorkspaceId,
      bibliography,
      citationsById,
      upsertCitation,
      removeCitation,
      getCitationNumber,
      clearCitations,
      hydrateDocumentCitations,
      requestNewDraft,
      newDraftVersion,
      clearVersion,
      removedCitationEvent,
    ],
  );

  return <DocumentContext.Provider value={value}>{children}</DocumentContext.Provider>;
}

export function useDocument() {
  const value = useContext(DocumentContext);

  if (!value) {
    throw new Error('useDocument must be used inside DocumentProvider');
  }

  return value;
}
