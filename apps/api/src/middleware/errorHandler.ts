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

/** body-parser's own client errors (broken JSON, body over the limit) carry a `type`. */
function bodyError(err: unknown): HttpError | null {
  const type = typeof err === 'object' && err !== null && 'type' in err ? err.type : null;
  if (
    type === 'entity.parse.failed' ||
    type === 'charset.unsupported' ||
    type === 'encoding.unsupported'
  )
    return new HttpError(400, 'invalid_json', 'The request body is not valid JSON');
  if (type === 'entity.too.large')
    return new HttpError(413, 'body_too_large', 'The request body is too large');
  return null;
}

// Error shape (architecture §9): { error: { code, message, details? } }.
// A ZodError that reaches here is NOT a client mistake (requests are validated with `parseRequest`,
// which throws a 400 HttpError), so it is our own data failing a schema: a 500, never shown to the client.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const known = err instanceof HttpError ? err : bodyError(err);
  if (known) {
    res.status(known.status).json({
      error: {
        code: known.code,
        message: known.message,
        ...(known.details === undefined ? {} : { details: known.details }),
      },
    });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong' } });
};
