import mongoose, { ClientSession } from 'mongoose';
import { Customer } from '../models/Customer';
import { PendingTransaction } from '../models/PendingTransaction';
import { Transaction } from '../models/Transaction';
import { AppError } from '../utils/AppError';
import { cleanName, isSimilarName, normalizeName } from '../utils/names';
import { audit } from './auditService';
import { runInTransaction } from './transactionRunner';
import { serializeTransaction } from './transactionSerialization';

export interface PaymentBreakdown {
  previousDebt: number;
  previousCredit: number;
  paymentAmount: number;
  appliedToDebt: number;
  remainingDebt: number;
  excessCredit: number;
  totalExcessCredit: number;
}

export function computePaymentBreakdown(
  previousDebtPaise: number,
  paymentPaise: number,
  previousCreditPaise = 0,
): PaymentBreakdown {
  if (!Number.isSafeInteger(paymentPaise) || paymentPaise <= 0) {
    throw new AppError(400, 'Payment amount must be a positive whole number of paise.', 'INVALID_PAYMENT_AMOUNT');
  }
  const prevDebt = Math.max(0, Math.round(previousDebtPaise));
  const prevCredit = Math.max(0, Math.round(previousCreditPaise));
  const appliedToDebt = Math.min(prevDebt, paymentPaise);
  const remainingDebt = prevDebt - appliedToDebt;
  const excessCredit = paymentPaise - appliedToDebt;
  return {
    previousDebt: prevDebt,
    previousCredit: prevCredit,
    paymentAmount: paymentPaise,
    appliedToDebt,
    remainingDebt,
    excessCredit,
    totalExcessCredit: prevCredit + excessCredit,
  };
}

export const serializeCustomer = (c: any) => ({
  id: String(c._id),
  name: c.name,
  totalOutstandingDebt: c.totalOutstandingDebt ?? 0,
  creditBalance: c.creditBalance ?? 0,
  createdAt: c.createdAt,
});

export async function findMatches(ownerId: string, name: string) {
  const norm = normalizeName(name);
  const all = (await Customer.find({ ownerId }).lean()) as any[];
  const exact = all.find((c) => c.normalizedName === norm) ?? null;
  const similar = all.filter((c) => c.normalizedName !== norm && isSimilarName(norm, c.normalizedName));
  return { exact, similar };
}

export async function createCustomer(
  ownerId: string,
  rawName: string,
  opts: { force?: boolean; source?: string } = {},
) {
  const name = cleanName(rawName);
  if (!name) throw new AppError(400, 'Customer name is required');
  const { exact, similar } = await findMatches(ownerId, name);
  if (exact) return { status: 'exists' as const, customer: exact };
  if (similar.length && !opts.force) return { status: 'needs_clarification' as const, candidates: similar };
  try {
    const c = await Customer.create({ ownerId, name, normalizedName: normalizeName(name) });
    await audit(ownerId, 'customer.create', 'Customer', String(c._id), { name }, undefined, opts.source);
    return { status: 'created' as const, customer: c.toObject() };
  } catch (e: any) {
    if (e?.code === 11000) {
      const again = await findMatches(ownerId, name);
      if (again.exact) return { status: 'exists' as const, customer: again.exact };
    }
    throw e;
  }
}

export async function updateCustomer(ownerId: string, id: string, rawName: string) {
  const name = cleanName(rawName);
  if (!name) throw new AppError(400, 'Customer name is required');

  try {
    const customer = await Customer.findOneAndUpdate(
      { _id: id, ownerId },
      { $set: { name, normalizedName: normalizeName(name) } },
      { new: true, runValidators: true },
    ).lean();
    if (!customer) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
    await audit(ownerId, 'customer.update', 'Customer', String(customer._id), { name });
    return serializeCustomer(customer);
  } catch (error: any) {
    if (error?.code === 11000) {
      throw new AppError(409, 'A customer with this name already exists in your account.', 'DUPLICATE');
    }
    throw error;
  }
}

