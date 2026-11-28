import express from 'express';
import mongoose from 'mongoose';
import { body, query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import Habit from '../models/Habit.js';
import HabitEntry from '../models/HabitEntry.js';
import Streak from '../models/Streak.js';
import Note from '../models/Note.js';
import { sendServerError } from '../utils/apiResponse.js';
import { escapeRegexString } from '../utils/regex.js';
import {
  addUtcCalendarDays,
  getDatesBetween,
  normalizeDate,
  resolveClientToday,
  toDateKey,
} from '../utils/dateUtils.js';

const HABIT_NAME_MAX = 60;
const HABIT_ICON_MAX = 16;

function habitNameFilter(userId, name, excludeId = null) {
  const filter = {
    userId,
    isActive: true,
    name: { $regex: `^${escapeRegexString(name)}$`, $options: 'i' },
  };
  if (excludeId) filter._id = { $ne: excludeId };
  return filter;
}

const router = express.Router();
router.use(protect);

// Middleware to prevent caching for GET requests
router.use((req, res, next) => {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

// ============ HABITS CRUD ============

// GET /api/habits - List all habits for user
router.get('/', async (req, res) => {
  try {
    const filter = { userId: req.user._id };
    if (req.query.activeOnly === 'true') {
      filter.isActive = true;
    }
    const habits = await Habit.find(filter).sort({ order: 1, createdAt: 1 }).lean();
    res.json(habits);
  } catch (err) {
    sendServerError(res, err);
  }
});

// POST /api/habits - Create a new habit
router.post(
  '/',
  [
    body('name')
      .trim()
      .notEmpty()
      .withMessage('Name is required')
      .isLength({ max: HABIT_NAME_MAX })
      .withMessage(`Name must be at most ${HABIT_NAME_MAX} characters`),
    body('icon').optional().trim().isLength({ max: HABIT_ICON_MAX }),
    body('order').optional().isInt(),
    body('linkedNoteId').optional({ nullable: true }).custom((value) => {
      if (value === null || value === '' || value === undefined) return true;
      if (!mongoose.Types.ObjectId.isValid(value)) {
        throw new Error('Valid linkedNoteId is required');
      }
      return true;
    }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { name, icon, order } = req.body;
      const trimmedName = name.trim();

      const existing = await Habit.findOne(habitNameFilter(req.user._id, trimmedName));
      if (existing) {
        return res.status(400).json({ message: `A habit named "${trimmedName}" already exists` });
      }

      // Get max order if not provided
      let habitOrder = order;
      if (habitOrder === undefined) {
        const maxOrderHabit = await Habit.findOne({ userId: req.user._id }).sort({ order: -1 });
        habitOrder = maxOrderHabit ? maxOrderHabit.order + 1 : 0;
      }

      let linkedNoteId = null;
      if (req.body.linkedNoteId) {
        const note = await Note.findOne({
          _id: req.body.linkedNoteId,
          userId: req.user._id,
        }).lean();
        if (!note) {
          return res.status(404).json({ message: 'Note not found' });
        }
        linkedNoteId = note._id;
      }

      const habit = await Habit.create({
        userId: req.user._id,
        name: trimmedName,
        icon: icon || '✓',
        order: habitOrder,
        linkedNoteId,
      });
      res.status(201).json(habit);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// PUT /api/habits/reorder - Bulk reorder habits (MUST be before /:id)
router.put('/reorder', async (req, res) => {
  try {
    const { habitIds } = req.body;
    if (!Array.isArray(habitIds)) {
      return res.status(400).json({ message: 'habitIds must be an array' });
    }

    const bulkOps = habitIds.map((id, index) => ({
      updateOne: {
        filter: { _id: id, userId: req.user._id },
        update: { order: index },
      },
    }));

    await Habit.bulkWrite(bulkOps);
    const habits = await Habit.find({ userId: req.user._id }).sort({ order: 1 }).lean();
    res.json(habits);
  } catch (err) {
    sendServerError(res, err);
  }
});

// PUT /api/habits/:id - Update habit
router.put(
  '/:id',
  [
    body('name')
      .optional()
      .trim()
      .notEmpty()
      .isLength({ max: HABIT_NAME_MAX })
      .withMessage(`Name must be at most ${HABIT_NAME_MAX} characters`),
    body('icon').optional().trim().isLength({ max: HABIT_ICON_MAX }),
    body('order').optional().isInt(),
    body('isActive').optional().isBoolean(),
    body('linkedNoteId').optional({ nullable: true }).custom((value) => {
      if (value === null || value === '' || value === undefined) return true;
      if (!mongoose.Types.ObjectId.isValid(value)) {
        throw new Error('Valid linkedNoteId is required');
      }
      return true;
    }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const habit = await Habit.findOne({ _id: req.params.id, userId: req.user._id });
      if (!habit) return res.status(404).json({ message: 'Habit not found' });

      if (req.body.name !== undefined) {
        const trimmedName = String(req.body.name).trim();
        const clash = await Habit.findOne(habitNameFilter(req.user._id, trimmedName, req.params.id));
        if (clash) {
          return res.status(400).json({ message: `A habit named "${trimmedName}" already exists` });
        }
        habit.name = trimmedName;
      }
      if (req.body.icon !== undefined) habit.icon = req.body.icon;
      if (req.body.order !== undefined) habit.order = req.body.order;
      if (req.body.isActive !== undefined) habit.isActive = req.body.isActive;
      if (req.body.linkedNoteId !== undefined) {
        if (req.body.linkedNoteId === null || req.body.linkedNoteId === '') {
          habit.linkedNoteId = null;
        } else {
          const note = await Note.findOne({
            _id: req.body.linkedNoteId,
            userId: req.user._id,
          }).lean();
          if (!note) {
            return res.status(404).json({ message: 'Note not found' });
          }
          habit.linkedNoteId = note._id;
        }
      }

      await habit.save();
      res.json(habit);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// DELETE /api/habits/:id - Delete habit (and its entries)
router.delete('/:id', async (req, res) => {
  try {
    const habit = await Habit.findOne({ _id: req.params.id, userId: req.user._id });
    if (!habit) return res.status(404).json({ message: 'Habit not found' });

    // Delete all entries for this habit
    await HabitEntry.deleteMany({ habitId: req.params.id });
    await Habit.findByIdAndDelete(req.params.id);

    res.status(204).send();
  } catch (err) {
    sendServerError(res, err);
  }
});

// ============ HABIT ENTRIES ============

// GET /api/habits/entries - Get entries for date range
router.get(
  '/entries',
  [
    query('startDate').isISO8601().withMessage('startDate is required'),
    query('endDate').isISO8601().withMessage('endDate is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const startDate = normalizeDate(req.query.startDate);
      const endDate = normalizeDate(req.query.endDate);
      endDate.setHours(23, 59, 59, 999);

      const entries = await HabitEntry.find({
        userId: req.user._id,
        date: { $gte: startDate, $lte: endDate },
      }).lean();

      res.json(entries);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// POST /api/habits/entries/toggle - Set habit entry completed state for a date (idempotent)
router.post(
  '/entries/toggle',
  [
    body('habitId').isMongoId().withMessage('Valid habitId is required'),
    body('date').isISO8601().withMessage('Valid date is required'),
    body('completed').isBoolean().withMessage('completed must be a boolean'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { habitId, date, completed } = req.body;
      const normalizedDate = normalizeDate(date);

      // Verify habit belongs to user
      const habit = await Habit.findOne({ _id: habitId, userId: req.user._id });
      if (!habit) return res.status(404).json({ message: 'Habit not found' });

      if (completed) {
        try {
          const entry = await HabitEntry.findOneAndUpdate(
            { userId: req.user._id, habitId, date: normalizedDate },
            {
              $setOnInsert: {
                userId: req.user._id,
                habitId,
                date: normalizedDate,
                completed: true,
              },
            },
            { upsert: true, new: true }
          );
          res.json({ completed: true, habitId, date: normalizedDate, entry });
        } catch (err) {
          // Unique index race: treat duplicate as success
          if (err?.code === 11000) {
            const entry = await HabitEntry.findOne({
              userId: req.user._id,
              habitId,
              date: normalizedDate,
            });
            return res.json({ completed: true, habitId, date: normalizedDate, entry });
          }
          throw err;
        }
      } else {
        await HabitEntry.deleteOne({
          userId: req.user._id,
          habitId,
          date: normalizedDate,
        });
        res.json({ completed: false, habitId, date: normalizedDate });
      }
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// ============ STATS ============

// GET /api/habits/stats/daily - Get daily stats for a date range
router.get(
  '/stats/daily',
  [
    query('startDate').isISO8601().withMessage('startDate is required'),
    query('endDate').isISO8601().withMessage('endDate is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const startDate = normalizeDate(req.query.startDate);
      const endDate = normalizeDate(req.query.endDate);

      // Get all active habits
      const habits = await Habit.find({ userId: req.user._id, isActive: true }).sort({ order: 1 }).lean();
      const totalHabits = habits.length;

      if (totalHabits === 0) {
        return res.json({ days: [], habits: [] });
      }

      // Get entries for date range
      const endDateQuery = new Date(endDate);
      endDateQuery.setHours(23, 59, 59, 999);
      
      const entries = await HabitEntry.find({
        userId: req.user._id,
        date: { $gte: startDate, $lte: endDateQuery },
      }).lean();

      // Build entry lookup map
      const entryMap = new Map();
      entries.forEach((e) => {
        const key = `${e.habitId.toString()}_${toDateKey(e.date)}`;
        entryMap.set(key, e);
      });

      // Calculate daily stats
      const dates = getDatesBetween(startDate, endDate);
      const days = dates.map((date) => {
        const normalizedDate = normalizeDate(date);
        let completedCount = 0;
        const habitStatuses = {};

        habits.forEach((habit) => {
          const key = `${habit._id.toString()}_${normalizedDate.toISOString()}`;
          const completed = entryMap.has(key);
          habitStatuses[habit._id.toString()] = completed;
          if (completed) completedCount++;
        });

        const percentage = Math.round((completedCount / totalHabits) * 100);
        const isSuccessDay = percentage >= 75;

        return {
          date: normalizedDate,
          completedCount,
          totalHabits,
          percentage,
          isSuccessDay,
          habitStatuses,
        };
      });

      res.json({ days, habits });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// GET /api/habits/stats/monthly - Get monthly overview
router.get(
  '/stats/monthly',
  [query('year').isInt({ min: 2000, max: 2100 }).withMessage('Valid year is required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const year = parseInt(req.query.year);
      const habits = await Habit.find({ userId: req.user._id, isActive: true }).lean();
      const totalHabits = habits.length;

      if (totalHabits === 0) {
        return res.json({ months: Array(12).fill({ successDays: 0, totalDays: 0, percentage: 0 }) });
      }

      const months = [];
      const today = resolveClientToday(req.query.date);

      for (let month = 0; month < 12; month++) {
        const startDate = new Date(Date.UTC(year, month, 1));
        const endDate = new Date(Date.UTC(year, month + 1, 0)); // Last day of month (UTC)
        const effectiveEndDate = endDate > today ? today : endDate;

        if (startDate > today) {
          months.push({ month: month + 1, successDays: 0, totalDays: 0, percentage: 0 });
          continue;
        }

        const entries = await HabitEntry.find({
          userId: req.user._id,
          date: { $gte: startDate, $lte: effectiveEndDate },
        }).lean();

        const entriesByDate = new Map();
        entries.forEach((e) => {
          const dateKey = toDateKey(e.date);
          if (!entriesByDate.has(dateKey)) {
            entriesByDate.set(dateKey, new Set());
          }
          entriesByDate.get(dateKey).add(e.habitId.toString());
        });

        let successDays = 0;
        const dates = getDatesBetween(startDate, effectiveEndDate);

        dates.forEach((date) => {
          const dateKey = toDateKey(date);
          const completedHabits = entriesByDate.get(dateKey)?.size || 0;
          const percentage = (completedHabits / totalHabits) * 100;
          if (percentage >= 75) successDays++;
        });

        const totalDays = dates.length;
        const percentage = totalDays > 0 ? Math.round((successDays / totalDays) * 100) : 0;

        months.push({
          month: month + 1,
          successDays,
          totalDays,
          percentage,
        });
      }

      res.json({ year, months });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// GET /api/habits/stats/streak - Get current streak info
router.get('/stats/streak', async (req, res) => {
  try {
    const habits = await Habit.find({ userId: req.user._id, isActive: true }).lean();
    const totalHabits = habits.length;

    if (totalHabits === 0) {
      return res.json({ currentStreak: 0, longestStreak: 0, milestones: [] });
    }

    const today = resolveClientToday(req.query.date);
    const startDate = addUtcCalendarDays(today, -400);

    const entries = await HabitEntry.find({
      userId: req.user._id,
      date: { $gte: startDate },
    }).lean();

    const entriesByDate = new Map();
    entries.forEach((e) => {
      const dateKey = toDateKey(e.date);
      if (!entriesByDate.has(dateKey)) {
        entriesByDate.set(dateKey, new Set());
      }
      entriesByDate.get(dateKey).add(e.habitId.toString());
    });

    let currentStreak = 0;
    let longestStreak = 0;
    let tempStreak = 0;

    let checkDate = new Date(today);
    let streakBroken = false;

    for (let i = 0; i < 400; i++) {
      const dateKey = toDateKey(checkDate);
      const completedHabits = entriesByDate.get(dateKey)?.size || 0;
      const percentage = (completedHabits / totalHabits) * 100;
      const isSuccess = percentage >= 75;

      if (isSuccess) {
        tempStreak++;
        if (!streakBroken) {
          currentStreak++;
        }
      } else {
        streakBroken = true;
        if (tempStreak > longestStreak) {
          longestStreak = tempStreak;
        }
        tempStreak = 0;
      }

      checkDate = addUtcCalendarDays(checkDate, -1);
    }

    if (tempStreak > longestStreak) {
      longestStreak = tempStreak;
    }

    const HABIT_MILESTONE_DAYS = [30, 50, 75, 100, 150, 200, 250, 300, 365];
    const existing = await Streak.find({ userId: req.user._id }).lean();
    const existingSet = new Set(existing.map((m) => m.milestone));
    const missing = HABIT_MILESTONE_DAYS.filter(
      (m) => longestStreak >= m && !existingSet.has(m)
    );

    if (missing.length > 0) {
      const now = new Date();
      await Streak.bulkWrite(
        missing.map((milestone) => ({
          updateOne: {
            filter: { userId: req.user._id, milestone },
            update: {
              $setOnInsert: {
                userId: req.user._id,
                milestone,
                achievedAt: now,
                reward: '',
                notes: '',
              },
            },
            upsert: true,
          },
        }))
      );
    }

    const milestones = await Streak.find({ userId: req.user._id }).sort({ milestone: 1 }).lean();

    res.json({
      currentStreak,
      longestStreak,
      milestones,
    });
  } catch (err) {
    sendServerError(res, err);
  }
});

// GET /api/habits/stats/habit-streaks - Get per-habit streak info
router.get('/stats/habit-streaks', async (req, res) => {
  try {
    const habits = await Habit.find({ userId: req.user._id, isActive: true }).sort({ order: 1 }).lean();

    if (habits.length === 0) {
      return res.json({});
    }

    const today = resolveClientToday(req.query.date);
    const startDate = addUtcCalendarDays(today, -400);

    const entries = await HabitEntry.find({
      userId: req.user._id,
      date: { $gte: startDate },
    }).lean();

    const entriesByHabitAndDate = new Map();
    habits.forEach((habit) => {
      entriesByHabitAndDate.set(habit._id.toString(), new Set());
    });

    entries.forEach((e) => {
      const habitId = e.habitId.toString();
      const dateKey = toDateKey(e.date);
      if (entriesByHabitAndDate.has(habitId)) {
        entriesByHabitAndDate.get(habitId).add(dateKey);
      }
    });

    const habitStreaks = {};

    habits.forEach((habit) => {
      const habitId = habit._id.toString();
      const completedDates = entriesByHabitAndDate.get(habitId) || new Set();

      let currentStreak = 0;
      let longestStreak = 0;
      let tempStreak = 0;

      let checkDate = new Date(today);
      let streakBroken = false;

      for (let i = 0; i < 400; i++) {
        const dateKey = toDateKey(checkDate);
        const isCompleted = completedDates.has(dateKey);

        if (isCompleted) {
          tempStreak++;
          if (!streakBroken) {
            currentStreak++;
          }
        } else {
          streakBroken = true;
          if (tempStreak > longestStreak) {
            longestStreak = tempStreak;
          }
          tempStreak = 0;
        }

        checkDate = addUtcCalendarDays(checkDate, -1);
      }

      if (tempStreak > longestStreak) {
        longestStreak = tempStreak;
      }

      habitStreaks[habitId] = {
        currentStreak,
        longestStreak,
      };
    });

    res.json(habitStreaks);
  } catch (err) {
    sendServerError(res, err);
  }
});

// ============ STREAKS / MILESTONES ============

const REWARD_MAX = 200;
const NOTES_MAX = 1000;

// PUT /api/habits/streaks/:milestone - Update milestone reward/notes
router.put(
  '/streaks/:milestone',
  [
    body('reward')
      .optional()
      .trim()
      .isLength({ max: REWARD_MAX })
      .withMessage(`Reward must be at most ${REWARD_MAX} characters`),
    body('notes')
      .optional()
      .trim()
      .isLength({ max: NOTES_MAX })
      .withMessage(`Notes must be at most ${NOTES_MAX} characters`),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const milestone = parseInt(req.params.milestone, 10);
      const validMilestones = [30, 50, 75, 100, 150, 200, 250, 300, 365];

      if (!validMilestones.includes(milestone)) {
        return res.status(400).json({ message: 'Invalid milestone' });
      }

      const reward = req.body.reward !== undefined ? String(req.body.reward).trim() : '';
      const notes = req.body.notes !== undefined ? String(req.body.notes).trim() : '';

      const existing = await Streak.findOne({ userId: req.user._id, milestone });
      if (existing) {
        existing.reward = reward;
        existing.notes = notes;
        await existing.save();
        return res.json(existing);
      }

      const streak = await Streak.create({
        userId: req.user._id,
        milestone,
        achievedAt: new Date(),
        reward,
        notes,
      });

      res.json(streak);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

export default router;
