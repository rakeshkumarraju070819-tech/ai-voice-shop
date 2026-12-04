import { Customer } from '../models/Customer';
import { PendingTransaction } from '../models/PendingTransaction';
import { Product } from '../models/Product';
import { Transaction } from '../models/Transaction';
import { AppError } from '../utils/AppError';
import { hasValidQtyPrecision, itemTotalPaise, sumPaise } from '../utils/money';
import { cleanName, normalizeName } from '../utils/names';
import { audit } from './auditService';
import { applyCustomerPaymentInSession, computePaymentBreakdown, findMatches } from './customerService';
import { runInTransaction } from './transactionRunner';
import { serializePending, serializeTransaction } from './transactionSerialization';

export interface RawItem {
  productName: string;
  quantity: number;
  unit?: string;
  /** Integer paise */
  unitPrice: number;
}

const PENDING_TTL_MS = 30 * 60 * 1000;

/* ---------- building & validating items ---------- */
async function buildItems(ownerId: string, raw: RawItem[]) {
  if (!raw.length) throw new AppError(400, 'At least one item is required');
  const products = (await Product.find({ ownerId }).lean()) as any[];
  const byNorm = new Map(products.map((p) => [p.normalizedName, p]));
  const items: any[] = [];
  const warnings: string[] = [];

  for (const r of raw) {
    const name = cleanName(r.productName ?? '');
    if (!name) throw new AppError(400, 'Product name is missing');
    if (!Number.isFinite(r.quantity) || r.quantity <= 0 || r.quantity > 100000 || !hasValidQtyPrecision(r.quantity)) {
      throw new AppError(400, `Quantity for ${name} is not valid`);
    }
    if (!Number.isInteger(r.unitPrice) || r.unitPrice <= 0) {
      throw new AppError(400, `Price for ${name} is missing or not valid`);
    }
    const p = byNorm.get(normalizeName(name));
    items.push({
      productId: p?._id ?? null,
      productName: p?.name ?? name,
      quantity: r.quantity,
      unit: r.unit?.trim() || p?.unit || 'piece',
      unitPrice: r.unitPrice,
      itemTotal: itemTotalPaise(r.quantity, r.unitPrice),
    });
    if (p && p.availableStock != null && p.availableStock < r.quantity) {
      warnings.push(`Only ${p.availableStock} ${p.unit} of ${p.name} in stock`);
    }
  }
  return { items, totalAmount: sumPaise(items.map((i) => i.itemTotal)), warnings };
}

/* ---------- preview credit ---------- */
export async function previewTransaction(
  ownerId: string,
  input: { customerId?: string; customerName?: string; items: RawItem[]; forceNewCustomer?: boolean },
) {
  let customerName = cleanName(input.customerName ?? '');
  let customerId: any = null;

  if (input.customerId) {
    const c = (await Customer.findOne({ _id: input.customerId, ownerId }).lean()) as any;
    if (!c) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
    customerId = c._id;
    customerName = c.name;
  } else {
    if (!customerName) throw new AppError(400, 'Customer name is required');
    const { exact, similar } = await findMatches(ownerId, customerName);
    if (exact) {
      customerId = exact._id;
      customerName = exact.name;
    } else if (similar.length && !input.forceNewCustomer) {
      return {
        status: 'needs_clarification' as const,
        reason: 'similar_customers',
        candidates: similar.map((c: any) => ({ id: String(c._id), name: c.name, totalOutstandingDebt: c.totalOutstandingDebt })),
      };
    }
  }

  const { items, totalAmount, warnings } = await buildItems(ownerId, input.items);

  // A new preview replaces any older unconfirmed one (e.g. after a correction).
  await PendingTransaction.updateMany({ ownerId, status: 'pending' }, { $set: { status: 'superseded' } });
  const pending = await PendingTransaction.create({
    ownerId,
    customerId,
    customerName,
    isNewCustomer: !customerId,
    transactionType: 'credit',
    items,
    totalAmount,
    stockWarnings: warnings,
    expiresAt: new Date(Date.now() + PENDING_TTL_MS),
  });
  return { status: 'ready' as const, pending: serializePending(pending.toObject()) };
}

