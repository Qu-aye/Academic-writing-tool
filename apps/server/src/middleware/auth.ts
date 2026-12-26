import type { NextFunction, Request, Response } from 'express';
import { getFirebaseAuth } from '../config/firebaseAdmin.js';
import { ensureUser } from '../services/users.js';

export type AuthenticatedUser = {
  uid: string;
  email?: string;
  name?: string;
};

export type AuthenticatedRequest = Request & {
  auth: AuthenticatedUser;
};

export async function requireAuth(request: Request, response: Response, next: NextFunction) {
  const authorization = request.headers.authorization;
  const [scheme, token] = authorization?.split(' ') ?? [];

  if (scheme !== 'Bearer' || !token) {
    response.status(401).json({ error: 'Missing Firebase bearer token.' });
    return;
  }

  try {
    const decodedToken = await getFirebaseAuth().verifyIdToken(token);

    if (decodedToken.email_verified === false) {
      response.status(401).json({ error: 'Please verify your email address first.' });
      return;
    }

    const auth: AuthenticatedUser = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      name: decodedToken.name,
    };
    (request as AuthenticatedRequest).auth = auth;

    // Sync the Firebase user to MongoDB (creates the user doc on first login).
    await ensureUser(auth).catch(() => {
      // Non-critical: do not block the request if user sync fails.
    });

    next();
  } catch (error) {
    console.error(
      'Firebase token verification failed',
      error instanceof Error ? error.message : 'unknown error',
    );
    response.status(401).json({ error: 'Invalid or expired Firebase token.' });
  }
}

export function getAuth(request: Request) {
  return (request as AuthenticatedRequest).auth;
}
