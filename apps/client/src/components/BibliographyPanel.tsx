import { useMemo, useState } from 'react';
import { useDocument } from '../context/DocumentContext';
import { formatBibliography } from '../lib/citationFormatting';

export function BibliographyPanel() {
  const { bibliography, style, clearCitations, removeCitation } = useDocument();
  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const bibliographyHtml = useMemo(
    () => formatBibliography(bibliography, style),
    [bibliography, style],
  );

  const handleCopyBibliography = async () => {
    if (bibliography.length === 0) return;

    const parser = new DOMParser();
    const doc = parser.parseFromString(bibliographyHtml, 'text/html');
    const plainEntries = Array.from(doc.querySelectorAll('.csl-entry'))
      .map((node) => node.textContent?.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n\n');

    if (!plainEntries) return;

    try {
      await navigator.clipboard.writeText(plainEntries);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleConfirmClear = () => {
    clearCitations();
    setConfirmClear(false);
  };

  return (
    <section className="bibliography-panel">
      <div className="bibliography-panel__heading">
        <div>
          <h2>Bibliography</h2>
          <p>Updates automatically in {style.toUpperCase()} format.</p>
        </div>
        <div className="bibliography-panel__actions">
          <button
            type="button"
            className="ghost-button"
            disabled={bibliography.length === 0}
            onClick={handleCopyBibliography}
          >
            {copied ? 'Copied!' : 'Copy list'}
          </button>
          {!confirmClear ? (
            <button
              type="button"
              className="ghost-button"
              disabled={bibliography.length === 0}
              onClick={() => setConfirmClear(true)}
            >
              Clear all
            </button>
          ) : (
            <div className="inline-confirm">
              <button
                type="button"
                className="ghost-button ghost-button--danger"
                onClick={handleConfirmClear}
              >
                Confirm clear
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      <div
        className="bibliography-render"
        dangerouslySetInnerHTML={{ __html: bibliographyHtml }}
      />

      {bibliography.length > 0 && (
        <div className="bibliography-sources">
          <h3>Manage cited sources ({bibliography.length})</h3>
          <ul className="bibliography-sources__list">
            {bibliography.map((entry, index) => {
              const firstAuthor =
                entry.source.authors[0]?.family ??
                entry.source.authors[0]?.literal ??
                entry.source.authors[0]?.given ??
                'Unknown';
              const link = entry.source.doi
                ? `https://doi.org/${entry.source.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')}`
                : entry.source.url;

              return (
                <li key={entry.id} className="bibliography-sources__item">
                  <div className="bibliography-sources__meta">
                    <strong>
                      {style === 'vancouver' ? `[${index + 1}] ` : ''}
                      {entry.source.title}
                    </strong>
                    <small>
                      {firstAuthor}
                      {entry.source.year ? ` (${entry.source.year})` : ''}
                      {link && (
                        <>
                          {' · '}
                          <a href={link} target="_blank" rel="noopener noreferrer">
                            Source link
                          </a>
                        </>
                      )}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="ghost-button ghost-button--small"
                    onClick={() => removeCitation(entry.id)}
                    aria-label={`Remove citation ${entry.source.title}`}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
