import type { DocumentParseResponse } from '../types';
import { apiRequest } from './client';

type AuthOptions = {
  getIdToken?: () => Promise<string | null>;
};

export type SavedDocumentPayload = {
  title: string;
  bodyHtml: string;
  citationStyle: string;
  citations?: unknown[];
  workspaceId?: string;
};

export async function parseUploadedDocument(
  file: File,
  options: AuthOptions = {},
): Promise<DocumentParseResponse> {
  const formData = new FormData();
  formData.append('document', file);

  let response: Response;

  try {
    response = await apiRequest('/api/documents/parse', {
      method: 'POST',
      body: formData,
      getIdToken: options.getIdToken,
    });
  } catch {
    throw new Error('Upload service is unreachable. Restart the backend and try the file again.');
  }

  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errorBody?.error ?? `Upload failed with status ${response.status}`);
  }

  return response.json() as Promise<DocumentParseResponse>;
}

async function readErrorMessage(response: Response) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error;
}

export async function saveDocumentState(
  payload: SavedDocumentPayload,
  options: AuthOptions = {},
) {
  const response = await apiRequest('/api/documents', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(
      (await readErrorMessage(response)) ?? `Document save failed with status ${response.status}`,
    );
  }

  return response.json();
}

export async function listDocuments(options: AuthOptions & { workspaceId?: string } = {}) {
  const query = options.workspaceId ? `?workspaceId=${encodeURIComponent(options.workspaceId)}` : '';
  const response = await apiRequest(`/api/documents${query}`, {
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(`Document list failed with status ${response.status}`);
  }

  return response.json();
}

export async function getDocument(
  documentId: string,
  options: AuthOptions = {},
) {
  const response = await apiRequest(`/api/documents/${encodeURIComponent(documentId)}`, {
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(`Document fetch failed with status ${response.status}`);
  }

  return response.json();
}

export async function updateDocument(
  documentId: string,
  payload: Partial<SavedDocumentPayload>,
  options: AuthOptions = {},
) {
  const response = await apiRequest(`/api/documents/${encodeURIComponent(documentId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(
      (await readErrorMessage(response)) ?? `Document update failed with status ${response.status}`,
    );
  }

  return response.json();
}

export async function deleteDocument(
  documentId: string,
  options: AuthOptions = {},
) {
  const response = await apiRequest(`/api/documents/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
    getIdToken: options.getIdToken,
  });

  if (!response.ok) {
    throw new Error(`Document delete failed with status ${response.status}`);
  }
}
