import Habit from '../models/Habit.js';
import HabitEntry from '../models/HabitEntry.js';
import PrayerEntry, { PRAYER_TYPES } from '../models/PrayerEntry.js';
import PomodoroSession from '../models/PomodoroSession.js';
import JournalEntry from '../models/JournalEntry.js';
import { getBudgetDashboardTotals } from '../utils/budgetTotals.js';
import { getTodayTaskCounts } from '../utils/todayTasks.js';
import { buildEntriesByDate } from '../utils/streakUtils.js';
import {
  addUtcCalendarDays,
  getDatesBetween,
  getDayEnd,
  normalizeDate,
  toCalendarDateString,
  toDateKey,
} from '../utils/dateUtils.js';

export const INSIGHTS_MAX_DAYS = 93;
const TOTAL_DAILY_PRAYERS = PRAYER_TYPES.length;

/**
 * Aggregate habits/prayers/tasks/pomodoro/budget/journal for an inclusive day range.
 */
export async function getInsights(userId, fromInput, toInput) {
  const from = normalizeDate(toCalendarDateString(fromInput));
  const to = normalizeDate(toCalendarDateString(toInput));
  if (to < from) {
    const err = new Error('to must be on or after from');
    err.status = 400;
    throw err;
  }

  const daySpan =
    Math.round((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (daySpan > INSIGHTS_MAX_DAYS) {
    const err = new Error(`Range cannot exceed ${INSIGHTS_MAX_DAYS} days`);
    err.status = 400;
    throw err;
  }

  const dates = getDatesBetween(from, to);
  const endExclusive = addUtcCalendarDays(to, 1);
  const endInclusive = getDayEnd(to);

  const [habits, habitEntries, prayerEntries, pomodoroSessions, journalEntries, budget, taskCounts] =
    await Promise.all([
      Habit.find({ userId, isActive: true }).select('_id').lean(),
      HabitEntry.find({
        userId,
        date: { $gte: from, $lte: endInclusive },
        completed: true,
      }).lean(),
      PrayerEntry.find({
        userId,
        date: { $gte: from, $lte: endInclusive },
        prayed: true,
      }).lean(),
      PomodoroSession.find({
        userId,
        completedAt: { $gte: from, $lt: endExclusive },
      })
        .select('completedAt durationMinutes')
        .lean(),
      JournalEntry.find({
        userId,
        date: { $gte: from, $lt: endExclusive },
      })
        .select('date searchText blocks')
        .lean(),
      getBudgetDashboardTotals(userId, from, to),
      Promise.all(dates.map((date) => getTodayTaskCounts(userId, date))),
    ]);

  const activeHabitCount = habits.length;
  const habitIds = new Set(habits.map((h) => h._id.toString()));
  const habitsByDate = buildEntriesByDate(
    habitEntries.filter((e) => habitIds.has(e.habitId.toString())),
    (e) => e.habitId.toString()
  );
  const prayersByDate = buildEntriesByDate(prayerEntries, (e) => e.prayerType);

  const pomoByDate = new Map();
  for (const s of pomodoroSessions) {
    const key = toDateKey(normalizeDate(toCalendarDateString(s.completedAt)));
    const cur = pomoByDate.get(key) || { sessions: 0, minutes: 0 };
    cur.sessions += 1;
    cur.minutes += Number(s.durationMinutes) || 0;
    pomoByDate.set(key, cur);
  }

  const journalByDate = new Map();
  for (const e of journalEntries) {
    const key = toDateKey(e.date);
    const written =
      (typeof e.searchText === 'string' && e.searchText.trim().length > 0) ||
      false;
    journalByDate.set(key, written);
  }

  let habitPercentSum = 0;
  let prayerPercentSum = 0;
  let tasksCompleted = 0;
  let tasksTotal = 0;
  let pomodoroSessionsTotal = 0;
  let pomodoroMinutes = 0;
  let journalDaysWritten = 0;

  const days = dates.map((date, i) => {
    const key = toDateKey(date);
    const habitsDone = habitsByDate.get(key)?.size || 0;
    const habitsPercent =
      activeHabitCount > 0 ? Math.round((habitsDone / activeHabitCount) * 100) : 0;
    const prayersCompleted = prayersByDate.get(key)?.size || 0;
    const { todayCompleted, todayTotal } = taskCounts[i];
    const pomo = pomoByDate.get(key) || { sessions: 0, minutes: 0 };
    const journalWritten = journalByDate.get(key) === true;

    habitPercentSum += habitsPercent;
    prayerPercentSum += Math.round((prayersCompleted / TOTAL_DAILY_PRAYERS) * 100);
    tasksCompleted += todayCompleted;
    tasksTotal += todayTotal;
    pomodoroSessionsTotal += pomo.sessions;
    pomodoroMinutes += pomo.minutes;
    if (journalWritten) journalDaysWritten += 1;

    return {
      date: toCalendarDateString(date),
      habitsPercent,
      prayersCompleted,
      tasksCompleted: todayCompleted,
      tasksTotal: todayTotal,
      pomodoroMinutes: pomo.minutes,
      journalWritten,
    };
  });

  const n = dates.length || 1;

  return {
    from: toCalendarDateString(from),
    to: toCalendarDateString(to),
    summary: {
      habitAvgPercent: Math.round(habitPercentSum / n),
      prayerAvgPercent: Math.round(prayerPercentSum / n),
      tasksCompleted,
      tasksTotal,
      pomodoroSessions: pomodoroSessionsTotal,
      pomodoroMinutes,
      budgetIncome: budget.totalIncome || 0,
      budgetExpenses: budget.totalExpenses || 0,
      journalDaysWritten,
    },
    days,
  };
}
