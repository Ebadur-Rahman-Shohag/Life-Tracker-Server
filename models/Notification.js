import mongoose from 'mongoose';

const NOTIFICATION_TYPES = ['prayer', 'task', 'habit', 'budget'];
const NOTIFICATION_STATUSES = ['unread', 'read', 'dismissed'];

const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true, enum: NOTIFICATION_TYPES, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, trim: true, default: '', maxlength: 500 },
    href: { type: String, trim: true, default: '', maxlength: 200 },
    dedupeKey: { type: String, required: true, trim: true, maxlength: 160 },
    status: {
      type: String,
      enum: NOTIFICATION_STATUSES,
      default: 'unread',
      index: true,
    },
    meta: { type: mongoose.Schema.Types.Mixed, default: undefined },
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, dedupeKey: 1 }, { unique: true });
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, status: 1, createdAt: -1 });

export { NOTIFICATION_TYPES, NOTIFICATION_STATUSES };
export default mongoose.model('Notification', notificationSchema);
