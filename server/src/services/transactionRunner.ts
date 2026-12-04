import mongoose, { ClientSession } from 'mongoose';
import { AppError } from '../utils/AppError';

export function isTransactionUnsupported(error: unknown): boolean {
  const value = error as { codeName?: unknown; message?: unknown };
  return value?.codeName === 'IllegalOperation' ||
    (typeof value?.message === 'string' && /replica set|Transaction numbers/i.test(value.message));
}

export async function runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (error) {
    if (isTransactionUnsupported(error)) {
      throw new AppError(
        503,
        'This MongoDB deployment does not support safe ledger transactions. Use a replica set or MongoDB Atlas; nothing was saved.',
        'TRANSACTIONS_REQUIRED',
      );
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
