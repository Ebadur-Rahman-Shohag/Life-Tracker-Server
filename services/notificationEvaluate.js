import mongoose from 'mongoose';
import Notification from '../models/Notification.js';
import PrayerEntry, { PRAYER_TYPES } from '../models/PrayerEntry.js';
import Task from '../models/Task.js';
import Habit from '../models/Habit.js';
import HabitEntry from '../models/HabitEntry.js';
import BudgetCategory from '../models/BudgetCategory.js';
import Transaction from '../models/Transaction.js';
import { normalizePreferences, PRAYER_TIME_KEYS } from '../utils/userPreferences.js';
import { normalizeDate } from '../utils/dateUtils.js';
import { materializeRecurringTransactions } from '../utils/recurringBudget.js';
import {
  getZonedParts,
  hmToMinutes,
  monthBoundsFromParts,
  monthKeyFromParts,
} from '../utils/zonedTime.js';

const HABIT_SUCCESS_THRESHOLD = 75;
const PRAYER_LABELS = {
  fajr: 'Fajr',
  zuhr: 'Zuhr',
  asr: 'Asr',
  maghrib: 'Maghrib',
  isha: 'Isha',
};

function candidatesEnabled(prefs) {
  const n = prefs.notificationPrefs;
  return (
    prefs.prayerPrefs.reminderEnabled ||
    n.tasks.enabled ||
    n.habits.enabled ||
    n.budget.enabled
  );
}

async function upsertCandidate(userId, candidate) {
  const existing = await Notification.findOne({
    userId,
    dedupeKey: candidate.dedupeKey,
  }).lean();
  if (existing) {
    return { created: false, doc: existing };
  }
  try {
    const doc = await Notification.create({
      userId,
      type: candidate.type,
      title: candidate.title,
      body: candidate.body || '',
      href: candidate.href || '',
      dedupeKey: candidate.dedupeKey,
      status: 'unread',
      meta: candidate.meta,
    });
    return { created: true, doc: doc.toObject() };
  } catch (err) {
    if (err?.code === 11000) {
      const again = await Notification.findOne({
        userId,
        dedupeKey: candidate.dedupeKey,
      }).lean();
      return { created: false, doc: again };
    }
    throw err;
  }
}

async function buildPrayerCandidates(userId, prefs, parts) {
  if (!prefs.prayerPrefs.reminderEnabled) return [];

  const times = prefs.prayerPrefs.times || {};
  let offsets = prefs.prayerPrefs.reminderOffsetsMinutes || [];
  if (!offsets.length) offsets = [0];

  const dayStart = normalizeDate(parts.dateStr);
  const prayed = await PrayerEntry.find({
    userId,
    date: dayStart,
    prayed: true,
  })
    .select('prayerType')
    .lean();
  const prayedSet = new Set(prayed.map((p) => p.prayerType));

  const out = [];
  for (const type of PRAYER_TIME_KEYS) {
    if (!PRAYER_TYPES.includes(type)) continue;
    const hm = times[type];
    const prayerMins = hmToMinutes(hm);
    if (prayerMins == null) continue;
    if (prayedSet.has(type)) continue;

    for (const offset of offsets) {
      const fireAt = prayerMins - offset;
      if (parts.minutesOfDay < fireAt) continue;
      const label = PRAYER_LABELS[type] || type;
      out.push({
        type: 'prayer',
        dedupeKey: `prayer:${parts.dateStr}:${type}:${offset}`,
        title: offset > 0 ? `${label} in ${offset} min` : `Time for ${label}`,
        body:
          offset > 0
            ? `${label} is scheduled at ${hm}. Mark it when done.`
            : `${label} reminder — open Prayer Tracker to check off.`,
        href: '/prayers',
        meta: { prayerType: type, offset, date: parts.dateStr },
      });
    }
  }
  return out;
}

async function buildTaskCandidates(userId, prefs, parts) {
  const channel = prefs.notificationPrefs.tasks;
  if (!channel.enabled) return [];
  const at = hmToMinutes(channel.time);
  if (at == null || parts.minutesOfDay < at) return [];

  const today = normalizeDate(parts.dateStr);
  const endOfToday = new Date(today);
  endOfToday.setUTCHours(23, 59, 59, 999);

  const tasks = await Task.find({
    userId,
    completed: false,
    dueDate: { $ne: null, $lte: endOfToday },
  })
    .select('title dueDate')
    .sort({ dueDate: 1 })
    .limit(20)
    .lean();

  if (!tasks.length) return [];

  const overdue = tasks.filter((t) => normalizeDate(t.dueDate) < today);
  const dueToday = tasks.filter((t) => normalizeDate(t.dueDate).getTime() === today.getTime());
  const partsBody = [];
  if (overdue.length) partsBody.push(`${overdue.length} overdue`);
  if (dueToday.length) partsBody.push(`${dueToday.length} due today`);
  const sample = tasks
    .slice(0, 3)
    .map((t) => t.title)
    .join(', ');

  return [
    {
      type: 'task',
      dedupeKey: `task:${parts.dateStr}:due-summary`,
      title: 'Tasks need attention',
      body: `${partsBody.join(' · ')}${sample ? `: ${sample}` : ''}`,
      href: '/tasks',
      meta: { count: tasks.length, date: parts.dateStr },
    },
  ];
}

