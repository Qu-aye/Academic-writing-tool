import { useMemo, useState } from 'react';
import { useDocument } from '../context/DocumentContext';
import { formatBibliography, missingMetadataFields } from '../lib/citationFormatting';
import type { AcademicSource, CitationEntry } from '../types';

type CitationDraft = {
  volume: string;
  issue: string;
  pages: string;
  articleNumber: string;
  doi: string;
};

function draftFromSource(source: AcademicSource): CitationDraft {
  return {
    volume: source.volume ?? '',
    issue: source.issue ?? '',
    pages: source.pages ?? '',
    articleNumber: source.articleNumber ?? '',
    doi: source.doi ?? '',
  };
}

function optional(value: string): string | undefined {
  return value.trim() || undefined;
}

type CitedSourceItemProps = {
  entry: CitationEntry;
  onRemove: (citationId: string) => void;
  onUpdate: (citationId: string, updates: Partial<AcademicSource>) => void;
};

function CitedSourceItem({ entry, onRemove, onUpdate }: CitedSourceItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CitationDraft>(() => draftFromSource(entry.source));
  const missing = missingMetadataFields(entry.source);

  const startEditing = () => {
    setDraft(draftFromSource(entry.source));
    setEditing(true);
  };

  const save = () => {
    onUpdate(entry.id, {
      volume: optional(draft.volume),
      issue: optional(draft.issue),
      pages: optional(draft.pages),
      articleNumber: optional(draft.articleNumber),
      doi: optional(draft.doi),
    });
    setEditing(false);
  };

  return (
    <li>
      <div className="bibliography-sources__item">
        <div className="bibliography-sources__meta">
          <span>{entry.source.title}</span>
          {missing.length > 0 && (
            <span
              className="bibliography-sources__warning"
              title="Some journal details are missing. Edit this reference to complete it."
            >
              Incomplete metadata — review {missing.join(', ')}
            </span>
          )}
        </div>
        <div className="bibliography-sources__actions">
          <button
            type="button"
            className="bibliography-sources__edit"
            onClick={() => (editing ? setEditing(false) : startEditing())}
            aria-label={`Edit citation for ${entry.source.title}`}
          >
            {editing ? 'Close' : 'Edit'}
          </button>
          <button
            type="button"
            className="bibliography-sources__remove"
            onClick={() => onRemove(entry.id)}
            aria-label={`Remove citation for ${entry.source.title}`}
          >
            ×
          </button>
        </div>
      </div>

      {editing && (
        <div className="bibliography-sources__form">
          <label>
            Volume
            <input
              value={draft.volume}
              onChange={(event) => setDraft({ ...draft, volume: event.target.value })}
            />
          </label>
          <label>
            Issue
            <input
              value={draft.issue}
              onChange={(event) => setDraft({ ...draft, issue: event.target.value })}
            />
          </label>
          <label>
            Pages
            <input
              value={draft.pages}
              placeholder="491–497"
              onChange={(event) => setDraft({ ...draft, pages: event.target.value })}
            />
          </label>
          <label>
            Article number
            <input
              value={draft.articleNumber}
              onChange={(event) => setDraft({ ...draft, articleNumber: event.target.value })}
            />
          </label>
          <label>
            DOI
            <input
              value={draft.doi}
              onChange={(event) => setDraft({ ...draft, doi: event.target.value })}
            />
          </label>
          <div className="bibliography-sources__form-actions">
            <button type="button" className="ghost-button" onClick={save}>
              Save reference
            </button>
            <button type="button" className="ghost-button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export function BibliographyPanel() {
  const { bibliography, style, clearCitations, removeCitation, updateCitation } = useDocument();
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const bibliographyHtml = useMemo(
    () => formatBibliography(bibliography, style),
    [bibliography, style],
  );

  const bibliographyText = useMemo(() => {
    if (typeof document === 'undefined') {
      return '';
    }

    const container = document.createElement('div');
    container.innerHTML = bibliographyHtml;

    const entries = Array.from(container.querySelectorAll('.csl-entry'))
      .map((entry) => entry.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter(Boolean);

    return entries.join('\n\n');
  }, [bibliographyHtml]);

  const handleCopy = async () => {
    if (!bibliographyText) {
      return;
    }

    try {
      await navigator.clipboard.writeText(bibliographyText);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }

    window.setTimeout(() => setCopyStatus('idle'), 2000);
  };

  const handleClearCitations = () => {
    if (bibliography.length === 0) {
      return;
    }

    if (!window.confirm('Remove all citations from the document? This cannot be undone.')) {
      return;
    }

    clearCitations();
  };

  return (
    <section className="bibliography-panel">
      <div className="bibliography-panel__heading">
        <div>
          <h2>Bibliography</h2>
          <p>Updates instantly as citations are inserted.</p>
        </div>
        <div className="bibliography-panel__actions">
          <button
            type="button"
            className="ghost-button"
            disabled={bibliography.length === 0}
            onClick={handleCopy}
          >
            {copyStatus === 'copied' ? 'Copied' : copyStatus === 'failed' ? 'Copy failed' : 'Copy'}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={bibliography.length === 0}
            onClick={handleClearCitations}
          >
            Clear citations
          </button>
        </div>
      </div>

      <div
        className="bibliography-render"
        dangerouslySetInnerHTML={{ __html: bibliographyHtml }}
      />

      {bibliography.length > 0 && (
        <div className="bibliography-sources">
          <h3>Cited sources</h3>
          <ul>
            {bibliography.map((entry) => (
              <CitedSourceItem
                key={entry.id}
                entry={entry}
                onRemove={removeCitation}
                onUpdate={updateCitation}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
