import { Schema, model } from 'mongoose';
import { itemSchema } from './items';

/** Only confirmed credit and debt-payment ledger entries are stored here. */
const schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    customerName: { type: String, required: true },
    items: {
      type: [itemSchema],
      default: [],
      validate: {
        validator: function (this: any, value: unknown[]) {
          return this.transactionType === 'payment' || value.length > 0;
        },
        message: 'Credit transactions must contain at least one item.',
      },
    },
    totalAmount: { type: Number, required: true, min: 1 }, // paise
    transactionType: { type: String, enum: ['credit', 'payment'], default: 'credit', required: true },
    status: { type: String, enum: ['completed'], default: 'completed', required: true },
    idempotencyKey: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ ownerId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ ownerId: 1, createdAt: -1 });

export const Transaction = model('Transaction', schema);
