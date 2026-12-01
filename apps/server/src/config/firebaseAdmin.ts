import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import type { Auth } from 'firebase-admin/auth';
import { getAuth } from 'firebase-admin/auth';

function buildCredential() {
  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

  if (!rawServiceAccount) {
    return applicationDefault();
  }

  try {
    return cert(JSON.parse(rawServiceAccount));
  } catch {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the full service account key.',
    );
  }
}

let initialized = false;

export function initializeFirebaseAdmin() {
  if (initialized) {
    return;
  }

  try {
    if (!getApps().length) {
      initializeApp({ credential: buildCredential() });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    throw new Error(`Unable to initialise Firebase Admin: ${message}`);
  }

  initialized = true;
}

export function getFirebaseAuth(): Auth {
  initializeFirebaseAdmin();
  return getAuth();
}
