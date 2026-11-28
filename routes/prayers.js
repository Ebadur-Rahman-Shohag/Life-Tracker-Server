import express from 'express';
import { body, query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import PrayerEntry, { PRAYER_TYPES } from '../models/PrayerEntry.js';
import { sendServerError } from '../utils/apiResponse.js';
import {
  addUtcCalendarDays,
  getDatesBetween,
  normalizeDate,
  resolveClientToday,
  toDateKey,
} from '../utils/dateUtils.js';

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

// GET /api/prayers/entries - Get prayer entries for date range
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

      const entries = await PrayerEntry.find({
        userId: req.user._id,
        date: { $gte: startDate, $lte: endDate },
        prayed: true,
      }).lean();

      res.json(entries);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// POST /api/prayers/toggle - Set prayer prayed state for a date (idempotent)
router.post(
  '/toggle',
  [
    body('prayerType').isIn(PRAYER_TYPES).withMessage('Valid prayerType is required'),
    body('date').isISO8601().withMessage('Valid date is required'),
    body('prayed').isBoolean().withMessage('prayed must be a boolean'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { prayerType, date, prayed } = req.body;
      const normalizedDate = normalizeDate(date);

      if (prayed) {
        try {
          const entry = await PrayerEntry.findOneAndUpdate(
            { userId: req.user._id, date: normalizedDate, prayerType },
            {
              $set: { prayed: true },
              $setOnInsert: {
                userId: req.user._id,
                date: normalizedDate,
                prayerType,
              },
            },
            { upsert: true, new: true }
          );
          res.json({ prayed: true, prayerType, date: normalizedDate, entry });
        } catch (err) {
          if (err?.code === 11000) {
            const entry = await PrayerEntry.findOneAndUpdate(
              { userId: req.user._id, date: normalizedDate, prayerType },
              { $set: { prayed: true } },
              { new: true }
            );
            return res.json({ prayed: true, prayerType, date: normalizedDate, entry });
          }
          throw err;
        }
      } else {
        await PrayerEntry.deleteOne({
          userId: req.user._id,
          date: normalizedDate,
          prayerType,
        });
        res.json({ prayed: false, prayerType, date: normalizedDate });
      }
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// GET /api/prayers/stats/daily - Get daily stats for date range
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
      const endDateQuery = new Date(endDate);
      endDateQuery.setHours(23, 59, 59, 999);

      const entries = await PrayerEntry.find({
        userId: req.user._id,
        date: { $gte: startDate, $lte: endDateQuery },
        prayed: true,
      }).lean();

      const entriesByDate = new Map();
      entries.forEach((e) => {
        const dateKey = toDateKey(e.date);
        if (!entriesByDate.has(dateKey)) {
          entriesByDate.set(dateKey, new Set());
        }
        entriesByDate.get(dateKey).add(e.prayerType);
      });

      const dates = getDatesBetween(startDate, endDate);
      const days = dates.map((date) => {
        const dateKey = toDateKey(date);
        const prayed = entriesByDate.get(dateKey) || new Set();
        const prayerStatuses = {};
        PRAYER_TYPES.forEach((p) => {
          prayerStatuses[p] = prayed.has(p);
        });
        const completedCount = prayed.size;

        return {
          date: new Date(dateKey),
          completedCount,
          totalPrayers: 5,
          percentage: Math.round((completedCount / 5) * 100),
          isSuccessDay: completedCount === 5,
          prayerStatuses,
        };
      });

      res.json({ days });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// GET /api/prayers/stats/streak - Get streak info
router.get('/stats/streak', async (req, res) => {
  try {
    const today = resolveClientToday(req.query.date);
    const startDate = addUtcCalendarDays(today, -400);

    const entries = await PrayerEntry.find({
      userId: req.user._id,
      date: { $gte: startDate },
      prayed: true,
    }).lean();

    const entriesByDate = new Map();
    entries.forEach((e) => {
      const dateKey = toDateKey(e.date);
      if (!entriesByDate.has(dateKey)) {
        entriesByDate.set(dateKey, new Set());
      }
      entriesByDate.get(dateKey).add(e.prayerType);
    });

    let currentStreak = 0;
    let longestStreak = 0;
    let tempStreak = 0;

    let checkDate = new Date(today);
    let streakBroken = false;

    for (let i = 0; i < 400; i++) {
      const dateKey = toDateKey(checkDate);
      const prayed = entriesByDate.get(dateKey)?.size || 0;
      const isSuccess = prayed === 5;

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

    const MILESTONES = [7, 30, 50, 75, 100, 150, 200, 365];
    const milestones = MILESTONES.map((m) => ({
      days: m,
      achieved: longestStreak >= m,
    }));

    res.json({ currentStreak, longestStreak, milestones });
  } catch (err) {
    sendServerError(res, err);
  }
});

// GET /api/prayers/stats/monthly - Get monthly overview for a year
router.get(
  '/stats/monthly',
  [query('year').isInt({ min: 2000, max: 2100 }).withMessage('Valid year is required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const year = parseInt(req.query.year);
      const today = resolveClientToday(req.query.date);

      const yearStart = new Date(Date.UTC(year, 0, 1));
      const yearEnd = new Date(Date.UTC(year, 11, 31));
      const effectiveYearEnd = yearEnd > today ? today : yearEnd;

      const entriesByDate = new Map();
      if (yearStart <= today) {
        const entries = await PrayerEntry.find({
          userId: req.user._id,
          date: { $gte: yearStart, $lte: effectiveYearEnd },
          prayed: true,
        }).lean();

        entries.forEach((e) => {
          const dateKey = toDateKey(e.date);
          if (!entriesByDate.has(dateKey)) {
            entriesByDate.set(dateKey, new Set());
          }
          entriesByDate.get(dateKey).add(e.prayerType);
        });
      }

      const months = [];
      for (let month = 0; month < 12; month++) {
        const startDate = new Date(Date.UTC(year, month, 1));
        const endDate = new Date(Date.UTC(year, month + 1, 0));
        const effectiveEndDate = endDate > today ? today : endDate;

        if (startDate > today) {
          months.push({ month: month + 1, successDays: 0, totalDays: 0, percentage: 0 });
          continue;
        }

        let successDays = 0;
        const dates = getDatesBetween(startDate, effectiveEndDate);

        dates.forEach((date) => {
          const dateKey = toDateKey(date);
          const prayed = entriesByDate.get(dateKey)?.size || 0;
          if (prayed === 5) successDays++;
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

export default router;
