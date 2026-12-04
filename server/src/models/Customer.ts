import { Schema, model } from 'mongoose';

const schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    normalizedName: { type: String, required: true },
    /** Integer paise. Equals completed credits minus recorded debt payments (floored at 0; excess stored in creditBalance). */
    totalOutstandingDebt: { type: Number, default: 0, min: 0 },
    /** Integer paise of advance/excess credit when payments exceed outstanding debt. */
    creditBalance: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ ownerId: 1, normalizedName: 1 }, { unique: true });

export const Customer = model('Customer', schema);
