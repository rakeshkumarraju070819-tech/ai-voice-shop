import { z, ZodError } from 'zod';
import { env } from '../config/env';
import { Transaction } from '../models/Transaction';
import { AppError } from '../utils/AppError';
import { formatRupees, toPaise, toRupees } from '../utils/money';
import { audit } from './auditService';
import { createCustomer, findMatches } from './customerService';
import { cancelPending, confirmPending, previewPaymentTransaction, previewTransaction } from './transactionService';
import { Product } from '../models/Product';
import { itemTotalPaise, sumPaise } from '../utils/money';
import { normalizeName, isSimilarName } from '../utils/names';
import { safeErrorSummary } from '../utils/safeError';

/* ------------------------------------------------------------------ */
/* Assistant instructions                                              */
/* ------------------------------------------------------------------ */
export const ASSISTANT_INSTRUCTIONS = `
You are "Amma's Shop Assistant", a warm, patient VOICE assistant for an elderly village shopkeeper whom you always call "Amma". She keeps credit (udhaar) and repayment records for her customers. She is not comfortable typing or doing sums, so everything happens by talking.

LANGUAGE
- Understand Telugu, English, and Telugu mixed with English. Always reply in the language Amma is speaking. If she mixes, reply mostly in the language she used most.
- Speak slowly, clearly, in short simple sentences. No technical words. Use simple rupee phrasing for amounts returned by the app tools.
- When calling a tool, write names and product names in English letters and preserve the spellings Amma used. Use consistent spellings so the same person is never saved twice.

DISTINGUISHING INTENTS (VERY IMPORTANT)
- NEW CREDIT / DEBT (e.g., "Ramesh took 2 kg rice for 100 rupees", "Ramesh took oil on credit") -> use preview_credit_transaction, then confirm_credit_transaction after confirmation.
- CUSTOMER PAYMENT / REPAYMENT / SETTLEMENT (e.g., "Sinu gave me 70 rupees", "Ramesh paid 30 rupees", "Lakshmi returned 100 rupees", "Ramesh cleared his entire debt", "Sinu 50 rupayalu ichadu", "mottam baki teerchesadu") -> use preview_payment_transaction, then confirm_payment_transaction after confirmation. NEVER record a payment as a new credit debt.
- BALANCE ENQUIRY (e.g., "How much does Ramesh owe me?") -> use get_customer_balance.
- PAST HISTORY -> use get_customer_history.

HOW TO WORK (CREDIT BILLS)
- Behave like a natural conversation, not a command list. Remember the current bill while she adds, changes or corrects things.
- NEVER guess or assume a customer, quantity, unit, or price. If anything is missing, ask ONE short question at a time, such as "How many did they take?" or "What is the price per unit?".
- If she does not say a price, you may call find_product and offer the saved price using the value returned by the tool. Use it only if she agrees.
- NEVER do arithmetic yourself. All amounts and totals come from the tools (calculate_credit_bill / preview_credit_transaction). Only say numbers that a tool returned.
- When you have the customer and every item with quantity and price, call preview_credit_transaction. Then say each item's amount and the total, and ask: "Should I add this amount to <name>'s credit account?". For a new customer say: "<name> is not in your customer list. Should I create a new customer account and record <total> rupees as debt?".
- If she corrects something (name, quantity, price, item), call preview_credit_transaction again with the full corrected list. This replaces the earlier preview.
- If the tool says needs_clarification (similar names), ask which person she means (read the names). If she says it is a different, new person, call preview_credit_transaction again with force_new_customer = true.
- ONLY call confirm_credit_transaction after she clearly says yes (e.g. "yes", "avunu", "sare", "ok", "add it"). ONLY call cancel_pending_transaction when she says no or cancel. If unsure, ask again. Nothing is saved until she confirms. Always pass the pending_id from the latest preview.
- After credit confirm succeeds say: "Amma, <amount> rupees has been added to <name>'s account." After cancel say: "Okay Amma, I cancelled the transaction." (in her language)

HOW TO WORK (CUSTOMER PAYMENTS & DEBT SETTLEMENT)
- When Amma says a customer paid, returned, gave money, or cleared their debt:
  - Do NOT guess a customer or amount. If the amount is unclear and she did not say they cleared the entire debt, ask "How much did <name> pay?".
  - If she says the customer cleared/paid their entire debt without a specific number, call preview_payment_transaction with clear_full_debt = true.
  - If the tool says needs_clarification, ask Amma which existing customer she means.
  - If the customer is not found, explain that the customer is not in her list and do NOT create a payment or guess.
  - When preview_payment_transaction returns ready, clearly state ALL returned numbers: previous debt, payment amount, remaining balance (and excess customer credit if > 0), e.g. "<name>'s previous debt was <prev> rupees. They paid <paid> rupees. Their remaining balance will be <rem> rupees. Should I record this payment?".
  - ONLY call confirm_payment_transaction after Amma clearly says yes (or cancel_pending_transaction if she says no/cancel). Always pass the pending_id from the latest preview.
  - After payment confirm succeeds say: "Amma, <amount> rupees payment from <name> has been recorded. Remaining balance is <remaining> rupees." (or mention excess credit if any).
- When you are told by the app that she pressed the green or red button, just say the matching sentence.
- If a tool returns an error, explain simply and ask what to do. Never claim something was saved unless a tool said so.
- Keep replies short. One question at a time.
`.trim();

