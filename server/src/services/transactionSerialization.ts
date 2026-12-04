const serializeItem = (item: any) => ({
  productId: item.productId ? String(item.productId) : null,
  productName: item.productName,
  quantity: item.quantity,
  unit: item.unit,
  unitPrice: item.unitPrice,
  itemTotal: item.itemTotal,
});

export const serializePending = (pending: any) => ({
  id: String(pending._id),
  customerId: pending.customerId ? String(pending.customerId) : null,
  customerName: pending.customerName,
  isNewCustomer: !!pending.isNewCustomer,
  transactionType: (pending.transactionType ?? 'credit') as 'credit' | 'payment',
  items: (pending.items ?? []).map(serializeItem),
  totalAmount: pending.totalAmount,
  previousDebt: pending.previousDebt ?? 0,
  remainingDebt: pending.remainingDebt ?? 0,
  excessCredit: pending.excessCredit ?? 0,
  stockWarnings: pending.stockWarnings ?? [],
  status: pending.status,
  expiresAt: pending.expiresAt,
});

export const serializeTransaction = (transaction: any) => ({
  id: String(transaction._id),
  customerId: String(transaction.customerId),
  customerName: transaction.customerName,
  items: (transaction.items ?? []).map(serializeItem),
  totalAmount: transaction.totalAmount,
  transactionType: transaction.transactionType ?? 'credit',
  status: transaction.status,
  createdAt: transaction.createdAt,
});
