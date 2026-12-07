// Money in the company's billing currency, whole units (a cost report does not need paise or cents).
export function moneyFmt(currency: string) {
  const f = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-GB', { style: 'currency', currency, maximumFractionDigits: 0 });
  return (n: number) => f.format(Math.round(n));
}

/** Short money for chart labels and tiles: ₹12.4L, ₹1.2Cr in India; $12.4k, $1.2M elsewhere. */
export function shortMoneyFmt(currency: string) {
  const sym = new Intl.NumberFormat('en', { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? '';
  return (n: number) => {
    const a = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    const one = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ''));
    if (currency === 'INR') {
      if (a >= 1e7) return `${sign}${sym}${one(a / 1e7)}Cr`;
      if (a >= 1e5) return `${sign}${sym}${one(a / 1e5)}L`;
    } else {
      if (a >= 1e6) return `${sign}${sym}${one(a / 1e6)}M`;
    }
    if (a >= 1e3) return `${sign}${sym}${one(a / 1e3)}k`;
    return `${sign}${sym}${Math.round(a)}`;
  };
}

/** The parts of a project's cost, in chart order and colours. */
export const COST_SERIES = [
  { key: 'labour', name: 'Labour (timesheets)', color: '#2f6fb3' },
  { key: 'purchase', name: 'Purchase (POs)', color: '#d08a1e' },
  { key: 'material', name: 'Production material', color: '#2a7556' },
  { key: 'managerCost', name: 'Manager and engineer', color: '#6b4fa3' },
  { key: 'otherCost', name: 'Other costs', color: '#5f7d8c' },
] as const;
