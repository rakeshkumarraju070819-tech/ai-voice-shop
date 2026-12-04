import mongoose from 'mongoose';
import { Request, Response } from 'express';
import { uid } from '../middleware/auth';
import { Customer } from '../models/Customer';
import { Product } from '../models/Product';
import { Transaction } from '../models/Transaction';
import { listTransactions } from '../services/transactionService';

export async function summary(req: Request, res: Response) {
  const owner = uid(req);
  const ownerOid = new mongoose.Types.ObjectId(owner);
  // tzOffset = JS Date.getTimezoneOffset() of the phone (IST = -330) so "today" matches Amma's day.
  const off = Number(req.query.tzOffset ?? 0) || 0;
  const localNow = new Date(Date.now() - off * 60000);
  const localMidnight = Math.floor(localNow.getTime() / 86400000) * 86400000;
  const startOfToday = new Date(localMidnight + off * 60000);
  const startOfMonth = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), 1) + off * 60000);

  const [totalCustomers, debt, totalProducts, stockValue, today, month, recent] = await Promise.all([
    Customer.countDocuments({ ownerId: owner }),
    Customer.aggregate([{ $match: { ownerId: ownerOid } }, { $group: { _id: null, total: { $sum: '$totalOutstandingDebt' } } }]),
    Product.countDocuments({ ownerId: owner }),
    Product.aggregate([
      { $match: { ownerId: ownerOid, availableStock: { $ne: null } } },
      { $group: { _id: null, total: { $sum: { $round: [{ $multiply: ['$availableStock', '$sellingPrice'] }, 0] } } } },
    ]),
    Transaction.aggregate([
      { $match: { ownerId: ownerOid, status: 'completed', createdAt: { $gte: startOfToday } } },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          creditCount: { $sum: { $cond: [{ $ne: ['$transactionType', 'payment'] }, 1, 0] } },
          creditAmount: { $sum: { $cond: [{ $ne: ['$transactionType', 'payment'] }, '$totalAmount', 0] } },
        },
      },
    ]),
    Transaction.countDocuments({ ownerId: ownerOid, status: 'completed', transactionType: { $ne: 'payment' }, createdAt: { $gte: startOfMonth } }),
    listTransactions(owner, { limit: 5 }),
  ]);

  res.json({
    totalCustomers,
    totalOutstandingDebt: debt[0]?.total ?? 0,
    totalProducts,
    totalStockValue: stockValue[0]?.total ?? 0,
    todaysTransactionCount: today[0]?.count ?? 0,
    todaysCreditCount: today[0]?.creditCount ?? 0,
    todaysCreditAmount: today[0]?.creditAmount ?? 0,
    monthlyTransactionCount: month,
    recentTransactions: recent.transactions,
  });
}