export async function deleteCustomerSafely(ownerId: string, id: string) {
  return runInTransaction(async (session) => {
    const customer = await Customer.findOne({ _id: id, ownerId }).session(session);
    if (!customer) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

    const hasHistory = await Transaction.exists({ ownerId, customerId: id }).session(session);
    if (hasHistory) {
      throw new AppError(409, 'Customers with transaction history cannot be deleted.', 'CUSTOMER_HAS_HISTORY');
    }

    const hasPending = await PendingTransaction.exists({ ownerId, customerId: id, status: 'pending' }).session(session);
    if (hasPending) {
      throw new AppError(409, "Cancel or finish this customer's pending transaction before deleting the customer.", 'CUSTOMER_HAS_PENDING');
    }

    await Customer.deleteOne({ _id: id, ownerId }, { session });
    await audit(ownerId, 'customer.delete', 'Customer', id, { name: customer.name }, session);
    return { deleted: true };
  });
}

/**
 * Shared atomic payment processor used by BOTH manual customer payment and confirmed
 * voice payment workflows so balance calculation and transaction storage are identical.
 */
export async function applyCustomerPaymentInSession(
  session: ClientSession,
  ownerId: string,
  customerId: string,
  amount: number,
  idempotencyKey: string,
  source = 'app',
) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError(400, 'Payment amount must be a positive whole number of paise.', 'INVALID_PAYMENT_AMOUNT');
  }

  const existing = await Transaction.findOne({ ownerId, idempotencyKey }).session(session).lean() as any;
  if (existing) {
    if (existing.transactionType !== 'payment' || String(existing.customerId) !== String(customerId) || existing.totalAmount !== amount) {
      throw new AppError(409, 'This payment request key was already used for a different transaction.', 'IDEMPOTENCY_CONFLICT');
    }
    const cust = await Customer.findOne({ _id: customerId, ownerId }).session(session).lean() as any;
    if (!cust) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
    return {
      duplicate: true,
      transaction: existing,
      customer: cust,
      breakdown: computePaymentBreakdown(cust.totalOutstandingDebt + Math.min(amount, 0), amount, cust.creditBalance ?? 0),
    };
  }

  const customer = await Customer.findOne({ _id: customerId, ownerId }).session(session);
  if (!customer) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

  const prevDebt = customer.totalOutstandingDebt ?? 0;
  const prevCredit = customer.creditBalance ?? 0;
  const breakdown = computePaymentBreakdown(prevDebt, amount, prevCredit);

  const updated = await Customer.findOneAndUpdate(
    {
      _id: customerId,
      ownerId,
      totalOutstandingDebt: prevDebt,
      ...(prevCredit === 0
        ? { $or: [{ creditBalance: 0 }, { creditBalance: { $exists: false } }] }
        : { creditBalance: prevCredit }),
    },
    {
      $set: {
        totalOutstandingDebt: breakdown.remainingDebt,
        creditBalance: breakdown.totalExcessCredit,
      },
    },
    { session, new: true },
  ).lean() as any;

  if (!updated) {
    throw new AppError(409, 'The customer balance changed. Refresh and retry the payment.', 'BALANCE_CHANGED');
  }

  const [payment] = await Transaction.create([{
    ownerId,
    customerId,
    customerName: customer.name,
    items: [],
    totalAmount: amount,
    transactionType: 'payment',
    status: 'completed',
    idempotencyKey,
  }], { session });

  await audit(
    ownerId,
    'customer.payment',
    'Transaction',
    String(payment._id),
    {
      customerId,
      amount,
      previousDebt: breakdown.previousDebt,
      remainingDebt: breakdown.remainingDebt,
      excessCredit: breakdown.excessCredit,
    },
    session,
    source,
  );

  return {
    duplicate: false,
    transaction: payment.toObject(),
    customer: updated,
    breakdown,
  };
}

