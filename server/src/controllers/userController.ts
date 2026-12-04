import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import { uid } from '../middleware/auth';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';

/** Shape returned to the client — never includes passwordHash. */
const publicUser = (u: any) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  createdAt: u.createdAt,
  storeInfo: {
    storeName: u.storeInfo?.storeName ?? '',
    storeAddress: u.storeInfo?.storeAddress ?? '',
    storeDescription: u.storeInfo?.storeDescription ?? '',
  },
  preferences: {
    spokenLanguage: u.preferences?.spokenLanguage ?? 'both',
    assistantSpeed: u.preferences?.assistantSpeed ?? 'normal',
    voiceEnabled: u.preferences?.voiceEnabled ?? true,
  },
});

/* GET /api/users/me */
export async function getProfile(req: Request, res: Response) {
  const user = await User.findById(uid(req));
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
  res.json({ user: publicUser(user) });
}

/* PUT /api/users/me  — update name */
export async function updateProfile(req: Request, res: Response) {
  const { name } = req.body;
  const user = await User.findByIdAndUpdate(
    uid(req),
    { $set: { name: name.trim() } },
    { new: true, runValidators: true },
  );
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
  res.json({ user: publicUser(user) });
}

/* PUT /api/users/me/store  — update store details */
export async function updateStore(req: Request, res: Response) {
  const { storeName, storeAddress, storeDescription } = req.body;
  const user = await User.findByIdAndUpdate(
    uid(req),
    {
      $set: {
        'storeInfo.storeName': (storeName ?? '').trim(),
        'storeInfo.storeAddress': (storeAddress ?? '').trim(),
        'storeInfo.storeDescription': (storeDescription ?? '').trim(),
      },
    },
    { new: true, runValidators: true },
  );
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
  res.json({ user: publicUser(user) });
}

/* PUT /api/users/me/preferences  — update voice/language settings */
export async function updatePreferences(req: Request, res: Response) {
  const { spokenLanguage, assistantSpeed, voiceEnabled } = req.body;
  const user = await User.findByIdAndUpdate(
    uid(req),
    {
      $set: {
        ...(spokenLanguage !== undefined && { 'preferences.spokenLanguage': spokenLanguage }),
        ...(assistantSpeed !== undefined && { 'preferences.assistantSpeed': assistantSpeed }),
        ...(voiceEnabled !== undefined && { 'preferences.voiceEnabled': voiceEnabled }),
      },
    },
    { new: true, runValidators: true },
  );
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
  res.json({ user: publicUser(user) });
}

/* PUT /api/users/me/password */
export async function changePassword(req: Request, res: Response) {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(uid(req));
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

  const ok = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!ok) throw new AppError(401, 'Current password is incorrect', 'BAD_CREDENTIALS');

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  await user.save();
  res.json({ ok: true });
}

/* DELETE /api/users/me */
export async function deleteAccount(req: Request, res: Response) {
  const { password } = req.body;
  const user = await User.findById(uid(req));
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) throw new AppError(401, 'Password is incorrect', 'BAD_CREDENTIALS');

  // Delete only this user's own data — never touches other owners' data
  const { Customer } = await import('../models/Customer');
  const { Product } = await import('../models/Product');
  const { Transaction } = await import('../models/Transaction');
  const { PendingTransaction } = await import('../models/PendingTransaction');
  const { AuditLog } = await import('../models/AuditLog');

  const ownerId = uid(req);
  await Promise.all([
    Customer.deleteMany({ ownerId }),
    Product.deleteMany({ ownerId }),
    Transaction.deleteMany({ ownerId }),
    PendingTransaction.deleteMany({ ownerId }),
    AuditLog.deleteMany({ ownerId }),
    User.findByIdAndDelete(ownerId),
  ]);

  res.json({ ok: true });
}
