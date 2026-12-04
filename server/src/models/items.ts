import { Schema } from 'mongoose';

/** Shared sub-document for transaction / pending-transaction line items. */
export const itemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
    productName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0.001 },
    unit: { type: String, required: true },
    unitPrice: { type: Number, required: true, min: 1 }, // paise
    itemTotal: { type: Number, required: true, min: 0 }, // paise
  },
  { _id: false },
);
