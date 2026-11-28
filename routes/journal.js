import express from 'express';
import { body, query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import JournalEntry, { JOURNAL_MOODS } from '../models/JournalEntry.js';
import { sendServerError } from '../utils/apiResponse.js';
import {
  addUtcCalendarDays,
  normalizeDate,
  resolveClientToday,
  toCalendarDateString,
} from '../utils/dateUtils.js';
import {
  blocksPayloadByteLength,
  buildSearchText,
  isValidDocBlocks,
  MAX_BLOCKS_JSON_BYTES,
} from '../utils/noteText.js';

const router = express.Router();
router.use(protect);

const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

function toPublicEntry(doc) {
  if (!doc) return null;
  const o = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    _id: o._id,
    date: toCalendarDateString(o.date),
    mood: o.mood ?? null,
    blocks: o.blocks && o.blocks.type === 'doc' ? o.blocks : EMPTY_DOC,
    searchText: o.searchText || '',
    updatedAt: o.updatedAt,
    createdAt: o.createdAt,
  };
}

function hasContentFromEntry(entry) {
  if (!entry) return false;
  if (typeof entry.searchText === 'string' && entry.searchText.trim()) return true;
  const text = buildSearchText(entry.blocks, '');
  return Boolean(text);
}

// GET /api/journal/range?from=&to=
router.get(
  '/range',
  [
    query('from').isISO8601().withMessage('from must be YYYY-MM-DD'),
    query('to').isISO8601().withMessage('to must be YYYY-MM-DD'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const from = normalizeDate(req.query.from);
      const to = normalizeDate(req.query.to);
      if (to < from) {
        return res.status(400).json({ message: 'to must be on or after from' });
      }
      const daySpan =
        Math.round((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)) + 1;
      if (daySpan > 93) {
        return res.status(400).json({ message: 'Range cannot exceed 93 days' });
      }

      const endExclusive = addUtcCalendarDays(to, 1);
      const entries = await JournalEntry.find({
        userId: req.user._id,
        date: { $gte: from, $lt: endExclusive },
      })
        .select('date mood searchText blocks')
        .lean();

      res.json({
        from: toCalendarDateString(from),
        to: toCalendarDateString(to),
        entries: entries.map((e) => ({
          date: toCalendarDateString(e.date),
          mood: e.mood ?? null,
          hasContent: hasContentFromEntry(e),
        })),
      });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// GET /api/journal?date=YYYY-MM-DD
router.get(
  '/',
  [query('date').optional().isISO8601().withMessage('date must be YYYY-MM-DD')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const day = req.query.date
        ? normalizeDate(req.query.date)
        : resolveClientToday(req.query.clientToday);
      const entry = await JournalEntry.findOne({
        userId: req.user._id,
        date: day,
      }).lean();

      res.json({ entry: toPublicEntry(entry) });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

// PUT /api/journal — upsert by (userId, date)
router.put(
  '/',
  [
    body('date').isISO8601().withMessage('date must be YYYY-MM-DD'),
    body('mood')
      .optional({ nullable: true })
      .custom((value) => {
        if (value === null || value === undefined || value === '') return true;
        if (!JOURNAL_MOODS.includes(value)) {
          throw new Error(`mood must be one of: ${JOURNAL_MOODS.join(', ')}`);
        }
        return true;
      }),
    body('blocks').custom((value) => {
      if (value === undefined || value === null) return true;
      if (!isValidDocBlocks(value)) {
        throw new Error('blocks must be a TipTap document (type "doc")');
      }
      if (blocksPayloadByteLength(value) > MAX_BLOCKS_JSON_BYTES) {
        throw new Error('blocks payload is too large');
      }
      return true;
    }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const date = normalizeDate(req.body.date);
      const mood =
        req.body.mood === undefined || req.body.mood === '' || req.body.mood === null
          ? null
          : req.body.mood;
      const blocks =
        req.body.blocks && isValidDocBlocks(req.body.blocks) ? req.body.blocks : EMPTY_DOC;
      const searchText = buildSearchText(blocks, '');

      const entry = await JournalEntry.findOneAndUpdate(
        { userId: req.user._id, date },
        {
          $set: {
            mood,
            blocks,
            searchText,
          },
          $setOnInsert: {
            userId: req.user._id,
            date,
          },
        },
        { upsert: true, new: true, runValidators: true }
      );

      res.json({ entry: toPublicEntry(entry) });
    } catch (err) {
      sendServerError(res, err);
    }
  }
);

export default router;
