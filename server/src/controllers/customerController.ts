import { Request, Response } from 'express';
import { uid } from '../middleware/auth';
import { createCustomer, deleteCustomerSafely, getCustomerDetail, listCustomers, recordCustomerPayment, serializeCustomer, updateCustomer } from '../services/customerService';
import { AppError } from '../utils/AppError';

export async function list(req: Request, res: Response) {
  res.json({ customers: await listCustomers(uid(req)) });
}
export async function search(req: Request, res: Response) {
  res.json({ customers: await listCustomers(uid(req), String(req.query.q ?? '')) });
}
export async function create(req: Request, res: Response) {
  const r = await createCustomer(uid(req), req.body.name, { force: req.body.force });
  if (r.status === 'exists') throw new AppError(409, `${r.customer.name} is already in your customer list`, 'DUPLICATE');
  if (r.status === 'needs_clarification') {
    throw new AppError(409, 'A customer with a very similar name exists', 'SIMILAR_NAME', r.candidates.map((c: any) => c.name));
  }
  res.status(201).json({ customer: serializeCustomer(r.customer) });
}
export async function detail(req: Request, res: Response) {
  res.json({ customer: await getCustomerDetail(uid(req), req.params.id) });
}
export async function update(req: Request, res: Response) {
  res.json({ customer: await updateCustomer(uid(req), req.params.id, req.body.name) });
}
export async function remove(req: Request, res: Response) {
  res.json(await deleteCustomerSafely(uid(req), req.params.id));
}
export async function payment(req: Request, res: Response) {
  res.status(201).json({
    payment: await recordCustomerPayment(uid(req), req.params.id, req.body.amount, req.body.idempotencyKey),
  });
}
