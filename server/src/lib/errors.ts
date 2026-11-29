import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';

/** An error whose message is safe to show to the client. */
export class ApiError extends Error {
  constructor(public status: ContentfulStatusCode, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, details?: unknown) => new ApiError(400, code, message, details);
export const unauthorized = (message = 'Sign in required') => new ApiError(401, 'unauthorized', message);
export const forbidden = (message = 'Not allowed') => new ApiError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new ApiError(404, 'not_found', message);

export function errorResponse(error: unknown, c: Context) {
  if (error instanceof ApiError) {
    return c.json({ error: { code: error.code, message: error.message, details: error.details } }, error.status);
  }
  if (error instanceof ZodError) {
    return c.json({ error: { code: 'invalid_input', message: 'Some fields are invalid', details: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } }, 400);
  }
  console.error('[noor-server] unhandled error', error);
  return c.json({ error: { code: 'internal', message: 'Something went wrong' } }, 500);
}
