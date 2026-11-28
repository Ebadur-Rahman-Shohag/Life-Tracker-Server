import express from 'express';
import { body, query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import Task from '../models/Task.js';
import Project from '../models/Project.js';
import TaskCompletion from '../models/TaskCompletion.js';
import {
  recurringCandidateFilter,
  filterRecurringForDate,
  resolveWeeklyWeekday,
} from '../utils/recurringTasks.js';
import { toCalendarDateString } from '../utils/dateUtils.js';

const router = express.Router();
router.use(protect);

function getTaskScopeKey(task) {
  if (task.projectId) return `project:${task.projectId.toString()}`;
  if (task.recurrenceRule) return 'recurring';
  if (task.date) {
    const day = new Date(task.date);
    day.setHours(0, 0, 0, 0);
    return `date:${day.toISOString()}`;
  }
  return 'unknown';
}

/** Calendar day key for one-off tasks (YYYY-MM-DD). */
function oneOffDayKey(task) {
  if (!task?.date || task.recurrenceRule) return null;
  try {
    return toCalendarDateString(task.date);
  } catch {
    return null;
  }
}

/**
 * True when tasks may share one order list:
 * - all same project, or
 * - all non-project and (same single scope, or day list: recurring + one-offs on one calendar day).
 */
function isValidReorderScope(tasks) {
  if (!tasks.length) return true;

  const projectIds = new Set(
    tasks.filter((t) => t.projectId).map((t) => t.projectId.toString())
  );
  const hasProject = projectIds.size > 0;
  const hasNonProject = tasks.some((t) => !t.projectId);

  if (hasProject && hasNonProject) return false;
  if (projectIds.size > 1) return false;
  if (hasProject && projectIds.size === 1) return true;

  // Non-project: classic single scope, or mixed day list.
  const scopeKeys = new Set(tasks.map(getTaskScopeKey));
  if (scopeKeys.has('unknown')) return false;
  if (scopeKeys.size <= 1) return true;

  // Day list: only `recurring` + one `date:…` key (all one-offs same day).
  const nonRecurring = tasks.filter((t) => !t.recurrenceRule);
  if (nonRecurring.length === 0) return true;
  if (nonRecurring.some((t) => t.projectId)) return false;

  const dayKeys = new Set(nonRecurring.map(oneOffDayKey));
  if (dayKeys.has(null) || dayKeys.size !== 1) return false;

  // Remaining tasks must be recurring (no other scopes).
  return tasks.every((t) => t.recurrenceRule || oneOffDayKey(t) !== null);
}

router.get(
  '/',
  [
    query('date').optional().isISO8601(),
    query('projectId').optional().isMongoId(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const filter = { userId: req.user._id };
    if (req.query.projectId) {
      const exists = await Project.exists({ _id: req.query.projectId, userId: req.user._id });
      if (!exists) return res.status(404).json({ message: 'Project not found' });
      filter.projectId = req.query.projectId;
      const tasks = await Task.find(filter).sort({ order: 1, createdAt: 1 }).lean();
      return res.json(tasks);
    }

    if (req.query.date) {
      const d = new Date(req.query.date);
      d.setHours(0, 0, 0, 0);
      const end = new Date(d);
      end.setDate(end.getDate() + 1);

      const oneOffFilter = {
        ...filter,
        date: { $gte: d, $lt: end },
        $or: [{ recurrenceRule: null }, { recurrenceRule: { $exists: false } }],
      };

      const [oneOffTasks, recurringCandidates] = await Promise.all([
        Task.find(oneOffFilter).sort({ order: 1, createdAt: 1 }).lean(),
        Task.find(recurringCandidateFilter(req.user._id)).sort({ order: 1, createdAt: 1 }).lean(),
      ]);
      const matchingRecurring = filterRecurringForDate(recurringCandidates, d);

      const recurringIds = matchingRecurring.map((t) => t._id);
      let completions = [];
      if (recurringIds.length > 0) {
        completions = await TaskCompletion.find({
          userId: req.user._id,
          taskId: { $in: recurringIds },
          date: { $gte: d, $lt: end },
        }).lean();
      }

      const completedSet = new Set(completions.map((c) => c.taskId.toString()));
      const recurringWithCompleted = matchingRecurring.map((t) => ({
        ...t,
        completed: completedSet.has(t._id.toString()),
        completedForToday: completedSet.has(t._id.toString()),
      }));

      const result = [...oneOffTasks, ...recurringWithCompleted].sort(
        (a, b) => (a.order || 0) - (b.order || 0) || new Date(a.createdAt) - new Date(b.createdAt)
      );
      return res.json(result);
    }

    const tasks = await Task.find(filter).sort({ order: 1, createdAt: 1 }).lean();
    res.json(tasks);
  }
);

router.put('/reorder', async (req, res) => {
  try {
    const { taskIds } = req.body;
    if (!Array.isArray(taskIds)) {
      return res.status(400).json({ message: 'taskIds must be an array' });
    }
    if (taskIds.length === 0) {
      return res.json({ ok: true });
    }

    const tasks = await Task.find({ _id: { $in: taskIds }, userId: req.user._id }).lean();
    if (tasks.length !== taskIds.length) {
      return res.status(400).json({ message: 'One or more tasks not found' });
    }

    if (!isValidReorderScope(tasks)) {
      return res.status(400).json({ message: 'All tasks must belong to the same ordering scope' });
    }

    const bulkOps = taskIds.map((id, index) => ({
      updateOne: {
        filter: { _id: id, userId: req.user._id },
        update: { order: index },
      },
    }));

    await Task.bulkWrite(bulkOps);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

router.post(
  '/',
  [
    body('title')
      .trim()
      .notEmpty()
      .withMessage('Title is required')
      .isLength({ max: 200 })
      .withMessage('Title must be at most 200 characters'),
    body('completed').optional().isBoolean(),
    body('date').optional().isISO8601(),
    body('projectId').optional().isMongoId(),
    body('dueDate').optional().isISO8601(),
    body('priority').optional().isIn(['low', 'medium', 'high']),
    body('notes').optional().trim(),
    body('recurrenceRule').optional().isIn(['daily', 'weekly', 'weekdays']),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { title, completed, date, projectId, dueDate, priority, notes, recurrenceRule } = req.body;
    if (projectId) {
      const project = await Project.findOne({ _id: projectId, userId: req.user._id });
      if (!project) return res.status(404).json({ message: 'Project not found' });
    }
    if (date && projectId && !recurrenceRule) {
      return res.status(400).json({ message: 'Task cannot have both date and projectId' });
    }
    if (!date && !projectId && !recurrenceRule) {
      return res.status(400).json({ message: 'Task must have date (daily), projectId (project), or recurrenceRule (recurring)' });
    }
    if (recurrenceRule && projectId) return res.status(400).json({ message: 'Recurring tasks cannot belong to a project' });

    // Recurring tasks have no one-off date; optional `date` only anchors weekly weekday.
    let dayStart = undefined;
    let recurrenceWeekday = undefined;
    if (recurrenceRule === 'weekly') {
      recurrenceWeekday = resolveWeeklyWeekday({
        date,
        todayQuery: req.body.today || req.query.today,
      });
    } else if (date && !recurrenceRule) {
      dayStart = new Date(date);
      dayStart.setHours(0, 0, 0, 0);
    }

    let nextOrder = 0;
    if (projectId) {
      const maxOrderTask = await Task.findOne({ userId: req.user._id, projectId })
        .sort({ order: -1 })
        .lean();
      nextOrder = maxOrderTask ? (maxOrderTask.order ?? 0) + 1 : 0;
    } else {
      // Day list merges one-offs for the anchor day with all recurring tasks by order.
      // New one-off and recurring tasks append after that merged population.
      let anchor = dayStart;
      if (!anchor) {
        if (date) {
          anchor = new Date(date);
          anchor.setHours(0, 0, 0, 0);
        } else {
          anchor = new Date();
          anchor.setHours(0, 0, 0, 0);
        }
      }
      const dayEnd = new Date(anchor);
      dayEnd.setDate(dayEnd.getDate() + 1);
      const maxOrderTask = await Task.findOne({
        userId: req.user._id,
        projectId: null,
        $or: [
          { recurrenceRule: { $in: ['daily', 'weekly', 'weekdays'] } },
          {
            date: { $gte: anchor, $lt: dayEnd },
            $or: [{ recurrenceRule: null }, { recurrenceRule: { $exists: false } }],
          },
        ],
      })
        .sort({ order: -1 })
        .lean();
      nextOrder = maxOrderTask ? (maxOrderTask.order ?? 0) + 1 : 0;
    }

    const task = await Task.create({
      userId: req.user._id,
      title: title.trim(),
      completed: recurrenceRule ? false : (completed ?? false),
      date: recurrenceRule ? undefined : dayStart,
      projectId: projectId || undefined,
      dueDate: dueDate ? new Date(dueDate) : undefined,
      order: nextOrder,
      priority: priority || 'medium',
      notes: notes || '',
      recurrenceRule: recurrenceRule || undefined,
      recurrenceWeekday: recurrenceRule === 'weekly' ? recurrenceWeekday : null,
    });
    res.status(201).json(task);
  }
);

router.post(
  '/:id/toggle',
  [body('date').optional().isISO8601()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const task = await Task.findOne({ _id: req.params.id, userId: req.user._id });
    if (!task) return res.status(404).json({ message: 'Task not found' });

    if (task.recurrenceRule) {
      if (!req.body.date) {
        return res.status(400).json({ message: 'date is required for recurring tasks' });
      }
      const dayStart = new Date(req.body.date);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);

      const existing = await TaskCompletion.exists({
        userId: req.user._id,
        taskId: task._id,
        date: { $gte: dayStart, $lt: dayEnd },
      });

      if (existing) {
        await TaskCompletion.deleteOne({ userId: req.user._id, taskId: task._id, date: dayStart });
      } else {
        await TaskCompletion.findOneAndUpdate(
          { userId: req.user._id, taskId: task._id, date: dayStart },
          { userId: req.user._id, taskId: task._id, date: dayStart },
          { upsert: true, new: true }
        );
      }

      const completed = await TaskCompletion.exists({
        userId: req.user._id,
        taskId: task._id,
        date: { $gte: dayStart, $lt: dayEnd },
      });
      return res.json({ ...task.toObject(), completed: !!completed, completedForToday: !!completed });
    }

    task.completed = !task.completed;
    await task.save();
    res.json(task);
  }
);

router.put(
  '/:id',
  [
    body('title')
      .optional()
      .trim()
      .notEmpty()
      .isLength({ max: 200 })
      .withMessage('Title must be at most 200 characters'),
    body('completed').optional().isBoolean(),
    body('dueDate').optional().isISO8601(),
    body('priority').optional().isIn(['low', 'medium', 'high']),
    body('notes').optional().trim(),
    body('date').optional().isISO8601(),
    body('recurrenceRule')
      .optional({ nullable: true })
      .custom((v) => v === '' || v === null || v === undefined || ['daily', 'weekly', 'weekdays'].includes(v))
      .withMessage('Invalid recurrenceRule'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const task = await Task.findOne({ _id: req.params.id, userId: req.user._id });
    if (!task) return res.status(404).json({ message: 'Task not found' });

    // Change recurrence in place (keep _id, order, TaskCompletion history).
    if (Object.prototype.hasOwnProperty.call(req.body, 'recurrenceRule')) {
      if (task.projectId) {
        return res.status(400).json({ message: 'Project tasks cannot become recurring' });
      }

      const raw = req.body.recurrenceRule;
      const nextRule = raw === '' || raw === null ? null : raw;
      const wasOneOff = !task.recurrenceRule;
      const wasOneOffCompleted = wasOneOff && task.completed === true;

      if (nextRule) {
        if (wasOneOffCompleted && req.body.date) {
          const dayStart = new Date(req.body.date);
          dayStart.setHours(0, 0, 0, 0);
          await TaskCompletion.findOneAndUpdate(
            { userId: req.user._id, taskId: task._id, date: dayStart },
            { userId: req.user._id, taskId: task._id, date: dayStart },
            { upsert: true, new: true }
          );
        }
        task.recurrenceRule = nextRule;
        task.date = null;
        task.completed = false;
        task.recurrenceWeekday =
          nextRule === 'weekly'
            ? resolveWeeklyWeekday({
                date: req.body.date,
                todayQuery: req.body.today || req.query.today,
              })
            : null;
      } else {
        if (!req.body.date) {
          return res.status(400).json({ message: 'date is required when clearing recurrence' });
        }
        const dayStart = new Date(req.body.date);
        dayStart.setHours(0, 0, 0, 0);
        const dayEnd = new Date(dayStart);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const hasCompletion = await TaskCompletion.exists({
          userId: req.user._id,
          taskId: task._id,
          date: { $gte: dayStart, $lt: dayEnd },
        });
        task.recurrenceRule = null;
        task.recurrenceWeekday = null;
        task.date = dayStart;
        task.completed = !!hasCompletion;
      }

      if (req.body.title !== undefined) task.title = req.body.title;
      if (req.body.priority !== undefined) task.priority = req.body.priority;
      if (req.body.notes !== undefined) task.notes = req.body.notes;
      if (req.body.dueDate !== undefined) {
        task.dueDate = req.body.dueDate ? new Date(req.body.dueDate) : undefined;
      }

      await task.save();

      if (task.recurrenceRule) {
        let completed = false;
        if (req.body.date) {
          const dayStart = new Date(req.body.date);
          dayStart.setHours(0, 0, 0, 0);
          const dayEnd = new Date(dayStart);
          dayEnd.setDate(dayEnd.getDate() + 1);
          completed = !!(await TaskCompletion.exists({
            userId: req.user._id,
            taskId: task._id,
            date: { $gte: dayStart, $lt: dayEnd },
          }));
        }
        return res.json({
          ...task.toObject(),
          completed,
          completedForToday: completed,
        });
      }
      return res.json(task);
    }

    if (task.recurrenceRule && req.body.completed !== undefined && req.body.date) {
      const dayStart = new Date(req.body.date);
      dayStart.setHours(0, 0, 0, 0);
      if (req.body.completed) {
        await TaskCompletion.findOneAndUpdate(
          { userId: req.user._id, taskId: task._id, date: dayStart },
          { userId: req.user._id, taskId: task._id, date: dayStart },
          { upsert: true, new: true }
        );
      } else {
        await TaskCompletion.deleteOne({ userId: req.user._id, taskId: task._id, date: dayStart });
      }
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);
      const completed = await TaskCompletion.exists({
        userId: req.user._id,
        taskId: task._id,
        date: { $gte: dayStart, $lt: dayEnd },
      });
      return res.json({ ...task.toObject(), completed: !!completed, completedForToday: !!completed });
    }
    if (req.body.title !== undefined) task.title = req.body.title;
    if (req.body.completed !== undefined) task.completed = req.body.completed;
    if (req.body.dueDate !== undefined) task.dueDate = req.body.dueDate ? new Date(req.body.dueDate) : undefined;
    if (req.body.priority !== undefined) task.priority = req.body.priority;
    if (req.body.notes !== undefined) task.notes = req.body.notes;
    await task.save();
    res.json(task);
  }
);

router.delete('/:id', async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, userId: req.user._id });
  if (!task) return res.status(404).json({ message: 'Task not found' });
  await Promise.all([
    Task.findByIdAndDelete(req.params.id),
    TaskCompletion.deleteMany({ userId: req.user._id, taskId: task._id }),
  ]);
  res.status(204).send();
});

export default router;
