import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import type { AcademicSource, ExportFormat } from '../types';

type PopoverState = {
  visible: boolean;
  top: number;
  left: number;
};

type LoadedDocumentRecord = {
  _id: string;
  title: string;
  bodyHtml: string;
  citationStyle?: string;
  citations?: unknown[];
};

type PendingQuoteInsert = {
  source: AcademicSource;
  targetPosition: number;
};

const DEFAULT_EDITOR_HTML =
  '<p>Start writing, paste a draft, or upload a text document. Select any sentence or paragraph to find supporting research and insert citations.</p>';

function looksLikeDirectQuote(selectedText: string, beforeText: string, afterText: string, parentNodeName: string) {
  if (parentNodeName === 'blockquote') {
    return true;
  }
  if (/[“”"«»]/.test(selectedText)) {
    return true;
  }
  if (/[“"«]/.test(beforeText) && /[”"»]/.test(afterText)) {
    return true;
  }
  const trimmed = selectedText.trim();
  if (/^['‘][\s\S]+['’]$/.test(trimmed)) {
    return true;
  }
  return false;
}

export function EditorShell() {
  const { getIdToken, user } = useAuth();
  const {
    style,
    activeDocumentId,
    setActiveDocumentId,
    activeWorkspaceId,
    bibliography,
    citationsById,
    upsertCitation,
    getCitationNumber,
    clearCitations,
    hydrateDocumentCitations,
    newDraftVersion,
    clearVersion,
    removedCitationEvent,
  } = useDocument();

  const [selectedText, setSelectedText] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('docx');
  const [documentName, setDocumentName] = useState('research-draft');
  const [documentId, setDocumentId] = useState<string | null>(activeDocumentId);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [confirmClearDraft, setConfirmClearDraft] = useState(false);
  const [pendingQuote, setPendingQuote] = useState<PendingQuoteInsert | null>(null);
  const [quoteLocatorInput, setQuoteLocatorInput] = useState('');

  const isSavingRef = useRef(false);
  const suppressDirtyRef = useRef(false);
  const loadedDocIdRef = useRef<string | null>(null);
  const lastHandledNewDraftRef = useRef<number>(newDraftVersion);
  const [popoverState, setPopoverState] = useState<PopoverState>({
    visible: false,
    top: 0,
    left: 0,
  });
  const selectionRangeRef = useRef<{ from: number; to: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const citationNumbers = useMemo(
    () => new Map(bibliography.map((entry, index) => [entry.id, index + 1])),
    [bibliography],
  );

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
    content: DEFAULT_EDITOR_HTML,
    editorProps: {
      attributes: {
        class: 'editor-surface',
      },
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      const { from, to, empty } = currentEditor.state.selection;

      if (empty) {
        selectionRangeRef.current = null;
        setSelectedText('');
        setPopoverState((current) => ({ ...current, visible: false }));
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

  // Refresh inline citation labels whenever style, bibliography order, or entries change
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

  // Remove all citation tokens when user clears the bibliography
  useEffect(() => {
    if (!editor || clearVersion === 0) {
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
    for (let i = positions.length - 1; i >= 0; i--) {
      transaction.delete(positions[i], positions[i] + 1);
    }
    editor.view.dispatch(transaction);
  }, [clearVersion, editor]);

  // Remove matching citation tokens when a single citation is removed in BibliographyPanel
  useEffect(() => {
    if (!editor || !removedCitationEvent) {
      return;
    }

    const positions: number[] = [];
    editor.state.doc.descendants((node, position) => {
      if (
        node.type.name === 'citationToken' &&
        node.attrs.citationId === removedCitationEvent.citationId
      ) {
        positions.push(position);
      }
    });

    if (positions.length === 0) {
      return;
    }

    const transaction = editor.state.tr;
    for (let i = positions.length - 1; i >= 0; i--) {
      transaction.delete(positions[i], positions[i] + 1);
    }
    editor.view.dispatch(transaction);
  }, [editor, removedCitationEvent]);

  // Track edits in TipTap as unsaved changes
  useEffect(() => {
    if (!editor) {
      return;
    }

    const handleUpdate = () => {
      if (!suppressDirtyRef.current) {
        setHasUnsavedChanges(true);
      }
    };

    editor.on('update', handleUpdate);
    return () => {
      editor.off('update', handleUpdate);
    };
  }, [editor]);

  // Load either the specifically chosen document or the user's most recent document
  useEffect(() => {
    if (!editor || !user) {
      return;
    }

    // If user explicitly requested a brand-new blank draft from the dashboard, reset without loading recent doc
    if (newDraftVersion !== lastHandledNewDraftRef.current) {
      lastHandledNewDraftRef.current = newDraftVersion;
      loadedDocIdRef.current = null;
      suppressDirtyRef.current = true;
      editor.commands.setContent(DEFAULT_EDITOR_HTML);
      setDocumentName('research-draft');
      setDocumentId(null);
      setLastSaved(null);
      setHasUnsavedChanges(false);
      suppressDirtyRef.current = false;
      return;
    }

    if (activeDocumentId && loadedDocIdRef.current === activeDocumentId) {
      return;
    }

    let cancelled = false;

    async function loadDocument() {
      try {
        let docToLoad: LoadedDocumentRecord | null = null;

        if (activeDocumentId) {
          const single = (await getDocument(activeDocumentId, { getIdToken })) as {
            document?: LoadedDocumentRecord;
          };
          docToLoad = single.document ?? null;
        } else {
          const result = (await listDocuments({
            getIdToken,
            workspaceId: activeWorkspaceId ?? undefined,
          })) as { documents?: LoadedDocumentRecord[] };
          if (result.documents && result.documents.length > 0) {
            docToLoad = result.documents[0];
          }
        }

        if (cancelled || !editor) {
          return;
        }

        if (docToLoad) {
          loadedDocIdRef.current = docToLoad._id;
          suppressDirtyRef.current = true;
          setDocumentId(docToLoad._id);
          setActiveDocumentId(docToLoad._id);
          setDocumentName(docToLoad.title || 'research-draft');
          editor.commands.setContent(docToLoad.bodyHtml || DEFAULT_EDITOR_HTML);
          hydrateDocumentCitations(docToLoad.citationStyle, docToLoad.citations ?? []);
          setLastSaved(new Date());
          setHasUnsavedChanges(false);
          suppressDirtyRef.current = false;
        }
      } catch (error) {
        suppressDirtyRef.current = false;
        if (!cancelled) {
          console.error('Failed to load document:', error);
        }
      }
    }

    void loadDocument();

    return () => {
      cancelled = true;
    };
  }, [activeDocumentId, activeWorkspaceId, editor, getIdToken, hydrateDocumentCitations, newDraftVersion, setActiveDocumentId, user]);

  const performSave = useCallback(async () => {
    if (!editor || !user || isSavingRef.current) {
      return;
    }

    isSavingRef.current = true;
    setIsSaving(true);

    try {
      const html = editor.getHTML();
      const title = documentName.trim() || 'research-draft';
      const payload = {
        title,
        bodyHtml: html,
        citationStyle: style,
        citations: bibliography.map((entry) => entry.source),
        ...(activeWorkspaceId && !documentId ? { workspaceId: activeWorkspaceId } : {}),
      };

      if (documentId) {
        await updateDocument(documentId, payload, { getIdToken });
      } else {
        const result = (await saveDocumentState(payload, { getIdToken })) as {
          document?: { _id?: string };
        };
        if (result.document?._id) {
          loadedDocIdRef.current = result.document._id;
          setDocumentId(result.document._id);
          setActiveDocumentId(result.document._id);
        }
      }

      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      setStatusMessage('Document saved.');
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Save failed.');
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [activeWorkspaceId, bibliography, documentId, documentName, editor, getIdToken, setActiveDocumentId, style, user]);

  // Auto-save every 30 seconds while there are unsaved changes
  useEffect(() => {
    if (!editor || !user || !hasUnsavedChanges) {
      return;
    }

    const timerId = window.setInterval(() => {
      if (!isSavingRef.current) {
        void performSave();
      }
    }, 30000);

    return () => {
      window.clearInterval(timerId);
    };
  }, [editor, hasUnsavedChanges, performSave, user]);

  const completeCitationInsertion = useCallback(
    (source: AcademicSource, targetPosition: number, rawLocator?: string) => {
      if (!editor) {
        return;
      }

      const trimmedLocator = rawLocator?.trim();
      const locator = trimmedLocator
        ? /^\d+(?:[-–]\d+)?$/.test(trimmedLocator)
          ? `p. ${trimmedLocator}`
          : trimmedLocator
        : undefined;

      const citationId = upsertCitation(source);
      const citationLabel = formatInlineCitation(
        source,
        style,
        getCitationNumber(citationId) ?? bibliography.length + 1,
        locator,
      );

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

      selectionRangeRef.current = null;
      setSelectedText('');
      setHasUnsavedChanges(true);
      setPopoverState((current) => ({ ...current, visible: false }));
    },
    [bibliography.length, editor, getCitationNumber, style, upsertCitation],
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
    const parentNodeName = editor.state.selection.$from.parent.type.name;

    if (looksLikeDirectQuote(selectedText, beforeSelection, afterSelection, parentNodeName)) {
      setPendingQuote({ source, targetPosition: to });
      setQuoteLocatorInput('');
      setPopoverState((current) => ({ ...current, visible: false }));
      return;
    }

    completeCitationInsertion(source, to);
  };

  const handleQuoteModalSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!pendingQuote) return;
    completeCitationInsertion(pendingQuote.source, pendingQuote.targetPosition, quoteLocatorInput);
    setPendingQuote(null);
    setQuoteLocatorInput('');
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
      setActiveDocumentId(null);
      clearCitations();
      setHasUnsavedChanges(true);
      setStatusMessage(`Imported ${parsedDocument.fileName} (${parsedDocument.fileType.toUpperCase()}).`);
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

  const handleStartNewDraft = () => {
    if (!editor) {
      return;
    }

    loadedDocIdRef.current = null;
    suppressDirtyRef.current = true;
    editor.commands.setContent(DEFAULT_EDITOR_HTML);
    setDocumentName('research-draft');
    setDocumentId(null);
    setActiveDocumentId(null);
    clearCitations();
    setLastSaved(null);
    setHasUnsavedChanges(false);
    setConfirmClearDraft(false);
    setStatusMessage('Started a new blank draft.');
    suppressDirtyRef.current = false;
  };

  return (
    <section className="editor-shell">
      <div className="editor-toolbar">
        <div className="editor-title-block">
          <label className="document-title-field">
            <span>Document title</span>
            <input
              type="text"
              value={documentName}
              maxLength={200}
              onChange={(event) => {
                setDocumentName(event.target.value);
                setHasUnsavedChanges(true);
              }}
              placeholder="research-draft"
            />
          </label>
          <p>Select a sentence or paragraph to search and cite.</p>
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
              <option value="docx">Word (.docx)</option>
              <option value="doc">Word (.doc)</option>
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
          {!confirmClearDraft ? (
            <button
              type="button"
              className="ghost-button"
              onClick={() => setConfirmClearDraft(true)}
            >
              New draft
            </button>
          ) : (
            <div className="inline-confirm">
              <button
                type="button"
                className="ghost-button ghost-button--danger"
                onClick={handleStartNewDraft}
              >
                Confirm new
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => setConfirmClearDraft(false)}
              >
                Cancel
              </button>
            </div>
          )}
          <button
            type="button"
            className="ghost-button"
            disabled={isSaving || !hasUnsavedChanges || !user}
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

      {pendingQuote && (
        <form className="quote-locator-bar" onSubmit={handleQuoteModalSubmit}>
          <div>
            <strong>Direct quote detected</strong>
            <p>
              Add a page or paragraph reference for <em>{pendingQuote.source.title}</em> (optional).
            </p>
          </div>
          <div className="quote-locator-bar__controls">
            <input
              type="text"
              value={quoteLocatorInput}
              onChange={(event) => setQuoteLocatorInput(event.target.value)}
              placeholder="e.g. 12 or pp. 12-14 or para. 3"
              autoFocus
            />
            <button type="submit" className="ghost-button ghost-button--accent">
              Insert citation
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setPendingQuote(null);
                setQuoteLocatorInput('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <p className="upload-status">
        {statusMessage ??
          'Supports TXT, Markdown, HTML, PDF, DOC, DOCX, ODT, RTF, CSV, TSV, JSON, XML, YAML, and YML uploads. Export to DOC, DOCX, RTF, PDF, HTML, Markdown, or plain text with the bibliography on a new page/section.'}
      </p>

      <EditorContent editor={editor} />

      <SearchPopover
        query={selectedText}
        visible={popoverState.visible && selectedText.length > 0}
        top={popoverState.top}
        left={popoverState.left}
        onInsert={insertCitation}
      />
    </section>
  );
}
