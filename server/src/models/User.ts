import { Schema, model } from 'mongoose';

const storeInfoSchema = new Schema(
  {
    storeName: { type: String, trim: true, maxlength: 120, default: '' },
    storeAddress: { type: String, trim: true, maxlength: 300, default: '' },
    storeDescription: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { _id: false },
);

const preferencesSchema = new Schema(
  {
    spokenLanguage: { type: String, enum: ['telugu', 'english', 'both'], default: 'both' },
    assistantSpeed: { type: String, enum: ['slow', 'normal'], default: 'normal' },
    voiceEnabled: { type: Boolean, default: true },
  },
  { _id: false },
);

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    storeInfo: { type: storeInfoSchema, default: () => ({}) },
    preferences: { type: preferencesSchema, default: () => ({}) },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const User = model('User', schema);