export async function recordCustomerPayment(ownerId: string, customerId: string, amount: number, idempotencyKey: string) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError(400, 'Payment amount must be a positive whole number of paise.', 'INVALID_PAYMENT_AMOUNT');
  }
  if (idempotencyKey.length < 12 || idempotencyKey.length > 128) {
    throw new AppError(400, 'A valid payment request key is required.', 'INVALID_IDEMPOTENCY_KEY');
  }

  try {
    const res = await runInTransaction((session) =>
      applyCustomerPaymentInSession(session, ownerId, customerId, amount, idempotencyKey, 'app'),
    );
    return {
      ...serializeTransaction(res.transaction),
      customer: serializeCustomer(res.customer),
      breakdown: res.breakdown,
    };
  } catch (e: any) {
    if (e?.code === 11000) {
      const winner = await Transaction.findOne({ ownerId, idempotencyKey }).lean() as any;
      if (winner) {
        const cust = await Customer.findOne({ _id: customerId, ownerId }).lean() as any;
        return {
          ...serializeTransaction(winner),
          ...(cust ? { customer: serializeCustomer(cust) } : {}),
        };
      }
    }
    throw e;
  }
}

/** All customers with total credit purchases and transaction counts. */
export async function listCustomers(ownerId: string, q?: string) {
  const filter: any = { ownerId };
  if (q) {
    const norm = normalizeName(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.normalizedName = { $regex: norm };
  }
  const customers = (await Customer.find(filter).sort({ name: 1 }).lean()) as any[];
  const stats = await Transaction.aggregate([
    { $match: { ownerId: new mongoose.Types.ObjectId(ownerId), status: 'completed' } },
    {
      $group: {
        _id: '$customerId',
        totalCredit: { $sum: { $cond: [{ $ne: ['$transactionType', 'payment'] }, '$totalAmount', 0] } },
        totalPayments: { $sum: { $cond: [{ $eq: ['$transactionType', 'payment'] }, '$totalAmount', 0] } },
        count: { $sum: { $cond: [{ $ne: ['$transactionType', 'payment'] }, 1, 0] } },
        lastAt: { $max: '$createdAt' },
      },
    },
  ]);
  const byId = new Map(stats.map((s) => [String(s._id), s]));
  return customers.map((c) => {
    const s = byId.get(String(c._id));
    return {
      ...serializeCustomer(c),
      totalCreditPurchases: s?.totalCredit ?? 0,
      totalPayments: s?.totalPayments ?? 0,
      transactionCount: s?.count ?? 0,
      lastTransactionAt: s?.lastAt ?? null,
    };
  });
}

export async function getCustomerDetail(ownerId: string, id: string) {
  const c = (await Customer.findOne({ _id: id, ownerId }).lean()) as any;
  if (!c) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
  const txs = (await Transaction.find({ ownerId, customerId: id }).sort({ createdAt: -1 }).lean()) as any[];
  const totalCreditPurchases = txs.reduce((sum, tx) => sum + (tx.transactionType !== 'payment' ? tx.totalAmount : 0), 0);
  const totalPayments = txs.reduce((sum, tx) => sum + (tx.transactionType === 'payment' ? tx.totalAmount : 0), 0);
  const netBalance = (c.totalOutstandingDebt ?? 0) - (c.creditBalance ?? 0);
  return {
    ...serializeCustomer(c),
    totalCreditPurchases,
    totalPayments,
    transactionCount: txs.filter((tx) => tx.transactionType !== 'payment').length,
    /** True when the stored balance matches the underlying transaction records. */
    reconciled: totalCreditPurchases - totalPayments === netBalance,
    transactions: txs.map((t) => ({
      id: String(t._id),
      customerId: String(t.customerId),
      customerName: t.customerName,
      items: t.items.map((i: any) => ({ ...i, productId: i.productId ? String(i.productId) : null })),
      totalAmount: t.totalAmount,
      transactionType: t.transactionType,
      status: t.status,
      createdAt: t.createdAt,
    })),
  };
}
