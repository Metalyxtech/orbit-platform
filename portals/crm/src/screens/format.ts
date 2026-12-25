// Dates in the company's time zone, spelled the same on the server and in every browser.
const parts = (d: Date | string, tz: string) =>
  Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(d)).map((p) => [p.type, p.value]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function clock(d: Date | string, tz: string) {
  const p = parts(d, tz);
  const h = Number(p.hour);
  return `${h % 12 || 12}:${p.minute} ${h < 12 ? 'am' : 'pm'}`;
}
export function date(d: Date | string, tz: string) {
  const p = parts(d, tz);
  return `${p.day} ${MONTHS[Number(p.month) - 1]}`;
}
export const dateTime = (d: Date | string, tz: string) => `${date(d, tz)}, ${clock(d, tz)}`;
/** "2026-12-24" as "24 Dec 2026". */
export const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const weekday = (iso: string) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${iso}T00:00:00Z`).getUTCDay()];
export const plus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** "5 min", "3 h", "2 days" since then. */
export function ago(d: Date | string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} ${Math.round(m / 1440) === 1 ? 'day' : 'days'}`;
}
