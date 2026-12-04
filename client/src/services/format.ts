export function rupees(paise: number): string {
  const r = paise / 100;
  const whole = Number.isInteger(r);
  return '₹' + r.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

/** Rupees typed by the user -> integer paise. */
export const toPaise = (rupeeText: string): number => Math.round(parseFloat(rupeeText.replace(/,/g, '')) * 100);

export const qtyText = (q: number, unit: string) => `${Number(q.toFixed(3))} ${unit}`;

export function dateText(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function timeText(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

/** "250" or "250.50" - used when telling the assistant what to say aloud. */
export const plainRupees = (paise: number): string => {
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
};
