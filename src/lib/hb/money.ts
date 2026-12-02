/**
 * Money helpers. Firefly sends amounts as decimal strings ("12.340000000000").
 * We convert to integer cents without going through floating point.
 */
export function toCents(amount: string | number | null | undefined): number {
  if (amount === null || amount === undefined || amount === '') return 0;
  const s = typeof amount === 'number' ? amount.toFixed(2) : amount.trim();
  const m = /^(-)?(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m) throw new Error(`Not an amount: ${s}`);
  const neg = m[1] === '-';
  const whole = m[2] || '0';
  const frac = (m[3] ?? '').padEnd(3, '0');
  let cents = Number(whole) * 100 + Number(frac.slice(0, 2));
  // round half away from zero on the third decimal
  if (Number(frac[2]) >= 5) cents += 1;
  return neg ? -cents : cents;
}

/** Whole euros, rounded down (as the tax return does for most amounts). */
export function floorEuros(cents: number): number {
  return Math.floor(cents / 100);
}

/** Whole euros, rounded up (used for amounts in your disadvantage, e.g. thresholds). */
export function ceilEuros(cents: number): number {
  return Math.ceil(cents / 100);
}

const nl = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const nl0 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, minimumFractionDigits: 0 });

/** "€ 1.234,56" */
export function formatCents(cents: number): string {
  return nl.format(cents / 100);
}

/** "€ 1.234" */
export function formatEuros(euros: number): string {
  return nl0.format(euros);
}

/** Percentage of an amount in cents, with the rate given in percent (e.g. 1.37). Rounds to cents. */
export function pct(cents: number, ratePct: number): number {
  // multiply via integer basis points to avoid float drift (rates have at most 3 decimals)
  const bp = Math.round(ratePct * 1000);
  return Math.round((cents * bp) / 100000);
}
