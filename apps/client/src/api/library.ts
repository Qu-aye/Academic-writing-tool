import { apiRequest } from './client';

type AuthOptions = {
  getIdToken?: () => Promise<string | null>;
};

export type PdfFile = {
  _id: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  pageCount?: number;
  createdAt?: string;
};

async function readError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

export async function listPdfFiles(options: AuthOptions = {}): Promise<PdfFile[]> {
  const response = await apiRequest('/api/library', { getIdToken: options.getIdToken });

  if (!response.ok) {
    throw new Error(await readError(response, 'Unable to load your PDF library.'));
  }

  const body = (await response.json()) as { files?: PdfFile[] };
  return body.files ?? [];
}

export async function uploadPdfFile(file: File, options: AuthOptions = {}): Promise<PdfFile> {
  const formData = new FormData();
  formData.append('file', file);

  let response: Response;

  try {
    response = await apiRequest('/api/library', {
      method: 'POST',
      body: formData,
      getIdToken: options.getIdToken,
    });
  } catch {
    throw new Error('Upload service is unreachable. Try again.');
  }

  if (!response.ok) {
    throw new Error(await readError(response, 'Unable to upload this PDF.'));
  }

  const body = (await response.json()) as { file: PdfFile };
  return body.file;
}

export async function renamePdfFile(
  fileId: string,
  title: string,
  options: AuthOptions = {},
): Promise<PdfFile> {
  const response = await apiRequest(`/api/library/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(await readError(response, 'Unable to rename this PDF.'));
  }

  const body = (await response.json()) as { file: PdfFile };
  return body.file;
}

export async function deletePdfFile(fileId: string, options: AuthOptions = {}): Promise<void> {
  const response = await apiRequest(`/api/library/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(await readError(response, 'Unable to delete this PDF.'));
  }
}

export async function fetchPdfBlob(fileId: string, options: AuthOptions = {}): Promise<Blob> {
  const response = await apiRequest(`/api/library/${encodeURIComponent(fileId)}/file`, {
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(await readError(response, 'Unable to open this PDF.'));
  }

  return response.blob();
}
