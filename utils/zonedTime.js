/**
 * Lightweight IANA timezone helpers for reminder evaluation (no extra deps).
 */

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * @returns {{ year: number, month: number, day: number, hour: number, minute: number, dateStr: string, minutesOfDay: number } | null}
 */
export function getZonedParts(date = new Date(), timeZone = 'UTC') {
  const tz = timeZone && String(timeZone).trim() ? String(timeZone).trim() : 'UTC';
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = fmt.formatToParts(date);
    const map = Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
    let hour = Number(map.hour);
    if (hour === 24) hour = 0;
    const year = Number(map.year);
    const month = Number(map.month);
    const day = Number(map.day);
    const minute = Number(map.minute);
    if (![year, month, day, hour, minute].every((n) => Number.isFinite(n))) return null;
    return {
      year,
      month,
      day,
      hour,
      minute,
      dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
      minutesOfDay: hour * 60 + minute,
    };
  } catch {
    if (tz !== 'UTC') return getZonedParts(date, 'UTC');
    return null;
  }
}

/** Parse HH:mm → minutes from midnight, or null. */
export function hmToMinutes(hm) {
  if (!hm || typeof hm !== 'string') return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(hm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function monthKeyFromParts(parts) {
  return `${parts.year}-${pad2(parts.month)}`;
}

/** First/last calendar day of the zoned month as YYYY-MM-DD. */
export function monthBoundsFromParts(parts) {
  const start = `${parts.year}-${pad2(parts.month)}-01`;
  const lastDay = new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate();
  const end = `${parts.year}-${pad2(parts.month)}-${pad2(lastDay)}`;
  return { start, end };
}
