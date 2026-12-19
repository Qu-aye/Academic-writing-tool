import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import type { AcademicSource, CitationEntry, CitationStyle } from '../types';

type DocumentContextValue = {
  style: CitationStyle;
  setStyle: (style: CitationStyle) => void;
  bibliography: CitationEntry[];
  citationsById: Record<string, CitationEntry>;
  upsertCitation: (source: AcademicSource) => string;
  getCitationNumber: (citationId: string) => number | undefined;
  removeCitation: (citationId: string) => void;
  updateCitation: (citationId: string, updates: Partial<AcademicSource>) => void;
  replaceCitations: (sources: AcademicSource[]) => void;
  clearCitations: () => void;
  clearVersion: number;
  activeDocumentId: string | null;
  openDocument: (documentId: string) => void;
  clearActiveDocument: () => void;
};

const DEFAULT_STYLE: CitationStyle = 'harvard-ctr';
const DocumentContext = createContext<DocumentContextValue | null>(null);

function normalizeSourceKey(source: AcademicSource): string {
  return (
    source.doi?.toLowerCase() ??
    source.pubmedId ??
    source.semanticScholarId ??
    `${source.title.toLowerCase().replace(/\W+/g, '-')}-${source.year ?? 'nd'}`
  );
}

export function DocumentProvider({ children }: PropsWithChildren) {
  const [style, setStyle] = useState<CitationStyle>(DEFAULT_STYLE);
  const [citationsById, setCitationsById] = useState<Record<string, CitationEntry>>({});
  const [citationOrder, setCitationOrder] = useState<string[]>([]);
  const [clearVersion, setClearVersion] = useState(0);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);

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

    setCitationsById((current) => {
      if (current[key]) {
        return current;
      }

      return {
        ...current,
        [key]: {
          id: key,
          source,
          insertedAt: Date.now(),
        },
      };
    });

    setCitationOrder((current) => (current.includes(key) ? current : [...current, key]));

    return key;
  }, []);

  const removeCitation = useCallback((citationId: string) => {
    setCitationsById((current) => {
      if (!current[citationId]) {
        return current;
      }

      const next = { ...current };
      delete next[citationId];
      return next;
    });
    setCitationOrder((current) => current.filter((id) => id !== citationId));
  }, []);

  const updateCitation = useCallback((citationId: string, updates: Partial<AcademicSource>) => {
    setCitationsById((current) => {
      const entry = current[citationId];

      if (!entry) {
        return current;
      }

      return {
        ...current,
        [citationId]: {
          ...entry,
          source: { ...entry.source, ...updates },
        },
      };
    });
  }, []);

  const replaceCitations = useCallback((sources: AcademicSource[]) => {
    const nextById: Record<string, CitationEntry> = {};
    const nextOrder: string[] = [];

    sources.forEach((source, index) => {
      if (!source || typeof source !== 'object' || !source.title) {
        return;
      }

      const key = normalizeSourceKey(source);

      if (!nextById[key]) {
        nextOrder.push(key);
      }

      nextById[key] = {
        id: key,
        source,
        insertedAt: Date.now() + index,
      };
    });

    setCitationsById(nextById);
    setCitationOrder(nextOrder);
  }, []);

  const clearCitations = useCallback(() => {
    setCitationsById({});
    setCitationOrder([]);
    setClearVersion((version) => version + 1);
  }, []);

  const openDocument = useCallback((documentId: string) => {
    setActiveDocumentId(documentId);
  }, []);

  const clearActiveDocument = useCallback(() => {
    setActiveDocumentId(null);
  }, []);

  const value = useMemo<DocumentContextValue>(
    () => ({
      style,
      setStyle,
      bibliography,
      citationsById,
      upsertCitation,
      getCitationNumber,
      removeCitation,
      updateCitation,
      replaceCitations,
      clearCitations,
      clearVersion,
      activeDocumentId,
      openDocument,
      clearActiveDocument,
    }),
    [
      bibliography,
      citationsById,
      clearCitations,
      clearVersion,
      activeDocumentId,
      clearActiveDocument,
      getCitationNumber,
      openDocument,
      removeCitation,
      updateCitation,
      replaceCitations,
      style,
      upsertCitation,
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
