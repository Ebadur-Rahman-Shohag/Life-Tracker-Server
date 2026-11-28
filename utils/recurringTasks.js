import { normalizeDate, toCalendarDateString, resolveClientToday } from './dateUtils.js';

/** Calendar weekday 0=Sun … 6=Sat for a YYYY-MM-DD / UTC-midnight date. */
export function calendarWeekday(dateInput) {
  const d = normalizeDate(toCalendarDateString(dateInput));
  return d.getUTCDay();
}

/** Weekday for a weekly task: stored field, or legacy createdAt calendar day. */
export function weeklyWeekdayForTask(task) {
  const stored = task?.recurrenceWeekday;
  if (typeof stored === 'number' && stored >= 0 && stored <= 6) {
    return stored;
  }
  if (task?.createdAt) {
    return calendarWeekday(task.createdAt);
  }
  return null;
}

export function taskOccursOnDate(task, dateInput) {
  const rule = task?.recurrenceRule;
  if (!rule) return false;
  // Recurring tasks must not appear on calendar days before they were created.
  if (task.createdAt) {
    try {
      const createdDay = toCalendarDateString(task.createdAt);
      const queryDay = toCalendarDateString(dateInput);
      if (queryDay < createdDay) return false;
    } catch {
      // Invalid dates: fall through to recurrence matching.
    }
  }
  const day = calendarWeekday(dateInput);
  if (rule === 'daily') return true;
  if (rule === 'weekdays') return day >= 1 && day <= 5;
  if (rule === 'weekly') {
    const wd = weeklyWeekdayForTask(task);
    return wd !== null && wd === day;
  }
  return false;
}

/** Broad fetch of recurring tasks; callers filter with filterRecurringForDate. */
export function recurringCandidateFilter(userId) {
  return {
    userId,
    projectId: null,
    recurrenceRule: { $in: ['daily', 'weekly', 'weekdays'] },
  };
}

export function filterRecurringForDate(tasks, dateInput) {
  return (tasks || []).filter((t) => taskOccursOnDate(t, dateInput));
}

/**
 * Weekday to store for a new/updated weekly task.
 * Prefer explicit date (viewed day); else client/server today.
 */
export function resolveWeeklyWeekday({ date, todayQuery } = {}) {
  if (date) return calendarWeekday(date);
  return calendarWeekday(resolveClientToday(todayQuery));
}
