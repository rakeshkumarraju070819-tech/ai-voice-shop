/** npm run seed  ->  creates a demo login plus sample products, customers and credit history. */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDb } from './config/db';
import { Customer } from './models/Customer';
import { Product } from './models/Product';
import { Transaction } from './models/Transaction';
import { User } from './models/User';
import { env } from './config/env';
import { safeErrorSummary } from './utils/safeError';
import { itemTotalPaise, sumPaise, toPaise } from './utils/money';
import { cleanName, normalizeName } from './utils/names';

const EMAIL = 'amma@example.com';
const PASSWORD = 'amma12345';

async function main() {
  if (env.NODE_ENV === 'production') {
    throw new Error('The demo seed command is disabled in production.');
  }
  await connectDb();
  let user = await User.findOne({ email: EMAIL });
  if (!user) user = await User.create({ name: 'Amma', email: EMAIL, passwordHash: await bcrypt.hash(PASSWORD, 12) });
  const ownerId = user._id;

  const products = [
    ['Rice', 'kg', 50, 80], ['Oil', 'litre', 150, 25], ['Sugar', 'kg', 45, 40],
    ['Toor Dal', 'kg', 120, 30], ['Biscuits', 'packet', 10, 100], ['Salt', 'packet', 20, null],
  ] as const;
  for (const [name, unit, price, stock] of products) {
    await Product.updateOne(
      { ownerId, normalizedName: normalizeName(name) },
      { $setOnInsert: { ownerId, name, normalizedName: normalizeName(name), unit, sellingPrice: toPaise(price), availableStock: stock } },
      { upsert: true },
    );
  }

  const samples: Record<string, Array<[string, number, string, number]>> = {
    ramesh: [['Rice', 2, 'kg', 50], ['Oil', 1, 'litre', 150]],
    lakshmi: [['Sugar', 1, 'kg', 45]],
  };
  for (const [key, lines] of Object.entries(samples)) {
    const name = cleanName(key);
    let c = await Customer.findOne({ ownerId, normalizedName: key });
    if (c) continue;
    const items = lines.map(([productName, quantity, unit, price]) => ({
      productName, quantity, unit, unitPrice: toPaise(price), itemTotal: itemTotalPaise(quantity, toPaise(price)),
    }));
    const total = sumPaise(items.map((i) => i.itemTotal));
    c = await Customer.create({ ownerId, name, normalizedName: key, totalOutstandingDebt: total });
    await Transaction.create({
      ownerId, customerId: c._id, customerName: name, items, totalAmount: total,
      transactionType: 'credit', status: 'completed', idempotencyKey: `seed-${key}`,
    });
  }
  console.log(`Seeded. Login with  ${EMAIL} / ${PASSWORD}`);
  await mongoose.disconnect();
}
main().catch((e) => { console.error('[seed] failed', safeErrorSummary(e)); process.exit(1); });
