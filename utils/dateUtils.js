const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export function normalizeDate(date) {
  if (typeof date === 'string') {
    const match = date.match(DATE_ONLY_RE);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]) - 1;
      const day = Number(match[3]);
      return new Date(Date.UTC(y, m, day, 0, 0, 0, 0));
    }
  }
  const d = new Date(date);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatYmd(y, mZeroBased, day) {
  return `${y}-${pad2(mZeroBased + 1)}-${pad2(day)}`;
}

function isUtcMidnight(d) {
  return (
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0
  );
}

/**
 * Calendar day as YYYY-MM-DD.
 * - Date-only strings → that day
 * - UTC-midnight Dates (stored entries) → UTC Y/M/D
 * - Otherwise (e.g. local getDayStart) → local Y/M/D
 */
export function toCalendarDateString(date) {
  if (typeof date === 'string') {
    const match = date.match(DATE_ONLY_RE);
    if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  }
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new TypeError('Invalid date');
  }
  if (isUtcMidnight(d)) {
    return formatYmd(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  return formatYmd(d.getFullYear(), d.getMonth(), d.getDate());
}

export function toDateKey(date) {
  return normalizeDate(toCalendarDateString(date)).toISOString();
}

/** Copy of date advanced by n UTC calendar days (for streak/month loops). */
export function addUtcCalendarDays(date, n) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

/**
 * Resolve "today" as UTC midnight for a calendar day.
 * Prefer client-supplied YYYY-MM-DD; else local calendar day of getDayStart().
 */
export function resolveClientToday(dateQuery) {
  if (typeof dateQuery === 'string' && DATE_ONLY_RE.test(dateQuery.trim())) {
    return normalizeDate(dateQuery.trim().slice(0, 10));
  }
  return normalizeDate(toCalendarDateString(getDayStart()));
}

export function getDayStart(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function getDayEnd(d = new Date()) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

/** Inclusive UTC calendar-day range (start/end normalized to UTC midnight). */
export function getDatesBetween(startDate, endDate) {
  const dates = [];
  let current = normalizeDate(toCalendarDateString(startDate));
  const end = normalizeDate(toCalendarDateString(endDate));
  while (current <= end) {
    dates.push(new Date(current));
    current = addUtcCalendarDays(current, 1);
  }
  return dates;
}

/** Monday of the week containing d, as UTC midnight for that calendar day. */
export function getWeekStart(d = new Date()) {
  const todayKey = normalizeDate(toCalendarDateString(d));
  const dayOfWeek = todayKey.getUTCDay(); // 0 Sun .. 6 Sat
  const diff = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addUtcCalendarDays(todayKey, diff);
}

export function getMonthStart(d = new Date()) {
  const s = toCalendarDateString(d);
  const [y, m] = s.split('-').map(Number);
  return normalizeDate(`${y}-${pad2(m)}-01`);
}

export function getMonthEnd(d = new Date()) {
  const s = toCalendarDateString(d);
  const [y, m] = s.split('-').map(Number);
  // Day 0 of next month = last day of m
  const last = new Date(Date.UTC(y, m, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate(), 23, 59, 59, 999));
}
