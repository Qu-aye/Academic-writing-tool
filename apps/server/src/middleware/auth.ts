import type { NextFunction, Request, Response } from 'express';
import { firebaseAuth } from '../config/firebaseAdmin.js';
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
    const decodedToken = await firebaseAuth.verifyIdToken(token);
    const auth: AuthenticatedUser = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      name: decodedToken.name,
    };
    (request as AuthenticatedRequest).auth = auth;

    await ensureUser(auth).catch((error) => {
      console.error('Failed to sync authenticated user to MongoDB:', error);
    });

    next();
  } catch {
    response.status(401).json({ error: 'Invalid or expired Firebase token.' });
  }
}

export function getAuth(request: Request) {
  return (request as AuthenticatedRequest).auth;
}
