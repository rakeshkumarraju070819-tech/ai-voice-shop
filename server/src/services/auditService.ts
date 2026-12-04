import { ClientSession } from 'mongoose';
import { AuditLog } from '../models/AuditLog';
import { safeErrorSummary } from '../utils/safeError';

export async function audit(
  ownerId: string,
  action: string,
  entity: string,
  entityId?: string,
  meta?: unknown,
  session?: ClientSession,
  source = 'api',
) {
  try {
    await AuditLog.create([{ ownerId, action, entity, entityId, meta, source }], { session });
  } catch (e) {
    // Never let audit logging break the main operation unless we are inside a DB transaction.
    if (session) throw e;
    console.error('[audit] write failed', safeErrorSummary(e));
  }
}
