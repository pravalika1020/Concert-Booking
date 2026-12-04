import { AppError } from './errorHandler.js';

export function validateInput(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new AppError(
      400,
      firstIssue?.message || 'Validation failed.',
      'VALIDATION_ERROR',
      result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }))
    );
  }
  return result.data;
}

export function validateBody(schema) {
  return (req, _res, next) => {
    req.validatedBody = validateInput(schema, req.body || {});
    next();
  };
}
