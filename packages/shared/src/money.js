// Money is INR, stored as integer paise (CLAUDE.md data conventions). Never use floats for it.

const RUPEES = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** "45", "45.5", "45.50" -> 4550. Returns NaN for anything else (negative, 3 decimals, text). */
export function rupeesToPaise(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/,/g, '');
  const match = RUPEES.exec(text);
  if (!match) return Number.NaN;
  const [, whole, frac = ''] = match;
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** 4550 -> "45.50" (for form inputs). */
export function paiseToRupees(paise) {
  if (!Number.isInteger(paise)) return '';
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
});

/** 450000 -> "₹4,500.00" (Indian digit grouping). */
export const formatInr = (paise) => (Number.isInteger(paise) ? inr.format(paise / 100) : '—');
