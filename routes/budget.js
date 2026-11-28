import express from 'express';
import mongoose from 'mongoose';
import { body, query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import BudgetCategory from '../models/BudgetCategory.js';
import Transaction from '../models/Transaction.js';
import Project from '../models/Project.js';
import { sendServerError } from '../utils/apiResponse.js';
import { seedDefaultBudgetCategories } from '../utils/seedBudgetCategories.js';
import { escapeRegexString } from '../utils/regex.js';
import {
  resolveClientToday,
  toCalendarDateString,
  normalizeDate as normalizeUtcDate,
} from '../utils/dateUtils.js';
import {
  materializeRecurringTransactions,
  parseRecurringInput,
} from '../utils/recurringBudget.js';

const router = express.Router();
router.use(protect);

const CATEGORY_NAME_MAX = 60;
const CATEGORY_ICON_MAX = 16;
const DESCRIPTION_MAX = 500;

function articleForType(type) {
  return type === 'income' ? 'An' : 'An';
}

function categoryDuplicateMessage(type, name) {
  return `${articleForType(type)} ${type} category with the name "${name}" already exists`;
}

/** Case-insensitive exact name match for active categories of a type. */
function categoryNameFilter(userId, type, name, excludeId = null) {
  const filter = {
    userId,
    type,
    isActive: true,
    name: { $regex: `^${escapeRegexString(name)}$`, $options: 'i' },
  };
  if (excludeId) filter._id = { $ne: excludeId };
  return filter;
}

function normalizeBudgetLimit(value, type) {
  if (type !== 'expense') return null;
  if (value === undefined) return undefined;
  if (value === null || value === '' || Number(value) <= 0) return null;
  return Number(value);
}

// Helper to normalize date to start of day (UTC)
function normalizeDate(date) {
  const d = new Date(date);
  // Use UTC methods to avoid timezone issues
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

// Helper to get start and end dates for period
function getPeriodDates(period) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let startDate, endDate;

  switch (period) {
    case 'week': {
      const dayOfWeek = today.getDay();
      const daysFromMonday = (dayOfWeek + 6) % 7;
      startDate = new Date(today);
      startDate.setDate(today.getDate() - daysFromMonday);
      endDate = new Date(startDate);
      endDate.setDate(startDate.getDate() + 6);
      endDate.setHours(23, 59, 59, 999);
      break;
    }
    case 'month':
      startDate = new Date(today.getFullYear(), today.getMonth(), 1);
      endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      endDate.setHours(23, 59, 59, 999);
      break;
    case 'year':
      startDate = new Date(today.getFullYear(), 0, 1);
      endDate = new Date(today.getFullYear(), 11, 31);
      endDate.setHours(23, 59, 59, 999);
      break;
    default:
      startDate = new Date(today.getFullYear(), today.getMonth(), 1);
      endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      endDate.setHours(23, 59, 59, 999);
  }

  return { startDate, endDate };
}

// ============ BUDGET CATEGORIES ============

// GET /api/budget/categories - Get all categories for user
router.get('/categories', async (req, res) => {
  try {
    const filter = { userId: req.user._id };
    if (req.query.type) {
      filter.type = req.query.type;
    }
    if (req.query.activeOnly === 'true') {
      filter.isActive = true;
    }
    let categories = await BudgetCategory.find(filter).sort({ type: 1, name: 1 }).lean();

    if (categories.length === 0 && req.query.activeOnly === 'true' && !req.query.type) {
      await seedDefaultBudgetCategories(req.user._id);
      categories = await BudgetCategory.find(filter).sort({ type: 1, name: 1 }).lean();
    }

    res.json(categories);
  } catch (err) {
    sendServerError(res, err);
  }
});

// POST /api/budget/categories - Create new category
router.post(
  '/categories',
  [
    body('name')
      .trim()
      .notEmpty()
      .withMessage('Name is required')
      .isLength({ max: CATEGORY_NAME_MAX })
      .withMessage(`Name must be at most ${CATEGORY_NAME_MAX} characters`),
    body('type').isIn(['expense', 'income']).withMessage('Type must be expense or income'),
    body('icon').optional().trim().isLength({ max: CATEGORY_ICON_MAX }),
    body('color').optional().trim(),
    body('budgetLimit').optional({ values: 'null' }).isFloat({ min: 0 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { name, type, icon, color, budgetLimit } = req.body;
      const trimmedName = name.trim();
      const nextIcon = icon || '';
      const nextColor = color || '#10b981';
      const nextBudgetLimit = normalizeBudgetLimit(budgetLimit, type) ?? null;

      const activeExisting = await BudgetCategory.findOne(
        categoryNameFilter(req.user._id, type, trimmedName)
      );

      if (activeExisting) {
        return res.status(400).json({
          message: categoryDuplicateMessage(type, trimmedName),
        });
      }

      // Reactivate soft-deleted category with the same name (case-insensitive)
      const inactiveExisting = await BudgetCategory.findOne({
        userId: req.user._id,
        type,
        isActive: false,
        name: { $regex: `^${escapeRegexString(trimmedName)}$`, $options: 'i' },
      });

      if (inactiveExisting) {
        inactiveExisting.isActive = true;
        inactiveExisting.name = trimmedName;
        inactiveExisting.icon = nextIcon;
        inactiveExisting.color = nextColor;
        inactiveExisting.budgetLimit = nextBudgetLimit;
        await inactiveExisting.save();
        return res.status(200).json(inactiveExisting);
      }

      const category = await BudgetCategory.create({
        userId: req.user._id,
        name: trimmedName,
        type,
        icon: nextIcon,
        color: nextColor,
        budgetLimit: nextBudgetLimit,
      });
      res.status(201).json(category);
    } catch (err) {
      if (err.code === 11000) {
        return res.status(400).json({
          message: categoryDuplicateMessage(req.body.type || 'expense', (req.body.name || '').trim()),
        });
      }
      sendServerError(res, err);
    }
  }
);

// PUT /api/budget/categories/:id - Update category
router.put(
  '/categories/:id',
  [
    body('name')
      .optional()
      .trim()
      .notEmpty()
      .isLength({ max: CATEGORY_NAME_MAX })
      .withMessage(`Name must be at most ${CATEGORY_NAME_MAX} characters`),
    body('icon').optional().trim().isLength({ max: CATEGORY_ICON_MAX }),
    body('color').optional().trim(),
    body('budgetLimit').optional({ values: 'null' }).custom((value) => {
      if (value === null || value === '') return true;
      const n = Number(value);
      if (Number.isNaN(n) || n < 0) throw new Error('budgetLimit must be a non-negative number');
      return true;
    }),
    body('isActive').optional().isBoolean(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const category = await BudgetCategory.findOne({ _id: req.params.id, userId: req.user._id });
      if (!category) return res.status(404).json({ message: 'Category not found' });

      if (req.body.name !== undefined) {
        const trimmedName = req.body.name.trim();
        const nameConflict = await BudgetCategory.findOne(
          categoryNameFilter(req.user._id, category.type, trimmedName, req.params.id)
        );
        if (nameConflict) {
          return res.status(400).json({
            message: categoryDuplicateMessage(category.type, trimmedName),
          });
        }
        category.name = trimmedName;
      }
      if (req.body.icon !== undefined) category.icon = req.body.icon;
      if (req.body.color !== undefined) category.color = req.body.color;
      if (req.body.budgetLimit !== undefined) {
        category.budgetLimit = normalizeBudgetLimit(req.body.budgetLimit, category.type);
      }
      if (req.body.isActive !== undefined) category.isActive = req.body.isActive;

      await category.save();
      res.json(category);
    } catch (err) {
      if (err.code === 11000) {
        return res.status(400).json({
          message: categoryDuplicateMessage('expense', (req.body.name || '').trim() || 'this name'),
        });
      }
      sendServerError(res, err);
    }
  }
);

// DELETE /api/budget/categories/:id - Delete category (soft delete)
router.delete('/categories/:id', async (req, res) => {
  try {
    const category = await BudgetCategory.findOne({ _id: req.params.id, userId: req.user._id });
    if (!category) return res.status(404).json({ message: 'Category not found' });

    // Soft delete by setting isActive to false
    category.isActive = false;
    await category.save();

    res.status(204).send();
  } catch (err) {
    sendServerError(res, err);
  }
});

// ============ TRANSACTIONS ============

// GET /api/budget/transactions - Get transactions with filters
router.get(
  '/transactions',
  [
    query('type').optional().isIn(['expense', 'income']),
    query('categoryId').optional().isMongoId(),
    query('projectId').optional().isMongoId(),
    query('from').optional().isISO8601(),
    query('to').optional().isISO8601(),
    query('limit').optional().isInt({ min: 1, max: 1000 }),
    query('skip').optional().isInt({ min: 0 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      // Materialize only through today (never into the future), even if the
      // requested range extends past today.
      const today = resolveClientToday(req.query.date);
      let throughDate = today;
      if (req.query.to) {
        const toDay = normalizeUtcDate(req.query.to);
        if (toDay < throughDate) throughDate = toDay;
      }
      await materializeRecurringTransactions(req.user._id, { throughDate });

      const filter = { userId: req.user._id };
      
      if (req.query.type) filter.type = req.query.type;
      if (req.query.categoryId) filter.categoryId = req.query.categoryId;
      if (req.query.projectId) filter.projectId = req.query.projectId;
      
      if (req.query.from || req.query.to) {
        filter.date = {};
        if (req.query.from) {
          const fromDate = normalizeDate(req.query.from);
          filter.date.$gte = fromDate;
        }
        if (req.query.to) {
          const toDate = normalizeDate(req.query.to);
          toDate.setHours(23, 59, 59, 999);
          filter.date.$lte = toDate;
        }
      }

      const limit = parseInt(req.query.limit) || 100;
      const skip = parseInt(req.query.skip) || 0;

      const transactions = await Transaction.find(filter)
        .populate('categoryId', 'name icon color type')
        .populate('projectId', 'name')
        .sort({ date: -1, createdAt: -1 })
        .limit(limit)
        .skip(skip)
        .lean();

      res.json(transactions);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// POST /api/budget/transactions - Create transaction
router.post(
  '/transactions',
  [
    body('date').isISO8601().withMessage('Valid date is required'),
    body('type').isIn(['expense', 'income']).withMessage('Type must be expense or income'),
    body('categoryId').isMongoId().withMessage('Valid categoryId is required'),
    body('amount')
      .isFloat({ gt: 0 })
      .withMessage('Amount must be greater than 0.'),
    body('description')
      .optional()
      .trim()
      .isLength({ max: DESCRIPTION_MAX })
      .withMessage(`Description must be at most ${DESCRIPTION_MAX} characters`),
    body('notes').optional().trim(),
    body('recurring').optional(),
    body('projectId').optional({ nullable: true }).custom((value) => {
      if (value === null || value === '' || value === undefined) return true;
      if (!mongoose.Types.ObjectId.isValid(value)) {
        throw new Error('Valid projectId is required');
      }
      return true;
    }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { date, type, categoryId, amount, description, notes } = req.body;

      // Verify category belongs to user and matches type
      const category = await BudgetCategory.findOne({ _id: categoryId, userId: req.user._id });
      if (!category) {
        return res.status(404).json({ message: 'Category not found' });
      }
      if (category.type !== type) {
        return res.status(400).json({ message: 'Category type does not match transaction type' });
      }

      let projectId = null;
      if (req.body.projectId) {
        const project = await Project.findOne({ _id: req.body.projectId, userId: req.user._id }).lean();
        if (!project) {
          return res.status(404).json({ message: 'Project not found' });
        }
        projectId = project._id;
      }

      const parsedRecurring = parseRecurringInput(req.body.recurring, date);
      if (parsedRecurring?.error) {
        return res.status(400).json({ message: parsedRecurring.error });
      }

      const transaction = await Transaction.create({
        userId: req.user._id,
        date: normalizeDate(date),
        type,
        categoryId,
        amount: parseFloat(amount),
        description: description || '',
        notes: notes || '',
        recurring: parsedRecurring?.recurring || { frequency: null, endDate: null },
        recurringSeriesId: null,
        projectId,
      });

      if (parsedRecurring?.recurring?.frequency) {
        await materializeRecurringTransactions(req.user._id, {
          throughDate: resolveClientToday(req.query.date),
        });
      }

      const populated = await Transaction.findById(transaction._id)
        .populate('categoryId', 'name icon color type')
        .populate('projectId', 'name')
        .lean();

      res.status(201).json(populated);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// PUT /api/budget/transactions/:id - Update transaction
router.put(
  '/transactions/:id',
  [
    body('date').optional().isISO8601(),
    body('categoryId').optional().isMongoId(),
    body('amount').optional().isFloat({ gt: 0 }).withMessage('Amount must be greater than 0.'),
    body('description')
      .optional()
      .trim()
      .isLength({ max: DESCRIPTION_MAX })
      .withMessage(`Description must be at most ${DESCRIPTION_MAX} characters`),
    body('notes').optional().trim(),
    body('recurring').optional(),
    body('projectId').optional({ nullable: true }).custom((value) => {
      if (value === null || value === '' || value === undefined) return true;
      if (!mongoose.Types.ObjectId.isValid(value)) {
        throw new Error('Valid projectId is required');
      }
      return true;
    }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const transaction = await Transaction.findOne({ _id: req.params.id, userId: req.user._id });
      if (!transaction) return res.status(404).json({ message: 'Transaction not found' });

      const isGeneratedChild = Boolean(transaction.recurringSeriesId);

      if (req.body.date !== undefined) transaction.date = normalizeDate(req.body.date);
      if (req.body.amount !== undefined) transaction.amount = parseFloat(req.body.amount);
      if (req.body.description !== undefined) transaction.description = req.body.description.trim();
      if (req.body.notes !== undefined) transaction.notes = req.body.notes.trim();

      if (req.body.categoryId !== undefined) {
        const category = await BudgetCategory.findOne({ _id: req.body.categoryId, userId: req.user._id });
        if (!category) {
          return res.status(404).json({ message: 'Category not found' });
        }
        if (category.type !== transaction.type) {
          return res.status(400).json({ message: 'Category type does not match transaction type' });
        }
        transaction.categoryId = req.body.categoryId;
      }

      if (req.body.projectId !== undefined) {
        if (req.body.projectId === null || req.body.projectId === '') {
          transaction.projectId = null;
        } else {
          const project = await Project.findOne({
            _id: req.body.projectId,
            userId: req.user._id,
          }).lean();
          if (!project) {
            return res.status(404).json({ message: 'Project not found' });
          }
          transaction.projectId = project._id;
        }
      }

      if (req.body.recurring !== undefined) {
        if (isGeneratedChild) {
          return res.status(400).json({
            message: 'Cannot change recurrence on an auto-generated occurrence',
          });
        }
        const parsedRecurring = parseRecurringInput(
          req.body.recurring,
          toCalendarDateString(transaction.date)
        );
        if (parsedRecurring?.error) {
          return res.status(400).json({ message: parsedRecurring.error });
        }
        if (parsedRecurring?.recurring) {
          transaction.recurring = parsedRecurring.recurring;
          transaction.markModified('recurring');
        }
      }

      await transaction.save();

      if (!isGeneratedChild && transaction.recurring?.frequency) {
        await materializeRecurringTransactions(req.user._id, {
          throughDate: resolveClientToday(req.query.date),
        });
      }

      const populated = await Transaction.findById(transaction._id)
        .populate('categoryId', 'name icon color type')
        .populate('projectId', 'name')
        .lean();

      res.json(populated);
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// DELETE /api/budget/transactions/:id - Delete a single occurrence (or series root).
// Deleting a root stops future materialization; existing children remain as standalone rows.
router.delete('/transactions/:id', async (req, res) => {
  try {
    const transaction = await Transaction.findOne({ _id: req.params.id, userId: req.user._id });
    if (!transaction) return res.status(404).json({ message: 'Transaction not found' });

    await Transaction.findByIdAndDelete(req.params.id);
    res.status(204).send();
  } catch (err) {
    sendServerError(res, err);
  }
});

// ============ SUMMARY & AGGREGATIONS ============

// GET /api/budget/summary - Get financial summary
router.get(
  '/summary',
  [
    query('period').optional().isIn(['week', 'month', 'year', 'custom']),
    query('from').optional().isISO8601(),
    query('to').optional().isISO8601(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      let startDate, endDate;

      if (req.query.period === 'custom' && req.query.from && req.query.to) {
        startDate = normalizeDate(req.query.from);
        endDate = normalizeDate(req.query.to);
        endDate.setHours(23, 59, 59, 999);
      } else {
        const period = req.query.period || 'month';
        const dates = getPeriodDates(period);
        startDate = dates.startDate;
        endDate = dates.endDate;
      }

      const today = resolveClientToday(req.query.date);
      let throughDate = today;
      const endDay = normalizeUtcDate(toCalendarDateString(endDate));
      if (endDay < throughDate) throughDate = endDay;
      await materializeRecurringTransactions(req.user._id, { throughDate });

      const userId = new mongoose.Types.ObjectId(req.user._id);
      const categoryCollection = BudgetCategory.collection.name;

      const [facetResult] = await Transaction.aggregate([
        {
          $match: {
            userId,
            date: { $gte: startDate, $lte: endDate },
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
        { $match: { category: { $ne: [] } } },
        { $unwind: '$category' },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: '$type',
                  total: { $sum: '$amount' },
                },
              },
            ],
            byCategory: [
              { $match: { type: 'expense' } },
              {
                $group: {
                  _id: '$categoryId',
                  categoryId: { $first: '$categoryId' },
                  categoryName: { $first: '$category.name' },
                  categoryIcon: { $first: '$category.icon' },
                  categoryColor: { $first: '$category.color' },
                  budgetLimit: { $first: '$category.budgetLimit' },
                  total: { $sum: '$amount' },
                },
              },
            ],
            byCategoryIncome: [
              { $match: { type: 'income' } },
              {
                $group: {
                  _id: '$categoryId',
                  categoryId: { $first: '$categoryId' },
                  categoryName: { $first: '$category.name' },
                  categoryIcon: { $first: '$category.icon' },
                  categoryColor: { $first: '$category.color' },
                  total: { $sum: '$amount' },
                },
              },
            ],
          },
        },
      ]);

      const { totals = [], byCategory = [], byCategoryIncome = [] } = facetResult || {};

      let totalIncome = 0;
      let totalExpenses = 0;
      for (const row of totals) {
        if (row._id === 'income') totalIncome = row.total;
        if (row._id === 'expense') totalExpenses = row.total;
      }

      const expenseByCategory = byCategory.map((cat) => {
        const entry = {
          categoryId: cat.categoryId.toString(),
          categoryName: cat.categoryName,
          categoryIcon: cat.categoryIcon,
          categoryColor: cat.categoryColor,
          budgetLimit: cat.budgetLimit,
          total: cat.total,
          percentage: 0,
        };
        if (entry.budgetLimit && entry.budgetLimit > 0) {
          entry.percentage = Math.round((entry.total / entry.budgetLimit) * 100);
        }
        return entry;
      });

      const incomeByCategory = byCategoryIncome.map((cat) => ({
        categoryId: cat.categoryId.toString(),
        categoryName: cat.categoryName,
        categoryIcon: cat.categoryIcon,
        categoryColor: cat.categoryColor,
        total: cat.total,
      }));

      const net = totalIncome - totalExpenses;

      res.json({
        period: req.query.period || 'month',
        startDate,
        endDate,
        totalIncome,
        totalExpenses,
        net,
        byCategory: expenseByCategory,
        byCategoryIncome: incomeByCategory,
      });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// GET /api/budget/monthly - Get monthly breakdown for a year
router.get(
  '/monthly',
  [query('year').optional().isInt({ min: 2000, max: 2100 })],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const year = parseInt(req.query.year) || new Date().getFullYear();
      const months = [];

      for (let month = 0; month < 12; month++) {
        const startDate = new Date(year, month, 1);
        const endDate = new Date(year, month + 1, 0);
        endDate.setHours(23, 59, 59, 999);

        const transactions = await Transaction.find({
          userId: req.user._id,
          date: { $gte: startDate, $lte: endDate },
        }).lean();

        let totalIncome = 0;
        let totalExpenses = 0;

        transactions.forEach((t) => {
          if (t.type === 'income') {
            totalIncome += t.amount;
          } else {
            totalExpenses += t.amount;
          }
        });

        months.push({
          month: month + 1,
          monthName: new Date(year, month, 1).toLocaleString('default', { month: 'long' }),
          totalIncome,
          totalExpenses,
          net: totalIncome - totalExpenses,
        });
      }

      res.json({ year, months });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

export default router;
