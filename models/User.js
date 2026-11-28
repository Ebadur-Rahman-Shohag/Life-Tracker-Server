import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import {
  DEFAULT_POMODORO,
  DEFAULT_PRAYER_PREFS,
  DEFAULT_PRAYER_TIMES,
  DEFAULT_NOTIFICATION_PREFS,
} from '../utils/userPreferences.js';

const pomodoroDefaultsSchema = new mongoose.Schema(
  {
    workMinutes: { type: Number, default: DEFAULT_POMODORO.workMinutes },
    shortBreakMinutes: { type: Number, default: DEFAULT_POMODORO.shortBreakMinutes },
    longBreakMinutes: { type: Number, default: DEFAULT_POMODORO.longBreakMinutes },
    pomodorosBeforeLong: { type: Number, default: DEFAULT_POMODORO.pomodorosBeforeLong },
  },
  { _id: false }
);

const prayerTimesSchema = new mongoose.Schema(
  {
    fajr: { type: String, default: '', trim: true },
    zuhr: { type: String, default: '', trim: true },
    asr: { type: String, default: '', trim: true },
    maghrib: { type: String, default: '', trim: true },
    isha: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const prayerPrefsSchema = new mongoose.Schema(
  {
    reminderEnabled: { type: Boolean, default: false },
    reminderOffsetsMinutes: { type: [Number], default: [] },
    times: { type: prayerTimesSchema, default: () => ({ ...DEFAULT_PRAYER_TIMES }) },
  },
  { _id: false }
);

const notificationChannelSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    time: { type: String, default: '09:00', trim: true },
  },
  { _id: false }
);

const notificationBudgetSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    thresholdPercent: { type: Number, default: 80 },
  },
  { _id: false }
);

const notificationPrefsSchema = new mongoose.Schema(
  {
    browserEnabled: { type: Boolean, default: false },
    inAppEnabled: { type: Boolean, default: true },
    tasks: {
      type: notificationChannelSchema,
      default: () => ({ ...DEFAULT_NOTIFICATION_PREFS.tasks }),
    },
    habits: {
      type: notificationChannelSchema,
      default: () => ({ ...DEFAULT_NOTIFICATION_PREFS.habits }),
    },
    budget: {
      type: notificationBudgetSchema,
      default: () => ({ ...DEFAULT_NOTIFICATION_PREFS.budget }),
    },
  },
  { _id: false }
);

const preferencesSchema = new mongoose.Schema(
  {
    timezone: { type: String, default: '', trim: true, maxlength: 64 },
    theme: {
      type: String,
      enum: ['light', 'dark', 'system'],
      default: 'system',
    },
    pomodoroDefaults: { type: pomodoroDefaultsSchema, default: () => ({ ...DEFAULT_POMODORO }) },
    prayerPrefs: {
      type: prayerPrefsSchema,
      default: () => ({
        reminderEnabled: DEFAULT_PRAYER_PREFS.reminderEnabled,
        reminderOffsetsMinutes: [],
        times: { ...DEFAULT_PRAYER_TIMES },
      }),
    },
    notificationPrefs: {
      type: notificationPrefsSchema,
      default: () => ({
        browserEnabled: DEFAULT_NOTIFICATION_PREFS.browserEnabled,
        inAppEnabled: DEFAULT_NOTIFICATION_PREFS.inAppEnabled,
        tasks: { ...DEFAULT_NOTIFICATION_PREFS.tasks },
        habits: { ...DEFAULT_NOTIFICATION_PREFS.habits },
        budget: { ...DEFAULT_NOTIFICATION_PREFS.budget },
      }),
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, minLength: 6, select: false },
    tokenVersion: { type: Number, default: 0 },
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    preferences: { type: preferencesSchema, default: () => ({}) },
  },
  { timestamps: true }
);

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

export default mongoose.model('User', userSchema);
