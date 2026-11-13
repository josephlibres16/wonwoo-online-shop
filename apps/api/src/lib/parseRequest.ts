import type { z } from 'zod';
import { HttpError } from '../middleware/errorHandler.js';

/** Validates a request body or query with a shared zod schema; a failure is the client's 400. */
export function parseRequest<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(
      400,
      'validation_error',
      'Invalid request',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}
