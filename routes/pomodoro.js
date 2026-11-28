import express from 'express';
import { body, query, param, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import PomodoroSession from '../models/PomodoroSession.js';
import Task from '../models/Task.js';
import { sendServerError } from '../utils/apiResponse.js';
import {
  addUtcCalendarDays,
  normalizeDate,
  resolveClientToday,
  toCalendarDateString,
} from '../utils/dateUtils.js';

const router = express.Router();
router.use(protect);

const LABEL_MAX = 200;

function dayRangeFromDateQuery(dateQuery) {
  const start = normalizeDate(toCalendarDateString(dateQuery));
  const endExclusive = addUtcCalendarDays(start, 1);
  return { start, endExclusive };
}

// GET /api/pomodoro/sessions
router.get(
  '/sessions',
  [
    query('date').optional().isISO8601().withMessage('date must be YYYY-MM-DD'),
    query('from').optional().isISO8601(),
    query('to').optional().isISO8601(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const filter = { userId: req.user._id };

      if (req.query.date) {
        const { start, endExclusive } = dayRangeFromDateQuery(req.query.date);
        filter.completedAt = { $gte: start, $lt: endExclusive };
      } else if (req.query.from || req.query.to) {
        filter.completedAt = {};
        if (req.query.from) {
          filter.completedAt.$gte = normalizeDate(req.query.from);
        }
        if (req.query.to) {
          const { endExclusive } = dayRangeFromDateQuery(req.query.to);
          filter.completedAt.$lt = endExclusive;
        }
      } else {
        const today = resolveClientToday(req.query.clientToday);
        const { start, endExclusive } = dayRangeFromDateQuery(today);
        filter.completedAt = { $gte: start, $lt: endExclusive };
      }

      const sessions = await PomodoroSession.find(filter)
        .populate('taskId', 'title completed projectId')
        .sort({ completedAt: -1 })
        .lean();

      res.json(sessions);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// POST /api/pomodoro/sessions
router.post(
  '/sessions',
  [
    body('durationMinutes')
      .isInt({ min: 1, max: 60 })
      .withMessage('durationMinutes must be an integer from 1 to 60'),
    body('label')
      .optional()
      .trim()
      .isLength({ max: LABEL_MAX })
      .withMessage(`label must be at most ${LABEL_MAX} characters`),
    body('taskId').optional({ nullable: true }).isMongoId().withMessage('Invalid taskId'),
    body('completedAt').optional().isISO8601().withMessage('completedAt must be a valid date'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const durationMinutes = parseInt(req.body.durationMinutes, 10);
      const label = typeof req.body.label === 'string' ? req.body.label.trim() : '';
      const completedAt = req.body.completedAt ? new Date(req.body.completedAt) : new Date();

      let taskId = null;
      let projectId = null;

      if (req.body.taskId) {
        const task = await Task.findOne({ _id: req.body.taskId, userId: req.user._id }).lean();
        if (!task) {
          return res.status(404).json({ message: 'Task not found' });
        }
        taskId = task._id;
        projectId = task.projectId || null;
      }

      const session = await PomodoroSession.create({
        userId: req.user._id,
        completedAt,
        durationMinutes,
        label,
        taskId,
        projectId,
      });

      const populated = await PomodoroSession.findById(session._id)
        .populate('taskId', 'title completed projectId')
        .lean();

      res.status(201).json(populated);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// DELETE /api/pomodoro/sessions/:id
router.delete(
  '/sessions/:id',
  [param('id').isMongoId().withMessage('Invalid session id')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const session = await PomodoroSession.findOneAndDelete({
        _id: req.params.id,
        userId: req.user._id,
      });
      if (!session) return res.status(404).json({ message: 'Session not found' });
      res.status(204).send();
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

export default router;
