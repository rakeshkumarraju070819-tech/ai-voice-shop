import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { isValidObjectId } from 'mongoose';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new AppError(401, 'Please log in', 'UNAUTHENTICATED'));
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
    if (!payload.sub || !isValidObjectId(payload.sub)) throw new Error('bad subject');
    req.userId = String(payload.sub);
    next();
  } catch {
    next(new AppError(401, 'Your session has expired. Please log in again.', 'UNAUTHENTICATED'));
  }
}

/** Authenticated user id (set by requireAuth). */
export const uid = (req: Request): string => req.userId as string;
