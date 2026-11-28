import Transaction from '../models/Transaction.js';
import {
  addUtcCalendarDays,
  normalizeDate,
  toCalendarDateString,
} from './dateUtils.js';

export const RECURRING_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'];
export const MATERIALIZE_CAP_PER_ROOT = 366;

/**
 * Advance a UTC-midnight date by one recurrence step.
 * Monthly/yearly clamp to the last day of the target month when needed.
 */
export function nextOccurrence(dateInput, frequency) {
  const d = normalizeDate(toCalendarDateString(dateInput));
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();

  if (frequency === 'daily') {
    return addUtcCalendarDays(d, 1);
  }
  if (frequency === 'weekly') {
    return addUtcCalendarDays(d, 7);
  }
  if (frequency === 'monthly') {
    const targetMonth = m + 1;
    const targetYear = y + Math.floor(targetMonth / 12);
    const month = ((targetMonth % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, month, Math.min(day, lastDay), 0, 0, 0, 0));
  }
  if (frequency === 'yearly') {
    const targetYear = y + 1;
    const lastDay = new Date(Date.UTC(targetYear, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, m, Math.min(day, lastDay), 0, 0, 0, 0));
  }
  throw new Error(`Unsupported frequency: ${frequency}`);
}

export function parseRecurringInput(raw, occurrenceDate) {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object') return { error: 'Recurring must be an object' };

  const frequency = raw.frequency;
  if (frequency == null || frequency === '' || frequency === 'none') {
    return { recurring: { frequency: null, endDate: null } };
  }
  if (!RECURRING_FREQUENCIES.includes(frequency)) {
    return { error: 'Frequency must be daily, weekly, monthly, or yearly' };
  }

  let endDate = null;
  if (raw.endDate != null && raw.endDate !== '') {
    endDate = normalizeDate(raw.endDate);
    const start = normalizeDate(occurrenceDate);
    if (endDate < start) {
      return { error: 'Recurring end date must be on or after the transaction date' };
    }
  }

  return { recurring: { frequency, endDate } };
}

/**
 * Materialize due occurrences for all recurring series roots belonging to userId.
 * @returns {Promise<number>} number of inserted child transactions
 */
export async function materializeRecurringTransactions(userId, { throughDate } = {}) {
  const through = normalizeDate(toCalendarDateString(throughDate || new Date()));

  const roots = await Transaction.find({
    userId,
    recurringSeriesId: null,
    'recurring.frequency': { $in: RECURRING_FREQUENCIES },
  }).lean();

  if (roots.length === 0) return 0;

  let inserted = 0;

  for (const root of roots) {
    const frequency = root.recurring?.frequency;
    if (!frequency) continue;

    const seriesEnd = root.recurring?.endDate
      ? normalizeDate(toCalendarDateString(root.recurring.endDate))
      : null;
    const limit = seriesEnd && seriesEnd < through ? seriesEnd : through;

    const children = await Transaction.find({
      userId,
      recurringSeriesId: root._id,
    })
      .select('date')
      .lean();

    const existingKeys = new Set([
      toCalendarDateString(root.date),
      ...children.map((c) => toCalendarDateString(c.date)),
    ]);

    let latest = normalizeDate(toCalendarDateString(root.date));
    for (const c of children) {
      const cd = normalizeDate(toCalendarDateString(c.date));
      if (cd > latest) latest = cd;
    }

    let cursor = latest;
    let createdForRoot = 0;

    while (createdForRoot < MATERIALIZE_CAP_PER_ROOT) {
      const next = nextOccurrence(cursor, frequency);
      if (next > limit) break;

      const key = toCalendarDateString(next);
      if (!existingKeys.has(key)) {
        await Transaction.create({
          userId,
          date: next,
          type: root.type,
          categoryId: root.categoryId,
          amount: root.amount,
          description: root.description || '',
          notes: root.notes || '',
          recurring: { frequency: null, endDate: null },
          recurringSeriesId: root._id,
          projectId: root.projectId || null,
        });
        existingKeys.add(key);
        inserted += 1;
        createdForRoot += 1;
      }
      cursor = next;
    }
  }

  return inserted;
}