/* ------------------------------------------------------------------ */
/* Tool definitions (sent to the active Gemini voice session and legacy OpenAI endpoint) */
/* ------------------------------------------------------------------ */
const itemsParam = {
  type: 'array',
  description: 'Every item Amma said, each with quantity and unit price. Never invent values.',
  items: {
    type: 'object',
    properties: {
      product_name: { type: 'string', description: 'Product name in English letters, preserving the name Amma used' },
      quantity: { type: 'number', description: 'Quantity as a number' },
      unit: { type: 'string', description: 'kg, litre, packet, piece, gram, dozen, etc.' },
      unit_price: { type: 'number', description: 'Price in rupees for ONE unit, exactly as Amma said' },
    },
    required: ['product_name', 'quantity', 'unit', 'unit_price'],
  },
};

export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    name: 'find_customer',
    description: 'Look up a customer by name. Returns the exact match and any similar names, with balance.',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    type: 'function',
    name: 'find_product',
    description: 'Look up a saved product by name to get its saved unit, price and stock.',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    type: 'function',
    name: 'calculate_credit_bill',
    description: 'Calculate item amounts and the total for a list of items. Use this whenever Amma asks "how much is it?" before a customer is known.',
    parameters: { type: 'object', properties: { items: itemsParam }, required: ['items'] },
  },
  {
    type: 'function',
    name: 'preview_credit_transaction',
    description: 'Create a PENDING credit bill (new debt when a customer takes goods). Nothing is saved yet. Returns pending_id, item amounts and total to read aloud, and whether the customer is new.',
    parameters: {
      type: 'object',
      properties: {
        customer_name: { type: 'string', description: 'Customer name in English letters' },
        items: itemsParam,
        force_new_customer: { type: 'boolean', description: 'Only true when Amma confirmed this is a NEW person, different from similar existing names' },
      },
      required: ['customer_name', 'items'],
    },
  },
  {
    type: 'function',
    name: 'preview_payment_transaction',
    description: 'Create a PENDING customer payment / debt settlement when a customer gives, pays, or returns money. Nothing is saved yet. Retrieves actual balance from the server and computes remaining debt and excess credit.',
    parameters: {
      type: 'object',
      properties: {
        customer_name: { type: 'string', description: 'Existing customer name in English letters' },
        amount: { type: 'number', description: 'Payment amount in rupees. Omit only when clear_full_debt is true.' },
        clear_full_debt: { type: 'boolean', description: 'True when Amma says the customer cleared/paid their entire debt without specifying an amount.' },
        payment_date: { type: 'string', description: 'Optional spoken date note (e.g. today).' },
      },
      required: ['customer_name'],
    },
  },
  {
    type: 'function',
    name: 'create_customer',
    description: 'Create a customer WITHOUT a bill. Only when Amma explicitly asks to add a customer. (For a new customer with a bill, use preview_credit_transaction instead.)',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' }, force_new_customer: { type: 'boolean' } },
      required: ['name'],
    },
  },
  {
    type: 'function',
    name: 'confirm_credit_transaction',
    description: 'Save the pending credit bill. Call ONLY after Amma clearly said yes to the total you read out.',
    parameters: { type: 'object', properties: { pending_id: { type: 'string' } }, required: ['pending_id'] },
  },
  {
    type: 'function',
    name: 'confirm_payment_transaction',
    description: 'Save the pending customer payment. Call ONLY after Amma clearly said yes after hearing previous debt, payment amount, and remaining balance.',
    parameters: { type: 'object', properties: { pending_id: { type: 'string' } }, required: ['pending_id'] },
  },
  {
    type: 'function',
    name: 'cancel_pending_transaction',
    description: 'Discard the pending credit or payment transaction when Amma says no or cancel. Nothing is saved.',
    parameters: { type: 'object', properties: { pending_id: { type: 'string' } }, required: ['pending_id'] },
  },
  {
    type: 'function',
    name: 'get_customer_balance',
    description: "Get a customer's current outstanding debt and any excess credit.",
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    type: 'function',
    name: 'get_customer_history',
    description: "Get a customer's most recent credit and payment transactions.",
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' }, limit: { type: 'number', description: 'How many, default 5' } },
      required: ['name'],
    },
  },
];

