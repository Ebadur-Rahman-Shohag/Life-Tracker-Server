import express from 'express';
import { query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { getInsights, INSIGHTS_MAX_DAYS } from '../services/insightsService.js';
import { sendServerError } from '../utils/apiResponse.js';
import { addUtcCalendarDays, normalizeDate, resolveClientToday } from '../utils/dateUtils.js';

const router = express.Router();
router.use(protect);

// GET /api/insights?from=&to=  (defaults: last 7 days through client today)
router.get(
  '/',
  [
    query('from').optional().isISO8601().withMessage('from must be YYYY-MM-DD'),
    query('to').optional().isISO8601().withMessage('to must be YYYY-MM-DD'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const today = resolveClientToday(req.query.clientToday || req.query.date);
      const to = req.query.to ? normalizeDate(req.query.to) : today;
      const from = req.query.from
        ? normalizeDate(req.query.from)
        : addUtcCalendarDays(to, -6);

      const data = await getInsights(req.user._id, from, to);
      res.json(data);
    } catch (err) {
      if (err.status === 400) {
        return res.status(400).json({
          message: err.message || `Range cannot exceed ${INSIGHTS_MAX_DAYS} days`,
        });
      }
      sendServerError(res, err);
    }
  }
);

export default router;
