import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  getDocument,
  listDocuments,
  parseUploadedDocument,
  saveDocumentState,
  updateDocument,
} from '../api/documents';
import { useAuth } from '../context/AuthContext';
import { CitationToken } from '../editor/CitationToken';
import {
  FontStyle,
  StyledBold,
  StyledHeading,
  StyledItalic,
  StyledParagraph,
  Underline,
} from '../editor/formattingExtensions';
import { useDocument } from '../context/DocumentContext';
import { exportDocument } from '../lib/exportDocument';
import { formatBibliography, formatInlineCitation } from '../lib/citationFormatting';
import { SearchPopover } from './SearchPopover';
import type { AcademicSource, CitationStyle, ExportFormat } from '../types';

type PopoverState = {
  visible: boolean;
  top: number;
  left: number;
};

type SavedDocument = {
  _id: string;
  title?: string;
  bodyHtml?: string;
  citationStyle?: string;
  citations?: AcademicSource[];
};

const EMPTY_DRAFT_HTML =
  '<p>Start writing, paste a draft, or upload a text document. Select any sentence or paragraph to find supporting research and insert citations.</p>';

const AUTO_SAVE_INTERVAL_MS = 30_000;

/**
 * Straight apostrophes inside words ("student's") must not look like quotation
 * marks, otherwise every possessive triggers a "direct quote" prompt.
 */
function hasQuoteMarkers(text: string): boolean {
  if (/[“”‘’«»‹›„‚‟]/.test(text)) {
    return true;
  }

  if (/"/.test(text)) {
    return true;
  }

  return /(^|[^A-Za-z])'|'([^A-Za-z]|$)/.test(text);
}

