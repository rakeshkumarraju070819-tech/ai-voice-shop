import { Schema, model } from 'mongoose';

const schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    normalizedName: { type: String, required: true },
    unit: { type: String, required: true, trim: true, default: 'piece' },
    /** Integer paise per unit. */
    sellingPrice: { type: Number, required: true, min: 0, default: 0 },
    /** null = stock is not tracked for this product. */
    availableStock: { type: Number, default: null, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ ownerId: 1, normalizedName: 1 }, { unique: true });

export const Product = model('Product', schema);