/* ---------- preview payment ---------- */
export async function previewPaymentTransaction(
  ownerId: string,
  input: { customerId?: string; customerName?: string; amount?: number; clearFullDebt?: boolean },
) {
  let customer: any = null;

  if (input.customerId) {
    customer = (await Customer.findOne({ _id: input.customerId, ownerId }).lean()) as any;
    if (!customer) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  } else {
    const customerName = cleanName(input.customerName ?? '');
    if (!customerName) throw new AppError(400, 'Customer name is required');
    const { exact, similar } = await findMatches(ownerId, customerName);
    if (exact) {
      customer = exact;
    } else if (similar.length) {
      return {
        status: 'needs_clarification' as const,
        reason: 'similar_customers',
        candidates: similar.map((c: any) => ({
          id: String(c._id),
          name: c.name,
          totalOutstandingDebt: c.totalOutstandingDebt ?? 0,
          creditBalance: c.creditBalance ?? 0,
        })),
      };
    } else {
      return {
        status: 'customer_not_found' as const,
        customerName,
      };
    }
  }

  const currentDebt = customer.totalOutstandingDebt ?? 0;
  const currentCredit = customer.creditBalance ?? 0;

  let paymentPaise: number;
  if (input.clearFullDebt && input.amount === undefined) {
    if (currentDebt <= 0) {
      throw new AppError(400, `${customer.name} currently has no outstanding debt.`, 'NO_OUTSTANDING_DEBT');
    }
    paymentPaise = currentDebt;
  } else {
    if (typeof input.amount !== 'number' || !Number.isSafeInteger(input.amount) || input.amount <= 0) {
      throw new AppError(400, 'Payment amount must be a positive amount in paise.', 'INVALID_PAYMENT_AMOUNT');
    }
    paymentPaise = input.amount;
  }

  const breakdown = computePaymentBreakdown(currentDebt, paymentPaise, currentCredit);

  // Supersede any older unconfirmed pending bill/payment.
  await PendingTransaction.updateMany({ ownerId, status: 'pending' }, { $set: { status: 'superseded' } });
  const pending = await PendingTransaction.create({
    ownerId,
    customerId: customer._id,
    customerName: customer.name,
    isNewCustomer: false,
    transactionType: 'payment',
    items: [],
    totalAmount: paymentPaise,
    previousDebt: breakdown.previousDebt,
    remainingDebt: breakdown.remainingDebt,
    excessCredit: breakdown.excessCredit,
    stockWarnings: [],
    expiresAt: new Date(Date.now() + PENDING_TTL_MS),
  });

  return {
    status: 'ready' as const,
    pending: serializePending(pending.toObject()),
    breakdown,
  };
}

export async function getPending(ownerId: string, id: string) {
  const p = await PendingTransaction.findOne({ _id: id, ownerId }).lean();
  if (!p) throw new AppError(404, 'Pending transaction not found', 'PENDING_NOT_FOUND');
  return serializePending(p);
}

/* ---------- confirm ---------- */
async function confirmResult(ownerId: string, tx: any, duplicate: boolean, stockNotes: string[] = []) {
  const c = (await Customer.findOne({ _id: tx.customerId, ownerId }).lean()) as any;
  if (!c) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  return {
    duplicate,
    transaction: serializeTransaction(tx),
    customer: {
      id: String(c._id),
      name: c.name,
      totalOutstandingDebt: c.totalOutstandingDebt ?? 0,
      creditBalance: c.creditBalance ?? 0,
    },
    stockNotes,
  };
}

