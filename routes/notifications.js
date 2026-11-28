import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import { protect } from '../middleware/auth.js';
import Notification, { NOTIFICATION_STATUSES } from '../models/Notification.js';
import { evaluateNotificationsForUser } from '../services/notificationEvaluate.js';
import { sendServerError } from '../utils/apiResponse.js';

const router = express.Router();
router.use(protect);

const LIST_LIMIT_DEFAULT = 50;
const LIST_LIMIT_MAX = 100;

// GET /api/notifications
router.get(
  '/',
  [
    query('includeDismissed').optional().isIn(['true', 'false', '1', '0']),
    query('limit').optional().isInt({ min: 1, max: LIST_LIMIT_MAX }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const includeDismissed =
        req.query.includeDismissed === 'true' || req.query.includeDismissed === '1';
      const limit = Math.min(
        LIST_LIMIT_MAX,
        Math.max(1, Number(req.query.limit) || LIST_LIMIT_DEFAULT)
      );

      const filter = { userId: req.user._id };
      if (!includeDismissed) {
        filter.status = { $in: ['unread', 'read'] };
      }

      const [items, unreadCount] = await Promise.all([
        Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
        Notification.countDocuments({ userId: req.user._id, status: 'unread' }),
      ]);

      res.json({ items, unreadCount });
    } catch (err) {
      sendServerError(res, err, 'Could not load notifications');
    }
  }
);

// PATCH /api/notifications/:id
router.patch(
  '/:id',
  [
    param('id').isMongoId(),
    body('status')
      .isIn(['read', 'dismissed', 'unread'])
      .withMessage(`status must be one of: ${NOTIFICATION_STATUSES.join(', ')}`),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const item = await Notification.findOneAndUpdate(
        { _id: req.params.id, userId: req.user._id },
        { $set: { status: req.body.status } },
        { new: true }
      ).lean();

      if (!item) return res.status(404).json({ message: 'Notification not found' });
      res.json(item);
    } catch (err) {
      sendServerError(res, err, 'Could not update notification');
    }
  }
);

// POST /api/notifications/read-all
router.post('/read-all', async (req, res) => {
  try {
    const result = await Notification.updateMany(
      { userId: req.user._id, status: 'unread' },
      { $set: { status: 'read' } }
    );
    res.json({ updated: result.modifiedCount ?? result.nModified ?? 0 });
  } catch (err) {
    sendServerError(res, err, 'Could not mark notifications read');
  }
});

// POST /api/notifications/evaluate
router.post('/evaluate', async (req, res) => {
  try {
    const { created, notifications, skipped } = await evaluateNotificationsForUser(req.user);
    const unreadCount = await Notification.countDocuments({
      userId: req.user._id,
      status: 'unread',
    });
    res.json({ created, notifications, skipped, unreadCount });
  } catch (err) {
    sendServerError(res, err, 'Could not evaluate notifications');
  }
});

export default router;
