import type { ErrorRequestHandler, RequestHandler } from 'express';

/** An error with an HTTP status. `details` (optional) is sent to the client, e.g. which fields were invalid. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'not_found', 'Route not found'));
};

// Error shape (architecture §9): { error: { code, message, details? } }.
// A ZodError that reaches here is NOT a client mistake (requests are validated with `parseRequest`,
// which throws a 400 HttpError), so it is our own data failing a schema: a 500, never shown to the client.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details === undefined ? {} : { details: err.details }),
      },
    });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong' } });
};
