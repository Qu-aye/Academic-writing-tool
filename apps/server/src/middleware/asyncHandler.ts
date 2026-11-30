import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Wraps an async Express route handler so rejected promises reach the error middleware. */
export function asyncHandler(
  handler: (request: Request, response: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}
