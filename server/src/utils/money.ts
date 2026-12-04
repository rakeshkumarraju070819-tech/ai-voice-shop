/**
 * All money in the database and REST API is stored as INTEGER PAISE (1 rupee = 100 paise).
 * Quantities are converted to integer milli-units before multiplying, so no floating-point
 * drift can ever creep into a bill.
 */
export const toPaise = (rupees: number): number => Math.round(rupees * 100);
export const toRupees = (paise: number): number => paise / 100;

export const qtyToMilli = (quantity: number): number => Math.round(quantity * 1000);

/** True when the quantity has at most 3 decimal places. */
export const hasValidQtyPrecision = (quantity: number): boolean =>
  Math.abs(quantity * 1000 - Math.round(quantity * 1000)) < 1e-6;

/** itemTotal = quantity x unitPrice (integer maths only). */
export function itemTotalPaise(quantity: number, unitPricePaise: number): number {
  return Math.round((qtyToMilli(quantity) * unitPricePaise) / 1000);
}

export const sumPaise = (values: number[]): number => values.reduce((a, b) => a + b, 0);

export function formatRupees(paise: number): string {
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}
