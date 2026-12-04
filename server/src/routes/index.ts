import { Router } from 'express';
import { z } from 'zod';
import { aiLimiter, authLimiter, loginLimiter, registerLimiter } from '../middleware/rateLimit';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler as h } from '../utils/asyncHandler';
import * as auth from '../controllers/authController';
import * as customers from '../controllers/customerController';
import * as products from '../controllers/productController';
import * as tx from '../controllers/transactionController';
import * as dashboard from '../controllers/dashboardController';
import * as ai from '../controllers/aiController';
import * as users from '../controllers/userController';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const idParams = z.object({ id: objectId });
const paging = z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional() });

const router = Router();

/* ---------- Auth ---------- */
router.post(
  '/auth/register',
  registerLimiter,
  validate(z.object({ name: z.string().trim().min(1).max(80), email: z.string().trim().email(), password: z.string().min(8).max(100) })),
  h(auth.register),
);
router.post(
  '/auth/login',
  loginLimiter,
  validate(z.object({ email: z.string().trim().email(), password: z.string().min(1).max(100) })),
  h(auth.login),
);
router.get('/auth/me', requireAuth, h(auth.me));

/* Everything below needs a valid JWT. */
router.use(requireAuth);

/* ---------- Customers ---------- */
router.get('/customers', h(customers.list));
router.get('/customers/search', validate(z.object({ q: z.string().max(80).default('') }), 'query'), h(customers.search));
router.post(
  '/customers',
  validate(z.object({ name: z.string().trim().min(1).max(80), force: z.boolean().optional() })),
  h(customers.create),
);
router.put(
  '/customers/:id',
  validate(idParams, 'params'),
  validate(z.object({ name: z.string().trim().min(1).max(80) })),
  h(customers.update),
);
router.post(
  '/customers/:id/payments',
  validate(idParams, 'params'),
  validate(z.object({
    amount: z.number().int().positive(),
    idempotencyKey: z.string().min(12).max(128),
  })),
  h(customers.payment),
);
router.delete('/customers/:id', validate(idParams, 'params'), h(customers.remove));
router.get('/customers/:id', validate(idParams, 'params'), h(customers.detail));

/* ---------- Products ---------- */
const productBody = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(20),
  sellingPrice: z.number().int().min(0).max(100000000),
  availableStock: z.number().min(0).max(10000000).nullable().optional(),
});
router.get('/products', h(products.list));
router.post('/products', validate(productBody), h(products.create));
router.put('/products/:id', validate(idParams, 'params'), validate(productBody.partial()), h(products.update));

/* ---------- Transactions ---------- */
const itemBody = z.object({
  productName: z.string().trim().min(1).max(80),
  quantity: z.number().positive().max(100000),
  unit: z.string().trim().max(20).optional(),
  unitPrice: z.number().int().positive().max(100000000), // paise
});
router.post(
  '/transactions/preview',
  validate(
    z
      .object({
        customerId: objectId.optional(),
        customerName: z.string().trim().min(1).max(80).optional(),
        items: z.array(itemBody).min(1).max(50),
        forceNewCustomer: z.boolean().optional(),
      })
      .refine((v) => v.customerId || v.customerName, 'customerId or customerName is required'),
  ),
  h(tx.preview),
);
router.post(
  '/transactions/preview-payment',
  validate(
    z
      .object({
        customerId: objectId.optional(),
        customerName: z.string().trim().min(1).max(80).optional(),
        amount: z.number().int().positive().optional(), // paise
        clearFullDebt: z.boolean().optional(),
      })
      .refine((v) => v.customerId || v.customerName, 'customerId or customerName is required')
      .refine((v) => v.amount !== undefined || v.clearFullDebt === true, 'amount or clearFullDebt is required'),
  ),
  h(tx.previewPayment),
);
router.post('/transactions/confirm', validate(z.object({ pendingId: objectId })), h(tx.confirm));
router.post('/transactions/cancel', validate(z.object({ pendingId: objectId })), h(tx.cancel));
router.get('/transactions/pending/:id', validate(idParams, 'params'), h(tx.pending));
router.get('/transactions', validate(paging, 'query'), h(tx.list));
router.get('/transactions/customer/:customerId', validate(z.object({ customerId: objectId }), 'params'), validate(paging, 'query'), h(tx.byCustomer));

/* ---------- Dashboard ---------- */
router.get('/dashboard/summary', h(dashboard.summary));

/* ---------- Users / Profile ---------- */
router.get('/users/me', h(users.getProfile));
router.put(
  '/users/me',
  validate(z.object({ name: z.string().trim().min(2).max(80) })),
  h(users.updateProfile),
);
router.put(
  '/users/me/store',
  validate(z.object({
    storeName: z.string().trim().max(120).optional().default(''),
    storeAddress: z.string().trim().max(300).optional().default(''),
    storeDescription: z.string().trim().max(500).optional().default(''),
  })),
  h(users.updateStore),
);
router.put(
  '/users/me/preferences',
  validate(z.object({
    spokenLanguage: z.enum(['telugu', 'english', 'both']).optional(),
    assistantSpeed: z.enum(['slow', 'normal']).optional(),
    voiceEnabled: z.boolean().optional(),
  })),
  h(users.updatePreferences),
);
router.put(
  '/users/me/password',
  validate(z.object({
    currentPassword: z.string().min(1).max(100),
    newPassword: z.string().min(8).max(100),
  })),
  h(users.changePassword),
);
router.delete(
  '/users/me',
  validate(z.object({ password: z.string().min(1).max(100) })),
  h(users.deleteAccount),
);

/* ---------- AI ---------- */
router.post('/ai/session', aiLimiter, h(ai.session));
router.post('/ai/gemini-session', aiLimiter, h(ai.geminiSession));
router.post('/ai/tools/:name', aiLimiter, h(ai.tool));

export default router;
