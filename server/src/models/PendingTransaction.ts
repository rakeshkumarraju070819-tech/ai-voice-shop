import { Schema, model } from 'mongoose';
import { itemSchema } from './items';

/**
 * A transaction that has been previewed but NOT yet confirmed. Kept separate from
 * Transaction so unconfirmed data can never touch balances, history or stock.
 */
const schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    customerName: { type: String, required: true },
    isNewCustomer: { type: Boolean, default: false },
    transactionType: { type: String, enum: ['credit', 'payment'], default: 'credit', required: true },
    items: {
      type: [itemSchema],
      default: [],
      validate: {
        validator: function (this: any, value: unknown[]) {
          return this.transactionType === 'payment' || value.length > 0;
        },
        message: 'Pending credit transactions must contain at least one item.',
      },
    },
    totalAmount: { type: Number, required: true, min: 1 },
    previousDebt: { type: Number, default: 0, min: 0 },
    remainingDebt: { type: Number, default: 0, min: 0 },
    excessCredit: { type: Number, default: 0, min: 0 },
    stockWarnings: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'cancelled', 'superseded'],
      default: 'pending',
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
// Clean up old pending records one day after they expire.
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

export const PendingTransaction = model('PendingTransaction', schema);