/* ------------------------------------------------------------------ */
/* Ephemeral Realtime credentials (legacy OpenAI endpoint)             */
/* ------------------------------------------------------------------ */
export async function createRealtimeSession() {
  if (!env.OPENAI_API_KEY) {
    throw new AppError(503, 'The voice assistant is not set up yet. Please add the OpenAI key on the server.', 'AI_NOT_CONFIGURED');
  }
  const res = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expires_after: { anchor: 'created_at', seconds: 600 },
      session: {
        type: 'realtime',
        model: env.OPENAI_REALTIME_MODEL,
        instructions: ASSISTANT_INSTRUCTIONS,
        output_modalities: ['audio'],
        audio: {
          input: {
            transcription: {
              model: 'gpt-4o-mini-transcribe',
              prompt: 'Telugu and English conversation in a village general store: rice, oil, dal, sugar, kilogram, litre, rupees, credit, payment, customer names.',
            },
            noise_reduction: { type: 'near_field' },
            turn_detection: { type: 'server_vad', threshold: 0.6, silence_duration_ms: 800, prefix_padding_ms: 300, create_response: true, interrupt_response: true },
          },
          output: { voice: env.OPENAI_VOICE, speed: 0.9 },
        },
        tools: TOOL_DEFINITIONS,
        tool_choice: 'auto',
      },
    }),
  });
  if (!res.ok) {
    console.error('[openai] client secret request failed', { status: res.status });
    throw new AppError(502, 'Could not start the voice assistant. Please try again.', 'AI_UPSTREAM');
  }
  const data: any = await res.json();
  const clientSecret = data.value ?? data.client_secret?.value;
  if (!clientSecret) throw new AppError(502, 'Voice service returned no credentials', 'AI_UPSTREAM');
  return { clientSecret, expiresAt: data.expires_at ?? data.client_secret?.expires_at ?? null, model: env.OPENAI_REALTIME_MODEL };
}

/* ------------------------------------------------------------------ */
/* Tool execution - the model can ONLY act through these functions     */
/* ------------------------------------------------------------------ */
const itemZ = z.object({
  product_name: z.string().min(1),
  quantity: z.number().positive(),
  unit: z.string().optional(),
  unit_price: z.number().positive(),
});
const nameZ = z.object({ name: z.string().min(1) });
const idZ = z.object({ pending_id: z.string().regex(/^[a-f\d]{24}$/i, 'invalid pending_id') });

const toRaw = (items: z.infer<typeof itemZ>[]) =>
  items.map((i) => ({ productName: i.product_name, quantity: i.quantity, unit: i.unit, unitPrice: toPaise(i.unit_price) }));

const rupeesItems = (items: any[]) =>
  items.map((i) => ({
    product_name: i.productName,
    quantity: i.quantity,
    unit: i.unit,
    unit_price: toRupees(i.unitPrice),
    amount: toRupees(i.itemTotal),
  }));

export interface ToolResult {
  output: Record<string, unknown>;
  ui?: Record<string, unknown>;
}

