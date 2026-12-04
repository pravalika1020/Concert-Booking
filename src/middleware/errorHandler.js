export class AppError extends Error {
  constructor(status, message, code = 'ERROR', details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large.', code: 'PAYLOAD_TOO_LARGE' });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
  }
  // Prisma known unique violation (e.g. concurrent seat allocation partial unique index)
  if (err?.code === 'P2002') {
    return res.status(409).json({
      error: 'Conflict: resource was modified concurrently. Please try again.',
      code: 'CONFLICT',
    });
  }
  // Raw PostgreSQL unique violation (23505) or check violation (23514)
  if (err?.meta?.code === '23505' || err?.code === '23505') {
    return res.status(409).json({
      error: 'Conflict: one or more selected seats or keys are already in use.',
      code: 'CONFLICT',
    });
  }
  if (err?.meta?.code === '23514' || err?.code === '23514') {
    return res.status(400).json({
      error: 'Database constraint violation.',
      code: 'CONSTRAINT_VIOLATION',
    });
  }
  if (err?.meta?.code === '22P02' || err?.code === '22P02') {
    return res.status(400).json({
      error: 'Invalid identifier format.',
      code: 'INVALID_ID',
    });
  }

  console.error('Unhandled request error:', err);
  return res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
}
