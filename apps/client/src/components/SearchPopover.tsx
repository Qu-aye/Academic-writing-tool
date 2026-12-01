import { useEffect, useMemo, useRef, useState } from 'react';
import { searchAcademicSources, SearchApiError } from '../api/search';
import { useAuth } from '../context/AuthContext';
import { useDocument } from '../context/DocumentContext';
import { computeYearBuckets, formatSearchPreviewBibliography } from '../lib/citationFormatting';
import type { AcademicSource } from '../types';

type SearchPopoverProps = {
  query: string;
  visible: boolean;
  top: number;
  left: number;
  onInsert: (source: AcademicSource) => void;
};

const MIN_SEARCH_QUERY_LENGTH = 5;

type SortOrder = 'recent-past' | 'past-recent';
type YearFilter = '' | '5' | '10';

const sortOptions: { value: SortOrder; label: string }[] = [
  { value: 'recent-past', label: 'Newest First' },
  { value: 'past-recent', label: 'Oldest First' },
];

const yearFilterOptions: { value: YearFilter; label: string }[] = [
  { value: '', label: 'All Years' },
  { value: '5', label: 'Last 5 Years' },
  { value: '10', label: 'Last 10 Years' },
];

function getSearchErrorMessage(error: unknown, isSignedIn: boolean): string {
  if (error instanceof SearchApiError) {
    if (error.status === 401) {
      return 'Please sign in to search academic sources.';
    }
    if (error.status === 402) {
      return error.details ?? 'Free search quota exceeded. Upgrade to continue academic source lookups.';
    }
    if (error.details) {
      return error.details;
    }
  }
  return isSignedIn ? 'Search is temporarily unavailable.' : 'Sign in to search academic sources.';
}

function applySortAndFilter(
  sources: AcademicSource[],
  sortOrder: SortOrder,
  yearFilter: YearFilter,
): AcademicSource[] {
  const currentYear = new Date().getFullYear();
  let filtered = [...sources];

  if (yearFilter === '5') {
    filtered = filtered.filter((s) => s.year != null && s.year >= currentYear - 5);
  } else if (yearFilter === '10') {
    filtered = filtered.filter((s) => s.year != null && s.year >= currentYear - 10);
  }

  filtered.sort((a, b) => {
    const yearA = a.year ?? 0;
    const yearB = b.year ?? 0;
    return sortOrder === 'recent-past' ? yearB - yearA : yearA - yearB;
  });

  return filtered;
}

export function SearchPopover({ query, visible, top, left, onInsert }: SearchPopoverProps) {
  const { getIdToken, refreshProfile, user } = useAuth();
  const { style } = useDocument();
  const [results, setResults] = useState<AcademicSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewYearBucket, setPreviewYearBucket] = useState<string>('All years');
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent-past');
  const [activeYearFilter, setActiveYearFilter] = useState<YearFilter>('');
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const displayedResults = useMemo(
    () => applySortAndFilter(results, sortOrder, activeYearFilter),
    [results, sortOrder, activeYearFilter],
  );

  const filterBuckets = useMemo(() => computeYearBuckets(results), [results]);

  const previewBibliographyHtml = useMemo(
    () => formatSearchPreviewBibliography(results, style, previewYearBucket),
    [results, style, previewYearBucket],
  );

  useEffect(() => {
    if (!visible) {
      setDragOffset(null);
      setDragging(false);
      dragStartRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    const normalizedQuery = query.trim();
    if (!visible || normalizedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
      setResults([]);
      setError(null);
      setLoading(false);
      setPreviewYearBucket('All years');
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      setPreviewYearBucket('All years');
      try {
        const response = await searchAcademicSources(
          normalizedQuery,
          controller.signal,
          getIdToken,
        );
        setResults(response.results);
        void refreshProfile();
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(getSearchErrorMessage(err, Boolean(user)));
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 350);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [getIdToken, query, refreshProfile, user, visible]);

  useEffect(() => {
    if (!dragging) {
      return;
    }
    function handlePointerMove(event: PointerEvent) {
      if (!dragStartRef.current) return;
      const dx = event.clientX - dragStartRef.current.x;
      const dy = event.clientY - dragStartRef.current.y;
      setDragOffset({ x: dx, y: dy });
    }
    function handlePointerUp() {
      setDragging(false);
      dragStartRef.current = null;
    }
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragging]);

  function handleDragStart(event: React.PointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest('select, button')) {
      return;
    }
    dragStartRef.current = { x: event.clientX, y: event.clientY };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  if (!visible) {
    return null;
  }

  const normalizedQuery = query.trim();
  const popoverTop = dragOffset ? top + dragOffset.y : top;
  const popoverLeft = dragOffset ? left + dragOffset.x : left;
  const clampedTop = Math.max(0, Math.min(popoverTop, window.innerHeight - 120));
  const clampedLeft = Math.max(0, Math.min(popoverLeft, window.innerWidth - 420));

  return (
    <div
      className="search-popover"
      style={{ top: clampedTop, left: clampedLeft }}
    >
      <div
        className="search-popover__header"
        onPointerDown={handleDragStart}
        style={{ cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' }}
      >
        <span>Related academic sources</span>
        <span className="search-popover__drag-handle" aria-hidden="true">⋮⋮</span>
        <div className="search-popover__controls">
          <select
            className="search-popover__control-select"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as SortOrder)}
            aria-label="Sort search results"
          >
            {sortOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
          <select
            className="search-popover__control-select"
            value={activeYearFilter}
            onChange={(e) => setActiveYearFilter(e.target.value as YearFilter)}
            aria-label="Filter results by age"
          >
            {yearFilterOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      {normalizedQuery.length < MIN_SEARCH_QUERY_LENGTH && (
        <p className="search-popover__status">
          Select at least {MIN_SEARCH_QUERY_LENGTH} characters to search academic sources.
        </p>
      )}

      {loading && (
        <p className="search-popover__status">
          Searching Semantic Scholar, Crossref, PubMed, and OpenAlex...
        </p>
      )}
      {error && (
        <p className="search-popover__status search-popover__status--error">
          {error}
        </p>
      )}
      {!loading && !error && displayedResults.length === 0 && normalizedQuery.length >= MIN_SEARCH_QUERY_LENGTH && (
        <p className="search-popover__status">
          No related sources found for this selection.
        </p>
      )}

      <div className="search-results">
        {displayedResults.map((result) => (
          <button
            key={`${result.provider}-${result.id}`}
            type="button"
            className="search-result-card"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onInsert(result)}
          >
            <strong>{result.title}</strong>
            <span>
              {result.authors[0]?.family ?? result.authors[0]?.literal ?? result.authors[0]?.given ?? 'Unknown author'}
              {result.year ? ` • ${result.year}` : ''}
              {result.containerTitle ? ` • ${result.containerTitle}` : ''}
            </span>
            <small>{result.provider}</small>
          </button>
        ))}
      </div>

      {!loading && results.length > 0 && previewBibliographyHtml && (
        <div className="search-popover__citation">
          <div className="search-popover__citation-header">
            <span>Reference Preview ({style.toUpperCase()})</span>
            {filterBuckets.length > 1 && (
              <select
                className="search-popover__year-filter"
                value={previewYearBucket}
                onChange={(e) => setPreviewYearBucket(e.target.value)}
                aria-label="Filter reference preview by year range"
              >
                {filterBuckets.map((bucket) => (
                  <option key={bucket.label} value={bucket.label}>
                    {bucket.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div
            className="search-popover__bibliography"
            dangerouslySetInnerHTML={{ __html: previewBibliographyHtml }}
          />
        </div>
      )}
    </div>
  );
}