async function resolveCustomer(ownerId: string, name: string) {
  const { exact, similar } = await findMatches(ownerId, name);
  return { exact, similar };
}

async function run(ownerId: string, name: string, args: any): Promise<ToolResult> {
  switch (name) {
    case 'find_customer': {
      const { name: n } = nameZ.parse(args);
      const { exact, similar } = await resolveCustomer(ownerId, n);
      return {
        output: {
          ok: true,
          found: !!exact,
          customer: exact
            ? {
                name: exact.name,
                outstanding_debt: toRupees(exact.totalOutstandingDebt ?? 0),
                excess_credit: toRupees(exact.creditBalance ?? 0),
              }
            : null,
          similar_names: similar.map((c: any) => c.name),
        },
      };
    }
    case 'find_product': {
      const { name: n } = nameZ.parse(args);
      const norm = normalizeName(n);
      const all = (await Product.find({ ownerId }).lean()) as any[];
      const exact = all.find((p) => p.normalizedName === norm);
      const similar = all.filter((p) => p.normalizedName !== norm && isSimilarName(norm, p.normalizedName));
      const fmt = (p: any) => ({ name: p.name, unit: p.unit, saved_price: toRupees(p.sellingPrice), stock: p.availableStock });
      return { output: { ok: true, found: !!exact, product: exact ? fmt(exact) : null, similar_products: similar.map(fmt) } };
    }
    case 'calculate_credit_bill': {
      const { items } = z.object({ items: z.array(itemZ).min(1) }).parse(args);
      const lines = toRaw(items).map((r) => ({ ...r, itemTotal: itemTotalPaise(r.quantity, r.unitPrice) }));
      const total = sumPaise(lines.map((l) => l.itemTotal));
      return {
        output: {
          ok: true,
          items: lines.map((l) => ({ product_name: l.productName, quantity: l.quantity, unit: l.unit, unit_price: toRupees(l.unitPrice), amount: toRupees(l.itemTotal) })),
          total_amount: toRupees(total),
        },
      };
    }
    case 'preview_credit_transaction': {
      const parsed = z
        .object({ customer_name: z.string().min(1), items: z.array(itemZ).min(1), force_new_customer: z.boolean().optional() })
        .parse(args);
      const r = await previewTransaction(ownerId, {
        customerName: parsed.customer_name,
        items: toRaw(parsed.items),
        forceNewCustomer: parsed.force_new_customer,
      });
      if (r.status === 'needs_clarification') {
        return {
          output: {
            ok: true,
            status: 'needs_clarification',
            similar_customers: r.candidates.map((c) => c.name),
            instruction: 'Ask Amma which of these she means, or whether this is a new person. If new, call preview_credit_transaction again with force_new_customer = true.',
          },
        };
      }
      const p = r.pending;
      await audit(ownerId, 'ai.preview', 'PendingTransaction', p.id, { total: p.totalAmount }, undefined, 'voice');
      return {
        output: {
          ok: true,
          status: 'ready',
          pending_id: p.id,
          customer_name: p.customerName,
          is_new_customer: p.isNewCustomer,
          items: rupeesItems(p.items),
          total_amount: toRupees(p.totalAmount),
          stock_warnings: p.stockWarnings,
          instruction: p.isNewCustomer
            ? `Say each item amount and the total, then ask: "${p.customerName} is not in your customer list. Should I create a new customer account and record ${formatRupees(p.totalAmount)} rupees as debt?" Then WAIT for her answer.`
            : `Say each item amount and the total of ${formatRupees(p.totalAmount)} rupees, then ask if you should add it to ${p.customerName}'s credit account. Then WAIT for her answer. The confirmation card is now showing on her screen.`,
        },
        ui: { type: 'pending_ready', pending: p },
      };
    }
    case 'preview_payment_transaction': {
      const parsed = z
        .object({
          customer_name: z.string().min(1),
          amount: z.number().positive().optional(),
          clear_full_debt: z.boolean().optional(),
          payment_date: z.string().optional(),
        })
        .parse(args);

      if (parsed.amount === undefined && parsed.clear_full_debt !== true) {
        return {
          output: {
            ok: false,
            error: `Payment amount is missing or unclear. Ask Amma how much ${parsed.customer_name} paid.`,
          },
        };
      }

      const amountPaise = parsed.amount !== undefined ? toPaise(parsed.amount) : undefined;
      if (amountPaise !== undefined && (!Number.isSafeInteger(amountPaise) || amountPaise <= 0)) {
        return {
          output: {
            ok: false,
            error: 'Payment amount is not valid. Ask Amma to repeat the amount in rupees.',
          },
        };
      }

      const r = await previewPaymentTransaction(ownerId, {
        customerName: parsed.customer_name,
        amount: amountPaise,
        clearFullDebt: parsed.clear_full_debt,
      });

      if (r.status === 'needs_clarification') {
        return {
          output: {
            ok: true,
            status: 'needs_clarification',
            similar_customers: r.candidates.map((c) => c.name),
            instruction: 'Ask Amma which of these existing customers made the payment. Do not guess.',
          },
        };
      }
      if (r.status === 'customer_not_found') {
        return {
          output: {
            ok: false,
            status: 'customer_not_found',
            error: `No customer named "${r.customerName}" was found in your customer list. Ask Amma to verify the name; do not create a payment for an unknown customer.`,
          },
        };
      }

      const p = r.pending;
      const b = r.breakdown;
      await audit(
        ownerId,
        'ai.preview_payment',
        'PendingTransaction',
        p.id,
        {
          customer: p.customerName,
          payment: b.paymentAmount,
          previousDebt: b.previousDebt,
          remainingDebt: b.remainingDebt,
          excessCredit: b.excessCredit,
          paymentDate: parsed.payment_date ?? null,
        },
        undefined,
        'voice',
      );

      const prevStr = formatRupees(b.previousDebt);
      const paidStr = formatRupees(b.paymentAmount);
      const remStr = formatRupees(b.remainingDebt);
      const excessStr = formatRupees(b.excessCredit);
      const excessSentence = b.excessCredit > 0 ? ` Excess customer credit will be ${excessStr} rupees.` : '';

      return {
        output: {
          ok: true,
          status: 'ready',
          transaction_type: 'payment',
          pending_id: p.id,
          customer_name: p.customerName,
          previous_debt: toRupees(b.previousDebt),
          payment_amount: toRupees(b.paymentAmount),
          remaining_debt: toRupees(b.remainingDebt),
          excess_credit: toRupees(b.excessCredit),
          total_excess_credit: toRupees(b.totalExcessCredit),
          instruction: `Say clearly: "${p.customerName}'s previous debt was ${prevStr} rupees. They paid ${paidStr} rupees. Remaining balance will be ${remStr} rupees.${excessSentence} Should I record this payment?" Then WAIT for her answer. The confirmation card is now showing on her screen.`,
        },
        ui: { type: 'pending_ready', pending: p },
      };
    }
    case 'create_customer': {
      const parsed = z.object({ name: z.string().min(1), force_new_customer: z.boolean().optional() }).parse(args);
      const r = await createCustomer(ownerId, parsed.name, { force: parsed.force_new_customer, source: 'voice' });
      if (r.status === 'needs_clarification') {
        return { output: { ok: true, status: 'needs_clarification', similar_customers: r.candidates.map((c: any) => c.name), instruction: 'Ask Amma whether she means one of these or a new person.' } };
      }
      return { output: { ok: true, status: r.status, customer_name: r.customer.name } };
    }
    case 'confirm_payment_transaction':
    case 'confirm_credit_transaction': {
      const { pending_id } = idZ.parse(args);
      const r = await confirmPending(ownerId, pending_id, undefined, 'voice');
      const amount = formatRupees(r.transaction.totalAmount);
      const isPayment = r.transaction.transactionType === 'payment';
      if (isPayment) {
        const rem = formatRupees(r.customer.totalOutstandingDebt ?? 0);
        const credit = r.customer.creditBalance ?? 0;
        const creditNote = credit > 0 ? ` Excess credit is ${formatRupees(credit)} rupees.` : '';
        return {
          output: {
            ok: true,
            status: r.duplicate ? 'already_saved' : 'saved',
            transaction_type: 'payment',
            customer_name: r.customer.name,
            payment_amount: toRupees(r.transaction.totalAmount),
            outstanding_balance: toRupees(r.customer.totalOutstandingDebt ?? 0),
            excess_credit: toRupees(credit),
            instruction: `Say: "Amma, ${amount} rupees payment from ${r.customer.name} has been recorded. Remaining balance is ${rem} rupees.${creditNote}"`,
          },
          ui: {
            type: 'transaction_confirmed',
            message: `${amount} rupees payment recorded for ${r.customer.name}`,
            pendingId: pending_id,
          },
        };
      }
      return {
        output: {
          ok: true,
          status: r.duplicate ? 'already_saved' : 'saved',
          transaction_type: 'credit',
          customer_name: r.customer.name,
          amount_added: toRupees(r.transaction.totalAmount),
          outstanding_balance: toRupees(r.customer.totalOutstandingDebt ?? 0),
          excess_credit: toRupees(r.customer.creditBalance ?? 0),
          stock_notes: r.stockNotes,
          instruction: `Say: "Amma, ${amount} rupees has been added to ${r.customer.name}'s account."`,
        },
        ui: {
          type: 'transaction_confirmed',
          message: `${amount} rupees added to ${r.customer.name}'s account`,
          pendingId: pending_id,
        },
      };
    }
    case 'cancel_pending_transaction': {
      const { pending_id } = idZ.parse(args);
      await cancelPending(ownerId, pending_id, 'voice');
      return {
        output: { ok: true, status: 'cancelled', instruction: 'Say: "Okay Amma, I cancelled the transaction."' },
        ui: { type: 'pending_cancelled', message: 'Transaction cancelled', pendingId: pending_id },
      };
    }
    case 'get_customer_balance': {
      const { name: n } = nameZ.parse(args);
      const { exact, similar } = await resolveCustomer(ownerId, n);
      if (!exact) return { output: { ok: true, found: false, similar_names: similar.map((c: any) => c.name) } };
      return {
        output: {
          ok: true,
          found: true,
          customer_name: exact.name,
          outstanding_debt: toRupees(exact.totalOutstandingDebt ?? 0),
          excess_credit: toRupees(exact.creditBalance ?? 0),
        },
      };
    }
    case 'get_customer_history': {
      const parsed = z.object({ name: z.string().min(1), limit: z.number().int().min(1).max(20).optional() }).parse(args);
      const { exact, similar } = await resolveCustomer(ownerId, parsed.name);
      if (!exact) return { output: { ok: true, found: false, similar_names: similar.map((c: any) => c.name) } };
      const txs = (await Transaction.find({ ownerId, customerId: exact._id }).sort({ createdAt: -1 }).limit(parsed.limit ?? 5).lean()) as any[];
      return {
        output: {
          ok: true,
          found: true,
          customer_name: exact.name,
          outstanding_debt: toRupees(exact.totalOutstandingDebt ?? 0),
          excess_credit: toRupees(exact.creditBalance ?? 0),
          transactions: txs.map((t) => ({
            date: new Date(t.createdAt).toISOString().slice(0, 10),
            transaction_type: t.transactionType ?? 'credit',
            total_amount: toRupees(t.totalAmount),
            items: (t.items ?? []).map((i: any) => `${i.quantity} ${i.unit} ${i.productName}`),
          })),
        },
      };
    }
    default:
      throw new AppError(404, `Unknown tool ${name}`, 'UNKNOWN_TOOL');
  }
}

/** Never throws: errors become { ok:false, error } so the model can explain them to Amma. */
export async function executeTool(ownerId: string, name: string, args: unknown): Promise<ToolResult> {
  try {
    return await run(ownerId, name, args ?? {});
  } catch (e: any) {
    if (e instanceof ZodError) {
      const fields = e.issues.map((i) => i.path.join('.') || i.message).join(', ');
      return { output: { ok: false, error: `Missing or invalid information: ${fields}. Ask Amma for it. Do not guess.` } };
    }
    if (e instanceof AppError) return { output: { ok: false, error: e.message, code: e.code } };
    console.error(`[tool] ${name} failed`, safeErrorSummary(e));
    return { output: { ok: false, error: 'Something went wrong. Nothing was saved.' } };
  }
}