export function EditorShell() {
  const { getIdToken, user } = useAuth();
  const {
    style,
    setStyle,
    bibliography,
    citationsById,
    upsertCitation,
    replaceCitations,
    clearCitations,
    clearVersion,
    activeDocumentId,
    clearActiveDocument,
  } = useDocument();

  const [selectedText, setSelectedText] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('docx');
  const [documentName, setDocumentName] = useState('research-draft');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [locatorPrompt, setLocatorPrompt] = useState<{ source: AcademicSource } | null>(null);
  const [locatorDraft, setLocatorDraft] = useState('');
  const [popoverState, setPopoverState] = useState<PopoverState>({
    visible: false,
    top: 0,
    left: 0,
  });

  const autoSaveTimerRef = useRef<number | null>(null);
  const isSavingRef = useRef(false);
  const hasUnsavedChangesRef = useRef(false);
  const locatorPendingRef = useRef(false);
  const selectionRangeRef = useRef<{ from: number; to: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Guards the one-time document load: re-running it would discard the draft.
  const autoLoadRef = useRef<string | null>(null);
  const stateRef = useRef({
    documentId,
    documentName,
    style,
    citations: bibliography.map((entry) => entry.source),
  });

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        paragraph: false,
        bold: false,
        italic: false,
      }),
      StyledParagraph,
      StyledHeading,
      StyledBold,
      StyledItalic,
      FontStyle,
      Underline,
      CitationToken,
    ],
    content: EMPTY_DRAFT_HTML,
    editorProps: {
      attributes: {
        class: 'editor-surface',
      },
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      const { from, to, empty } = currentEditor.state.selection;

      if (empty) {
        setSelectedText('');
        setPopoverState((current) => ({ ...current, visible: false }));

        // Keep the last range while the inline locator bar is open, otherwise
        // typing the page number would lose the insertion point.
        if (!locatorPendingRef.current) {
          selectionRangeRef.current = null;
        }
        return;
      }

      selectionRangeRef.current = { from, to };
      setSelectedText(currentEditor.state.doc.textBetween(from, to, ' ').trim());

      const domSelection = window.getSelection();
      const range = domSelection?.rangeCount ? domSelection.getRangeAt(0) : null;
      const rect = range?.getBoundingClientRect();

      if (rect) {
        setPopoverState({
          visible: true,
          top: rect.bottom + 12,
          left: Math.max(12, Math.min(rect.left, window.innerWidth - 420)),
        });
      }
    },
  });

  const citationNumbers = useMemo(
    () => new Map(bibliography.map((entry, index) => [entry.id, index + 1])),
    [bibliography],
  );

  useEffect(() => {
    stateRef.current = {
      documentId,
      documentName,
      style,
      citations: bibliography.map((entry) => entry.source),
    };
  }, [bibliography, documentId, documentName, style]);

  useEffect(() => {
    hasUnsavedChangesRef.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);

  // Refresh inline citation labels whenever the style or bibliography changes.
  useEffect(() => {
    if (!editor) {
      return;
    }

    const transaction = editor.state.tr;

    editor.state.doc.descendants((node, position) => {
      if (node.type.name !== 'citationToken') {
        return;
      }

      const citationId = node.attrs.citationId as string | undefined;
      if (!citationId) {
        return;
      }

      const entry = citationsById[citationId];
      if (!entry) {
        return;
      }

      const locator = node.attrs.locator as string | undefined;
      const nextLabel = formatInlineCitation(
        entry.source,
        style,
        citationNumbers.get(citationId),
        locator,
      );

      if (node.attrs.label !== nextLabel) {
        transaction.setNodeMarkup(position, undefined, {
          ...node.attrs,
          label: nextLabel,
        });
      }
    });

    if (transaction.docChanged) {
      editor.view.dispatch(transaction);
    }
  }, [bibliography, citationNumbers, citationsById, editor, style]);

  // Remove citation tokens when the bibliography is cleared from the panel.
  useEffect(() => {
    if (!editor) {
      return;
    }

    const positions: number[] = [];
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'citationToken') {
        positions.push(position);
      }
    });

    if (positions.length === 0) {
      return;
    }

    const transaction = editor.state.tr;
    for (let index = positions.length - 1; index >= 0; index -= 1) {
      transaction.delete(positions[index], positions[index] + 1);
    }
    editor.view.dispatch(transaction);
  }, [clearVersion, editor]);

  useEffect(() => {
    if (!editor) {
      return;
    }

    const handleUpdate = () => setHasUnsavedChanges(true);
    editor.on('update', handleUpdate);

    return () => {
      editor.off('update', handleUpdate);
    };
  }, [editor]);

  const applyDocument = useCallback(
    (document: SavedDocument) => {
      if (!editor) {
        return;
      }

      setDocumentId(document._id);
      setDocumentName(document.title?.trim() || 'research-draft');
      editor.commands.setContent(document.bodyHtml ?? EMPTY_DRAFT_HTML);

      if (document.citationStyle) {
        setStyle(document.citationStyle as CitationStyle);
      }

      replaceCitations(Array.isArray(document.citations) ? document.citations : []);

      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      hasUnsavedChangesRef.current = false;
      setStatusMessage(`Loaded “${document.title?.trim() || 'Untitled document'}”.`);
    },
    [editor, replaceCitations, setStyle],
  );

  useEffect(() => {
    if (!editor || !user) {
      return;
    }

    const targetId = activeDocumentId ?? 'recent';

    if (autoLoadRef.current === targetId) {
      return;
    }

    let cancelled = false;

    async function loadDocument() {
      try {
        const loaded = activeDocumentId
          ? (
              (await getDocument(activeDocumentId, { getIdToken })) as {
                document?: SavedDocument;
              }
            ).document
          : ((await listDocuments({ getIdToken })) as { documents?: SavedDocument[] })
              .documents?.[0];

        if (!cancelled) {
          // Mark the target as loaded only once the request settles. React
          // StrictMode cancels this run before it finishes, so the guard stays
          // clear for the replacement run instead of blocking it.
          autoLoadRef.current = targetId;
          if (loaded) {
            applyDocument(loaded);
          }
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load document:', error);
        }
      }
    }

    loadDocument();

    return () => {
      cancelled = true;
    };
  }, [activeDocumentId, applyDocument, editor, getIdToken, user]);

  const performSave = useCallback(async () => {
    if (!editor || isSavingRef.current) {
      return;
    }

    isSavingRef.current = true;
    setIsSaving(true);

    try {
      const {
        documentId: currentDocumentId,
        documentName: currentTitle,
        style: currentStyle,
        citations,
      } = stateRef.current;

      const payload = {
        title: currentTitle,
        bodyHtml: editor.getHTML(),
        citationStyle: currentStyle,
        citations,
      };

      if (currentDocumentId) {
        await updateDocument(currentDocumentId, payload, { getIdToken });
      } else {
        const result = (await saveDocumentState(payload, { getIdToken })) as {
          document?: { _id?: string };
        };
        const newId = result?.document?._id;

        if (newId) {
          setDocumentId(newId);
          stateRef.current.documentId = newId;
        }
      }

      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      hasUnsavedChangesRef.current = false;
      setStatusMessage('Document saved.');
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Save failed.');
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [editor, getIdToken]);

  useEffect(() => {
    if (!editor || !user) {
      return;
    }

    autoSaveTimerRef.current = window.setInterval(() => {
      if (hasUnsavedChangesRef.current && !isSavingRef.current) {
        void performSave();
      }
    }, AUTO_SAVE_INTERVAL_MS);

    return () => {
      if (autoSaveTimerRef.current) {
        window.clearInterval(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [editor, performSave, user]);

  const commitCitation = useCallback(
    (source: AcademicSource, locator?: string) => {
      if (!editor || !selectionRangeRef.current) {
        return;
      }

      const targetPosition = selectionRangeRef.current.to;
      const citationId = upsertCitation(source);
      const citationNumber = getNumberForNewCitation(bibliography.length);

      const citationLabel = formatInlineCitation(source, style, citationNumber, locator);

      editor
        .chain()
        .focus()
        .insertContentAt(
          { from: targetPosition, to: targetPosition },
          [
            { type: 'text', text: ' ' },
            {
              type: 'citationToken',
              attrs: {
                citationId,
                locator: locator ?? null,
                label: citationLabel,
              },
            },
          ],
        )
        .setTextSelection(targetPosition + 2)
        .run();

      locatorPendingRef.current = false;
      selectionRangeRef.current = null;
      setLocatorPrompt(null);
      setLocatorDraft('');
      setSelectedText('');
      setPopoverState((current) => ({ ...current, visible: false }));
    },
    [bibliography.length, editor, style, upsertCitation],
  );

  const insertCitation = (source: AcademicSource) => {
    if (!editor || !selectionRangeRef.current) {
      return;
    }

    const { from, to } = selectionRangeRef.current;
    const beforeSelection = editor.state.doc.textBetween(Math.max(0, from - 1), from, ' ');
    const afterSelection = editor.state.doc.textBetween(
      to,
      Math.min(editor.state.doc.content.size, to + 1),
      ' ',
    );
    const isQuotedSelection =
      /[“"«„‚‹]/.test(beforeSelection) && /[”"»‟›]/.test(afterSelection);
    const looksLikeDirectQuote =
      hasQuoteMarkers(selectedText) ||
      isQuotedSelection ||
      editor.state.selection.$from.parent.type.name === 'blockquote';

    if (looksLikeDirectQuote) {
      locatorPendingRef.current = true;
      setLocatorPrompt({ source });
      setLocatorDraft('');
      return;
    }

    commitCitation(source);
  };

  const confirmLocator = () => {
    const trimmedLocator = locatorDraft.trim();

    if (!trimmedLocator) {
      setStatusMessage('Direct quotes need a page or paragraph reference.');
      return;
    }

    const locator = /^\d+$/.test(trimmedLocator) ? `p. ${trimmedLocator}` : trimmedLocator;
    const pendingSource = locatorPrompt?.source;

    if (pendingSource) {
      commitCitation(pendingSource, locator);
    }
  };

  const cancelLocator = () => {
    locatorPendingRef.current = false;
    selectionRangeRef.current = null;
    setLocatorPrompt(null);
    setLocatorDraft('');
    setSelectedText('');
    setStatusMessage('Citation cancelled.');
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file || !editor) {
      return;
    }

    if (!user) {
      setStatusMessage('Sign in to upload and save drafts.');
      event.target.value = '';
      return;
    }

    setIsUploading(true);
    setStatusMessage(`Importing ${file.name}...`);

    try {
      const parsedDocument = await parseUploadedDocument(file, { getIdToken });
      editor.commands.setContent(parsedDocument.html);
      setDocumentName(parsedDocument.fileName);
      setDocumentId(null);
      setHasUnsavedChanges(true);
      setStatusMessage(
        `Imported ${parsedDocument.fileName} (${parsedDocument.fileType.toUpperCase()}).`,
      );
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to import this document right now.',
      );
    } finally {
      setIsUploading(false);
      event.target.value = '';
    }
  };

  const handleExport = async () => {
    if (!editor) {
      return;
    }

    setIsExporting(true);
    setStatusMessage(`Exporting ${documentName} as ${exportFormat.toUpperCase()}...`);

    try {
      await exportDocument({
        format: exportFormat,
        title: documentName,
        bodyHtml: editor.getHTML(),
        bibliographyHtml: formatBibliography(bibliography, style),
      });
      setStatusMessage(`Exported ${documentName} as ${exportFormat.toUpperCase()}.`);
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to export this document right now.',
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleNewDraft = () => {
    if (!editor) {
      return;
    }

    if (!window.confirm('Start a new draft? This clears the current draft and its citations.')) {
      return;
    }

    editor.commands.setContent(EMPTY_DRAFT_HTML);
    autoLoadRef.current = 'recent';
    setDocumentId(null);
    setDocumentName('research-draft');
    setLastSaved(null);
    setHasUnsavedChanges(false);
    hasUnsavedChangesRef.current = false;
    clearCitations();
    clearActiveDocument();
    setStatusMessage('New draft started.');
  };

  return (
    <section className="editor-shell">
      <div className="editor-toolbar">
        <div className="editor-toolbar__title">
          <input
            className="document-title-input"
            type="text"
            value={documentName}
            aria-label="Document title"
            onChange={(event) => {
              setDocumentName(event.target.value);
              setHasUnsavedChanges(true);
            }}
          />
          <p>Select a sentence to search and cite.</p>
        </div>

        <div className="editor-toolbar__actions">
          <button
            type="button"
            className="ghost-button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {isUploading ? 'Importing...' : 'Upload Draft'}
          </button>
          <input
            ref={fileInputRef}
            className="hidden-input"
            type="file"
            accept=".txt,.text,.md,.markdown,.html,.htm,.pdf,.doc,.docx,.odt,.rtf,.csv,.tsv,.json,.xml,.yaml,.yml"
            onChange={handleFileChange}
          />
          <label className="export-picker">
            <span>Export as</span>
            <select
              value={exportFormat}
              onChange={(event) => setExportFormat(event.target.value as ExportFormat)}
            >
              <option value="doc">Word (.doc)</option>
              <option value="docx">Word (.docx)</option>
              <option value="rtf">Rich Text (.rtf)</option>
              <option value="pdf">PDF</option>
              <option value="html">HTML</option>
              <option value="md">Markdown</option>
              <option value="txt">Plain text</option>
            </select>
          </label>
          <button
            type="button"
            className="ghost-button ghost-button--accent"
            disabled={isExporting}
            onClick={handleExport}
          >
            {isExporting ? 'Exporting...' : 'Export'}
          </button>
          <button type="button" className="ghost-button" onClick={handleNewDraft}>
            New draft
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={isSaving || !hasUnsavedChanges}
            onClick={() => void performSave()}
          >
            {isSaving ? 'Saving...' : hasUnsavedChanges ? 'Save Now' : 'Saved'}
          </button>
          {lastSaved && (
            <span className="save-status">
              {hasUnsavedChanges ? '● Unsaved changes' : `✓ Saved ${lastSaved.toLocaleTimeString()}`}
            </span>
          )}
        </div>
      </div>

      {locatorPrompt && (
        <div className="quote-locator-bar">
          <span>Direct quote detected — add a page or paragraph reference.</span>
          <input
            type="text"
            value={locatorDraft}
            placeholder="e.g. 42 or p. 42"
            aria-label="Quote locator"
            autoFocus
            onChange={(event) => setLocatorDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                confirmLocator();
              }

              if (event.key === 'Escape') {
                event.preventDefault();
                cancelLocator();
              }
            }}
          />
          <button type="button" className="ghost-button ghost-button--accent" onClick={confirmLocator}>
            Insert citation
          </button>
          <button type="button" className="ghost-button" onClick={cancelLocator}>
            Cancel
          </button>
        </div>
      )}

      <p className="upload-status">
        {statusMessage ??
          'Supports TXT, Markdown, HTML, PDF, DOC, DOCX, ODT, RTF, CSV, TSV, JSON, XML, YAML, and YML uploads. Export to DOC, DOCX, RTF, PDF, HTML, Markdown, or plain text with the bibliography on a new page/section.'}
      </p>

      <EditorContent editor={editor} />

      <SearchPopover
        query={selectedText}
        visible={popoverState.visible && selectedText.length > 0 && !locatorPrompt}
        top={popoverState.top}
        left={popoverState.left}
        onInsert={insertCitation}
      />
    </section>
  );
}

/** Citation numbers start at 1, so a new entry is always one past the current length. */
function getNumberForNewCitation(currentLength: number) {
  return currentLength + 1;
}
