import dotenv from 'dotenv';
import { resolve } from 'path';
import { z } from 'zod';

dotenv.config({ path: resolve(__dirname, '../../.env') });

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  CORS_ORIGIN: z.string().default('*'),
  MONGODB_URI: z.preprocess(
    (value) => typeof value === 'string' && value.trim() ? value.trim() : undefined,
    z.string().optional(),
  ),
  MONGODB_DB_NAME: z.string().trim().min(1).default('ammas-store'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('30d'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_REALTIME_MODEL: z.string().default('gpt-realtime'),
  OPENAI_VOICE: z.string().default('marin'),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_LIVE_MODEL: z.string().trim().min(1).default('gemini-2.5-flash-native-audio-preview-12-2025'),
}).superRefine((config, context) => {
  const corsOrigins = config.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (config.NODE_ENV === 'production' && (!corsOrigins.length || corsOrigins.includes('*'))) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CORS_ORIGIN'],
      message: 'Set CORS_ORIGIN to the deployed website origin(s); wildcard origins are not allowed in production.',
    });
  }
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = parsed.data;
