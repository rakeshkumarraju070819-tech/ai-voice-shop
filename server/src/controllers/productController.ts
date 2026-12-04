import { Request, Response } from 'express';
import { uid } from '../middleware/auth';
import { Product } from '../models/Product';
import { audit } from '../services/auditService';
import { AppError } from '../utils/AppError';
import { cleanName, normalizeName } from '../utils/names';

const ser = (p: any) => ({
  id: String(p._id),
  name: p.name,
  unit: p.unit,
  sellingPrice: p.sellingPrice,
  availableStock: p.availableStock ?? null,
  createdAt: p.createdAt,
});

export async function list(req: Request, res: Response) {
  const q = typeof req.query.q === 'string' ? normalizeName(req.query.q) : '';
  const filter: any = { ownerId: uid(req) };
  if (q) filter.normalizedName = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') };
  const products = await Product.find(filter).sort({ name: 1 }).lean();
  res.json({ products: products.map(ser) });
}

export async function create(req: Request, res: Response) {
  const { name, unit, sellingPrice, availableStock } = req.body;
  const p = await Product.create({
    ownerId: uid(req),
    name: cleanName(name),
    normalizedName: normalizeName(name),
    unit,
    sellingPrice,
    availableStock: availableStock ?? null,
  });
  await audit(uid(req), 'product.create', 'Product', String(p._id), { name: p.name });
  res.status(201).json({ product: ser(p) });
}

export async function update(req: Request, res: Response) {
  const patch: any = { ...req.body };
  if (patch.name) {
    patch.normalizedName = normalizeName(patch.name);
    patch.name = cleanName(patch.name);
  }
  const p = await Product.findOneAndUpdate({ _id: req.params.id, ownerId: uid(req) }, { $set: patch }, { new: true, runValidators: true });
  if (!p) throw new AppError(404, 'Product not found', 'NOT_FOUND');
  await audit(uid(req), 'product.update', 'Product', String(p._id), patch);
  res.json({ product: ser(p) });
}
