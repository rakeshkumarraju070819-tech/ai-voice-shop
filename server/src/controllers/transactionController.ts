import { Request, Response } from 'express';
import { uid } from '../middleware/auth';
import { cancelPending, confirmPending, getPending, listTransactions, previewPaymentTransaction, previewTransaction } from '../services/transactionService';

export async function preview(req: Request, res: Response) {
  const result = await previewTransaction(uid(req), req.body);
  res.status(result.status === 'ready' ? 201 : 200).json(result);
}
export async function previewPayment(req: Request, res: Response) {
  const result = await previewPaymentTransaction(uid(req), req.body);
  res.status(result.status === 'ready' ? 201 : result.status === 'customer_not_found' ? 404 : 200).json(result);
}
export async function confirm(req: Request, res: Response) {
  const key = (req.headers['idempotency-key'] as string | undefined) || undefined;
  res.json(await confirmPending(uid(req), req.body.pendingId, key, 'app'));
}
export async function cancel(req: Request, res: Response) {
  res.json(await cancelPending(uid(req), req.body.pendingId, 'app'));
}
export async function pending(req: Request, res: Response) {
  res.json({ pending: await getPending(uid(req), req.params.id) });
}
export async function list(req: Request, res: Response) {
  const { page, limit } = req.query as any;
  res.json(await listTransactions(uid(req), { page, limit }));
}
export async function byCustomer(req: Request, res: Response) {
  const { page, limit } = req.query as any;
  res.json(await listTransactions(uid(req), { customerId: req.params.customerId, page, limit }));
}