async function buildHabitCandidates(userId, prefs, parts) {
  const channel = prefs.notificationPrefs.habits;
  if (!channel.enabled) return [];
  const at = hmToMinutes(channel.time);
  if (at == null || parts.minutesOfDay < at) return [];

  const habits = await Habit.find({ userId, isActive: true }).select('_id').lean();
  if (!habits.length) return [];

  const dayStart = normalizeDate(parts.dateStr);
  const completed = await HabitEntry.countDocuments({
    userId,
    date: dayStart,
    completed: true,
    habitId: { $in: habits.map((h) => h._id) },
  });
  const percent = Math.round((completed / habits.length) * 100);
  if (percent >= HABIT_SUCCESS_THRESHOLD) return [];

  return [
    {
      type: 'habit',
      dedupeKey: `habit:${parts.dateStr}:nudge`,
      title: 'Habit check-in',
      body: `You’re at ${percent}% today (need ${HABIT_SUCCESS_THRESHOLD}%+). Keep the streak going.`,
      href: '/habits',
      meta: { percent, date: parts.dateStr },
    },
  ];
}

async function buildBudgetCandidates(userId, prefs, parts) {
  const channel = prefs.notificationPrefs.budget;
  if (!channel.enabled) return [];

  const threshold = channel.thresholdPercent || 80;
  const { start, end } = monthBoundsFromParts(parts);
  const monthStart = normalizeDate(start);
  const monthEnd = normalizeDate(end);
  const today = normalizeDate(parts.dateStr);

  await materializeRecurringTransactions(userId, {
    throughDate: today < monthEnd ? today : monthEnd,
  });

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const categoryCollection = BudgetCategory.collection.name;

  const rows = await Transaction.aggregate([
    {
      $match: {
        userId: userObjectId,
        type: 'expense',
        date: { $gte: monthStart, $lte: monthEnd },
      },
    },
    {
      $lookup: {
        from: categoryCollection,
        localField: 'categoryId',
        foreignField: '_id',
        as: 'category',
      },
    },
    { $unwind: '$category' },
    { $match: { 'category.isActive': { $ne: false } } },
    {
      $group: {
        _id: '$categoryId',
        name: { $first: '$category.name' },
        budgetLimit: { $first: '$category.budgetLimit' },
        total: { $sum: '$amount' },
      },
    },
  ]);

  const yyyymm = monthKeyFromParts(parts);
  const out = [];
  for (const row of rows) {
    if (!row.budgetLimit || row.budgetLimit <= 0) continue;
    const percentage = Math.round((row.total / row.budgetLimit) * 100);
    const catId = String(row._id);
    const name = row.name || 'Category';

    if (percentage >= 100) {
      out.push({
        type: 'budget',
        dedupeKey: `budget:${yyyymm}:${catId}:100`,
        title: `${name} over budget`,
        body: `${name} is at ${percentage}% of its monthly limit.`,
        href: '/budget',
        meta: { categoryId: catId, percentage, level: 100, month: yyyymm },
      });
    } else if (percentage >= threshold) {
      out.push({
        type: 'budget',
        dedupeKey: `budget:${yyyymm}:${catId}:${threshold}`,
        title: `${name} nearing budget`,
        body: `${name} is at ${percentage}% of its monthly limit (≥${threshold}%).`,
        href: '/budget',
        meta: { categoryId: catId, percentage, level: threshold, month: yyyymm },
      });
    }
  }
  return out;
}

/**
 * Evaluate reminder rules for a user and upsert due notifications.
 * @returns {{ created: object[], notifications: object[], skipped: string|null }}
 */
export async function evaluateNotificationsForUser(user, now = new Date()) {
  const prefs = normalizePreferences(user.preferences || {});
  if (!candidatesEnabled(prefs)) {
    return { created: [], notifications: [], skipped: 'no_channels' };
  }

  const tz = prefs.timezone || 'UTC';
  const parts = getZonedParts(now, tz);
  if (!parts) {
    return { created: [], notifications: [], skipped: 'bad_timezone' };
  }

  const userId = user._id;
  const candidates = [
    ...(await buildPrayerCandidates(userId, prefs, parts)),
    ...(await buildTaskCandidates(userId, prefs, parts)),
    ...(await buildHabitCandidates(userId, prefs, parts)),
    ...(await buildBudgetCandidates(userId, prefs, parts)),
  ];

  const created = [];
  const notifications = [];
  for (const c of candidates) {
    const { created: wasCreated, doc } = await upsertCandidate(userId, c);
    if (doc) {
      notifications.push(doc);
      if (wasCreated) created.push(doc);
    }
  }

  return { created, notifications, skipped: null };
}
