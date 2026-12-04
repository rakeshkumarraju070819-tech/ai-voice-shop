import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';

const isDev = env.NODE_ENV !== 'production';
const log = (msg: string, meta?: Record<string, unknown>) => {
  if (isDev) console.log(`[auth] ${msg}`, meta ? JSON.stringify(meta) : '');
};

const sign = (id: string) => jwt.sign({}, env.JWT_SECRET, { subject: id, expiresIn: env.JWT_EXPIRES_IN as any });

/** Strip sensitive fields before sending to client. */
const publicUser = (u: any) => ({ id: String(u._id), name: u.name, email: u.email });

export async function register(req: Request, res: Response) {
  const { name, email, password } = req.body;
  const normalizedEmail = email.toLowerCase().trim();

  log('register attempt');

  const exists = await User.exists({ email: normalizedEmail });
  if (exists) {
    log('register rejected — duplicate email');
    throw new AppError(409, 'This email is already registered. Please log in instead.', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash });

  log('register success', { userId: String(user._id) });
  res.status(201).json({ token: sign(String(user._id)), user: publicUser(user) });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body;
  const normalizedEmail = email.toLowerCase().trim();

  log('login attempt');

  const user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    log('login rejected — invalid credentials');
    // Same message as wrong-password to prevent user enumeration
    throw new AppError(401, 'Wrong email or password', 'BAD_CREDENTIALS');
  }

  const passwordMatch = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatch) {
    log('login rejected — invalid credentials');
    throw new AppError(401, 'Wrong email or password', 'BAD_CREDENTIALS');
  }

  log('login success', { userId: String(user._id) });
  res.json({ token: sign(String(user._id)), user: publicUser(user) });
}

export async function me(req: Request, res: Response) {
  const user = await User.findById(req.userId);
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
  res.json({ user: publicUser(user) });
}
