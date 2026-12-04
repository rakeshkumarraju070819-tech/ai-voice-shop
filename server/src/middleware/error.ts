import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/AppError';
import { safeErrorSummary } from '../utils/safeError';

export function notFound(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, 'Route not found', 'NOT_FOUND'));
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { message: err.message, code: err.code, details: err.details } });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { message: 'Invalid input', code: 'VALIDATION', details: err.flatten() } });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ error: { message: 'This record already exists', code: 'DUPLICATE' } });
  }
  if (err?.name === 'CastError') {
    return res.status(400).json({ error: { message: 'Invalid id', code: 'BAD_ID' } });
  }
  console.error('[http] request failed', safeErrorSummary(err));
  return res.status(500).json({ error: { message: 'Something went wrong on the server', code: 'INTERNAL' } });
}
