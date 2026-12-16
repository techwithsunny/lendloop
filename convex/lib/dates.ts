// Dates are whole days in UTC, written "YYYY-MM-DD". In that form, text order is date order, so
// two days can be compared with < and >.

const DAY_MS = 86_400_000;

export function today(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

// True for a real calendar day. "2027-02-30" has the right shape, but JavaScript turns it into
// 2 March; turning it back to text and comparing catches that.
export function isRealDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && today(time) === day;
}

// How many days a range covers, counting both ends. Both must be real days.
export function daysInclusive(start: string, end: string): number {
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS + 1;
}
