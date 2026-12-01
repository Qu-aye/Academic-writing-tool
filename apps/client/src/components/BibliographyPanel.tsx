import { useMemo, useState } from 'react';
import { useDocument } from '../context/DocumentContext';
import { formatBibliography } from '../lib/citationFormatting';

export function BibliographyPanel() {
  const { bibliography, style, clearCitations, removeCitation } = useDocument();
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
              <li key={entry.id}>
                <span>{entry.source.title}</span>
                <button
                  type="button"
                  className="bibliography-sources__remove"
                  onClick={() => removeCitation(entry.id)}
                  aria-label={`Remove citation for ${entry.source.title}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
