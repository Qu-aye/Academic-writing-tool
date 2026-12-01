import { useEffect, useMemo, useRef, useState } from "react";
import { searchAcademicSources, SearchApiError } from "../api/search";
import { useAuth } from "../context/AuthContext";
import { useDocument } from "../context/DocumentContext";
import { formatBibliography } from "../lib/citationFormatting";
import type { AcademicSource, CitationFilterBucket } from "../types";

type SearchPopoverProps = {
  query: string;
  visible: boolean;
  top: number;
  left: number;
  onInsert: (source: AcademicSource) => void;
};

const MIN_SEARCH_QUERY_LENGTH = 5;
const ALL_BUCKETS = "all";

type SortOrder = "recent-past" | "past-recent";
type YearFilter = "" | "5" | "10" | "all";

const sortOptions: { value: SortOrder; label: string }[] = [
  { value: "recent-past", label: "Sort: Recent to Past (Newest First)" },
  { value: "past-recent", label: "Sort: Past to Recent (Oldest First)" },
];

const yearFilterOptions: { value: YearFilter; label: string }[] = [
  { value: "", label: "Filter: All Years" },
  { value: "5", label: "Filter: Last 5 Years" },
  { value: "10", label: "Filter: Last 10 Years" },
];

function getSearchErrorMessage(error: unknown, isSignedIn: boolean): string {
  if (error instanceof SearchApiError) {
    if (error.status === 401) {
      return "Please sign in to search academic sources.";
    }
    if (error.status === 402) {
      return error.details ?? "Free search quota exceeded. Upgrade to continue academic source lookups.";
    }
    if (error.details) {
      return error.details;
    }
  }
  return isSignedIn ? "Search is temporarily unavailable." : "Sign in to search academic sources.";
}

/** Year buckets are derived locally from the fetched results — no second API round trip. */
function buildYearBuckets(sources: AcademicSource[]): CitationFilterBucket[] {
  const years = sources
    .map((source) => source.year)
    .filter((year): year is number => typeof year === "number");

  if (years.length === 0) {
    return [];
  }

  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const range = maxYear - minYear;

  if (range <= 5) {
    return [{ label: `${minYear}–${maxYear}`, minYear, maxYear }];
  }

  const bucketSize = Math.ceil(range / 3);
  const buckets: CitationFilterBucket[] = [];
  let start = minYear;

  while (start <= maxYear) {
    const end = Math.min(start + bucketSize - 1, maxYear);
    buckets.push({ label: `${start}–${end}`, minYear: start, maxYear: end });
    start = end + 1;
  }

  return buckets;
}

function applySortAndFilter(
  sources: AcademicSource[],
  sortOrder: SortOrder,
  yearFilter: YearFilter,
): AcademicSource[] {
  const currentYear = new Date().getFullYear();
  let filtered = [...sources];

  if (yearFilter === "5") {
    filtered = filtered.filter((source) => source.year != null && source.year >= currentYear - 5);
  } else if (yearFilter === "10") {
    filtered = filtered.filter((source) => source.year != null && source.year >= currentYear - 10);
  }

  filtered.sort((left, right) => {
    const yearLeft = left.year ?? 0;
    const yearRight = right.year ?? 0;
    return sortOrder === "recent-past" ? yearRight - yearLeft : yearLeft - yearRight;
  });

  return filtered;
}

export function SearchPopover({ query, visible, top, left, onInsert }: SearchPopoverProps) {
  const { getIdToken, user, refreshProfile } = useAuth();
  const { style } = useDocument();
  const [results, setResults] = useState<AcademicSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<SortOrder>("recent-past");
  const [activeYearFilter, setActiveYearFilter] = useState<YearFilter>("");
  const [selectedBucket, setSelectedBucket] = useState<string>(ALL_BUCKETS);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const displayedResults = useMemo(
    () => applySortAndFilter(results, sortOrder, activeYearFilter),
    [activeYearFilter, results, sortOrder],
  );

  const yearBuckets = useMemo(() => buildYearBuckets(results), [results]);

  const previewSources = useMemo(() => {
    if (selectedBucket === ALL_BUCKETS) {
      return displayedResults;
    }

    const bucket = yearBuckets.find((entry) => entry.label === selectedBucket);

    if (!bucket) {
      return displayedResults;
    }

    return displayedResults.filter(
      (source) =>
        typeof source.year === "number" &&
        source.year >= bucket.minYear &&
        source.year <= bucket.maxYear,
    );
  }, [displayedResults, selectedBucket, yearBuckets]);

  const bibliographyHtml = useMemo(() => {
    if (previewSources.length === 0) {
      return "";
    }

    return formatBibliography(
      previewSources.map((source) => ({ source })),
      style,
    );
  }, [previewSources, style]);

  useEffect(() => {
    if (!visible) {
      setDragOffset(null);
      setDragging(false);
      dragStartRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    setSelectedBucket(ALL_BUCKETS);
  }, [results]);

  useEffect(() => {
    const normalizedQuery = query.trim();

    if (!visible || normalizedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setLoading(true);
      setError(null);

      try {
        const response = await searchAcademicSources(query, controller.signal, getIdToken);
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
      setDragOffset({
        x: event.clientX - dragStartRef.current.x,
        y: event.clientY - dragStartRef.current.y,
      });
    }

    function handlePointerUp() {
      setDragging(false);
      dragStartRef.current = null;
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [dragging]);

  function handleDragStart(event: React.PointerEvent<HTMLDivElement>) {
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
    <div className="search-popover" style={{ top: clampedTop, left: clampedLeft }}>
      <div className="search-popover__header" onPointerDown={handleDragStart}>
        <span>Related academic sources</span>
        <span className="search-popover__drag-handle" aria-hidden="true">
          ⋮⋮
        </span>
        <div className="search-popover__controls">
          <select
            className="search-popover__control-select"
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value as SortOrder)}
          >
            {sortOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            className="search-popover__control-select"
            value={activeYearFilter}
            onChange={(event) => setActiveYearFilter(event.target.value as YearFilter)}
          >
            {yearFilterOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && (
        <p className="search-popover__status">
          Searching Semantic Scholar, Crossref, PubMed, and OpenAlex...
        </p>
      )}

      {error && <p className="search-popover__status search-popover__status--error">{error}</p>}

      {!loading && !error && results.length === 0 && normalizedQuery.length >= MIN_SEARCH_QUERY_LENGTH && (
        <p className="search-popover__status">No related sources found for this selection.</p>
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
              {result.authors[0]?.family ??
                result.authors[0]?.literal ??
                result.authors[0]?.given ??
                "Unknown author"}
              {result.year ? ` • ${result.year}` : ""}
              {result.containerTitle ? ` • ${result.containerTitle}` : ""}
            </span>
            <small>{result.provider}</small>
          </button>
        ))}
      </div>

      {normalizedQuery.length >= MIN_SEARCH_QUERY_LENGTH && bibliographyHtml && (
        <div className="search-popover__citation">
          <div className="search-popover__citation-header">
            <span>Generated Bibliography</span>
            {yearBuckets.length > 0 && (
              <select
                className="search-popover__year-filter"
                value={selectedBucket}
                onChange={(event) => setSelectedBucket(event.target.value)}
              >
                <option value={ALL_BUCKETS}>All years</option>
                {yearBuckets.map((bucket) => (
                  <option key={bucket.label} value={bucket.label}>
                    {bucket.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div
            className="search-popover__bibliography"
            dangerouslySetInnerHTML={{ __html: bibliographyHtml }}
          />
        </div>
      )}
    </div>
  );
}