export async function confirmPending(ownerId: string, pendingId: string, idempotencyKey?: string, source = 'app') {
  const key = idempotencyKey || pendingId;

  const existing = (await Transaction.findOne({ ownerId, idempotencyKey: key }).lean()) as any;
  if (existing) return confirmResult(ownerId, existing, true);

  const pending = await PendingTransaction.findOne({ _id: pendingId, ownerId });
  if (!pending) throw new AppError(404, 'This transaction was not found. Please start again.', 'PENDING_NOT_FOUND');
  if (pending.status === 'cancelled') throw new AppError(409, 'This transaction was cancelled.', 'PENDING_CANCELLED');
  if (pending.status === 'superseded') throw new AppError(409, 'A newer version of this transaction exists.', 'PENDING_SUPERSEDED');
  if (pending.status === 'confirmed') {
    const again = (await Transaction.findOne({ ownerId, idempotencyKey: pendingId }).lean()) as any;
    if (again) return confirmResult(ownerId, again, true);
  }
  if (pending.expiresAt.getTime() < Date.now()) throw new AppError(410, 'This transaction expired. Please start again.', 'PENDING_EXPIRED');

  if (pending.transactionType === 'payment') {
    const attemptPayment = () =>
      runInTransaction(async (session) => {
        if (!pending.customerId) {
          throw new AppError(404, 'Customer not found', 'NOT_FOUND');
        }
        const paymentRes = await applyCustomerPaymentInSession(
          session,
          ownerId,
          String(pending.customerId),
          pending.totalAmount,
          key,
          source,
        );
        pending.status = 'confirmed';
        await pending.save({ session });
        return paymentRes;
      });

    try {
      const paymentRes = await attemptPayment();
      return confirmResult(ownerId, paymentRes.transaction, paymentRes.duplicate);
    } catch (e: any) {
      if (e?.code === 11000) {
        const winner = (await Transaction.findOne({ ownerId, idempotencyKey: key }).lean()) as any;
        if (winner) return confirmResult(ownerId, winner, true);
      }
      throw e;
    }
  }

  const attemptCredit = () =>
    runInTransaction(async (session) => {
      const p = pending.toObject();
      const norm = normalizeName(p.customerName);

      let customer: any = p.customerId
        ? await Customer.findOne({ _id: p.customerId, ownerId }).session(session)
        : await Customer.findOne({ ownerId, normalizedName: norm }).session(session);
      if (p.customerId && !customer) throw new AppError(404, 'Customer no longer exists', 'NOT_FOUND');
      if (!customer) {
        const [created] = await Customer.create([{ ownerId, name: p.customerName, normalizedName: norm }], { session });
        customer = created;
        await audit(ownerId, 'customer.create', 'Customer', String(created._id), { name: p.customerName }, session, source);
      }

      // Re-validate every number from scratch before committing.
      const items = p.items.map((i: any) => ({ ...i, itemTotal: itemTotalPaise(i.quantity, i.unitPrice) }));
      const total = sumPaise(items.map((i: any) => i.itemTotal));
      if (total !== p.totalAmount || total <= 0) throw new AppError(500, 'Totals do not match. Nothing was saved.', 'TOTAL_MISMATCH');

      const [tx] = await Transaction.create(
        [{
          ownerId,
          customerId: customer._id,
          customerName: customer.name,
          items,
          totalAmount: total,
          transactionType: 'credit',
          status: 'completed',
          idempotencyKey: key,
        }],
        { session },
      );

      // Apply any existing excess customer credit before adding to outstanding debt.
      const availableCredit = Math.max(0, customer.creditBalance ?? 0);
      const creditApplied = Math.min(availableCredit, total);
      const debtAdded = total - creditApplied;
      await Customer.updateOne(
        { _id: customer._id, ownerId },
        { $inc: { totalOutstandingDebt: debtAdded, creditBalance: -creditApplied } },
        { session },
      );

      // Stock: only when the product is tracked AND enough stock is verified.
      const stockNotes: string[] = [];
      for (const i of items) {
        if (!i.productId) continue;
        const prod: any = await Product.findOne({ _id: i.productId, ownerId }).session(session);
        if (!prod || prod.availableStock == null) continue;
        if (prod.availableStock >= i.quantity) {
          await Product.updateOne({ _id: prod._id, ownerId, availableStock: { $gte: i.quantity } }, { $inc: { availableStock: -i.quantity } }, { session });
        } else {
          stockNotes.push(`Stock for ${prod.name} was not changed (only ${prod.availableStock} ${prod.unit} on record).`);
        }
      }

      pending.status = 'confirmed';
      await pending.save({ session });
      await audit(ownerId, 'transaction.confirm', 'Transaction', String(tx._id), { total, customer: customer.name, pendingId }, session, source);
      return { tx: tx.toObject(), stockNotes };
    });

  try {
    const { tx, stockNotes } = await attemptCredit();
    return confirmResult(ownerId, tx, false, stockNotes);
  } catch (e: any) {
    if (e?.code === 11000) {
      // Concurrent duplicate submission: return the transaction that won.
      const winner = (await Transaction.findOne({ ownerId, idempotencyKey: key }).lean()) as any;
      if (winner) return confirmResult(ownerId, winner, true);
      const { tx, stockNotes } = await attemptCredit(); // rare customer-name race: retry once
      return confirmResult(ownerId, tx, false, stockNotes);
    }
    throw e;
  }
}

/* ---------- cancel ---------- */
export async function cancelPending(ownerId: string, pendingId: string, source = 'app') {
  const p = await PendingTransaction.findOne({ _id: pendingId, ownerId });
  if (!p) throw new AppError(404, 'Pending transaction not found', 'PENDING_NOT_FOUND');
  if (p.status === 'confirmed') throw new AppError(409, 'This transaction was already saved.', 'ALREADY_CONFIRMED');
  if (p.status === 'pending') {
    p.status = 'cancelled';
    await p.save();
    await audit(ownerId, 'transaction.cancel', 'PendingTransaction', pendingId, { customer: p.customerName }, undefined, source);
  }
  return { cancelled: true };
}

/* ---------- listing ---------- */
export async function listTransactions(ownerId: string, opts: { customerId?: string; page?: number; limit?: number }) {
  const limit = Math.min(opts.limit ?? 30, 100);
  const page = Math.max(opts.page ?? 1, 1);
  const filter: any = { ownerId, status: 'completed' };
  if (opts.customerId) filter.customerId = opts.customerId;
  const [rows, total] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Transaction.countDocuments(filter),
  ]);
  return { transactions: rows.map(serializeTransaction), page, limit, total, hasMore: page * limit < total };
}
