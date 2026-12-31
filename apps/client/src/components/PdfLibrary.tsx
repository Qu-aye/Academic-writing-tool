import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  deletePdfFile,
  listPdfFiles,
  renamePdfFile,
  uploadPdfFile,
  type PdfFile,
} from '../api/library';
import { useAuth } from '../context/AuthContext';
import { PdfViewer } from './PdfViewer';

const MAX_PDF_BYTES = 20 * 1024 * 1024;

function formatSize(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value?: string) {
  return value ? new Date(value).toLocaleDateString() : 'No date';
}

export function PdfLibrary() {
  const { user, getIdToken, signInWithGoogle } = useAuth();
  const [files, setFiles] = useState<PdfFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<PdfFile | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      setFiles(await listPdfFiles({ getIdToken }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load your PDF library.');
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    if (!user) {
      setFiles([]);
      setSelected(null);
      return;
    }

    void loadFiles();
  }, [loadFiles, user]);

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) {
      return;
    }

    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Only PDF files are supported.');
      return;
    }

    if (file.size > MAX_PDF_BYTES) {
      setError('The PDF file is too large. The limit is 20 MB.');
      return;
    }

    setUploading(true);
    setError(null);

    try {
      const uploaded = await uploadPdfFile(file, { getIdToken });
      setFiles((current) => [uploaded, ...current]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to upload this PDF.');
    } finally {
      setUploading(false);
    }
  };

  const handleRename = async (file: PdfFile) => {
    const nextTitle = window.prompt('New title', file.title)?.trim();

    if (!nextTitle || nextTitle === file.title) {
      return;
    }

    setBusyId(file._id);
    setError(null);

    try {
      const updated = await renamePdfFile(file._id, nextTitle, { getIdToken });
      setFiles((current) =>
        current.map((entry) => (entry._id === updated._id ? updated : entry)),
      );
      setSelected((current) => (current?._id === updated._id ? updated : current));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to rename this PDF.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (file: PdfFile) => {
    if (!window.confirm(`Delete “${file.title}”? This cannot be undone.`)) {
      return;
    }

    setBusyId(file._id);
    setError(null);

    try {
      await deletePdfFile(file._id, { getIdToken });
      setFiles((current) => current.filter((entry) => entry._id !== file._id));
      setSelected((current) => (current?._id === file._id ? null : current));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to delete this PDF.');
    } finally {
      setBusyId(null);
    }
  };

  if (!user) {
    return (
      <section className="dashboard-panel dashboard-panel--compact">
        <span className="eyebrow">Library</span>
        <h1>Sign in to use your PDF library</h1>
        <p>Your saved PDFs are private to your account.</p>
        <button className="primary-link primary-link--button" type="button" onClick={signInWithGoogle}>
          Sign in with Google
        </button>
      </section>
    );
  }

  return (
    <section className="dashboard-panel dashboard-panel--compact">
      <div className="pdf-library__heading">
        <div>
          <span className="eyebrow">Library</span>
          <h1>PDF Library</h1>
          <p>Upload your papers and open them beside your draft. Only you can see your files.</p>
        </div>
        <div>
          <input
            ref={fileInputRef}
            className="pdf-library__input"
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => void handleUpload(event)}
            disabled={uploading}
          />
          <button
            className="primary-link primary-link--button"
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? 'Uploading...' : 'Upload PDF'}
          </button>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}

      <div className={selected ? 'pdf-library__layout pdf-library__layout--open' : 'pdf-library__layout'}>
        <div className="pdf-library__list">
          {loading ? (
            <p>Loading your PDFs...</p>
          ) : files.length === 0 ? (
            <p>No PDFs yet. Upload a PDF to start your library.</p>
          ) : (
            <ul>
              {files.map((file) => (
                <li
                  key={file._id}
                  className={selected?._id === file._id ? 'pdf-library__item pdf-library__item--active' : 'pdf-library__item'}
                >
                  <button
                    className="pdf-library__open"
                    type="button"
                    onClick={() => setSelected(file)}
                  >
                    <strong>{file.title}</strong>
                    <small>
                      {file.pageCount ? `${file.pageCount} ${file.pageCount === 1 ? 'page' : 'pages'} • ` : ''}
                      {formatSize(file.sizeBytes)} • {formatDate(file.createdAt)}
                    </small>
                  </button>
                  <div className="pdf-library__actions">
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={busyId === file._id}
                      onClick={() => void handleRename(file)}
                    >
                      Rename
                    </button>
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={busyId === file._id}
                      onClick={() => void handleDelete(file)}
                    >
                      {busyId === file._id ? '...' : 'Delete'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {selected && <PdfViewer file={selected} onClose={() => setSelected(null)} />}
      </div>
    </section>
  );
}
