import { useEffect, useState } from 'react';
import { fetchPdfBlob, type PdfFile } from '../api/library';
import { useAuth } from '../context/AuthContext';

type PdfViewerProps = {
  file: PdfFile;
  onClose: () => void;
};

export function PdfViewer({ file, onClose }: PdfViewerProps) {
  const { getIdToken } = useAuth();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    setBlobUrl(null);
    setError(null);

    void fetchPdfBlob(file._id, { getIdToken })
      .then((blob) => {
        if (cancelled) {
          return;
        }

        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to open this PDF.');
        }
      });

    return () => {
      cancelled = true;

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [file._id, getIdToken]);

  return (
    <section className="pdf-viewer" aria-label={`PDF viewer: ${file.title}`}>
      <div className="pdf-viewer__header">
        <div>
          <strong>{file.title}</strong>
          <small>{file.fileName}</small>
        </div>
        <button className="ghost-button" type="button" onClick={onClose}>
          Close
        </button>
      </div>

      {!blobUrl && !error && <p className="pdf-viewer__status">Loading PDF...</p>}
      {error && <p className="form-error">{error}</p>}
      {blobUrl && <iframe className="pdf-viewer__frame" title={file.title} src={blobUrl} />}
    </section>
  );
}
