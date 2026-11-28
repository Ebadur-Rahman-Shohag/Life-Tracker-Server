/** Shared defaults and normalization for User.preferences */

export const DEFAULT_POMODORO = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  pomodorosBeforeLong: 4,
};

const POMODORO_LIMITS = {
  workMinutes: [1, 60],
  shortBreakMinutes: [1, 30],
  longBreakMinutes: [1, 45],
  pomodorosBeforeLong: [2, 8],
};

export const PRAYER_TIME_KEYS = ['fajr', 'zuhr', 'asr', 'maghrib', 'isha'];

export const DEFAULT_PRAYER_TIMES = {
  fajr: '',
  zuhr: '',
  asr: '',
  maghrib: '',
  isha: '',
};

export const DEFAULT_PRAYER_PREFS = {
  reminderEnabled: false,
  reminderOffsetsMinutes: [],
  times: { ...DEFAULT_PRAYER_TIMES },
};

export const DEFAULT_NOTIFICATION_PREFS = {
  browserEnabled: false,
  inAppEnabled: true,
  tasks: { enabled: false, time: '09:00' },
  habits: { enabled: false, time: '20:00' },
  budget: { enabled: false, thresholdPercent: 80 },
};

export const DEFAULT_PREFERENCES = {
  timezone: '',
  theme: 'system',
  pomodoroDefaults: { ...DEFAULT_POMODORO },
  prayerPrefs: {
    ...DEFAULT_PRAYER_PREFS,
    reminderOffsetsMinutes: [],
    times: { ...DEFAULT_PRAYER_TIMES },
  },
  notificationPrefs: {
    ...DEFAULT_NOTIFICATION_PREFS,
    tasks: { ...DEFAULT_NOTIFICATION_PREFS.tasks },
    habits: { ...DEFAULT_NOTIFICATION_PREFS.habits },
    budget: { ...DEFAULT_NOTIFICATION_PREFS.budget },
  },
};

const HM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

function clampInt(value, [min, max], fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Normalize HH:mm; empty string if invalid/blank. */
export function normalizeTimeHm(value) {
  if (value == null || value === '') return '';
  const s = String(value).trim();
  const m = HM_RE.exec(s);
  if (!m) return '';
  return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
}

export function clampPomodoroDefaults(raw = {}) {
  return {
    workMinutes: clampInt(
      raw.workMinutes,
      POMODORO_LIMITS.workMinutes,
      DEFAULT_POMODORO.workMinutes
    ),
    shortBreakMinutes: clampInt(
      raw.shortBreakMinutes,
      POMODORO_LIMITS.shortBreakMinutes,
      DEFAULT_POMODORO.shortBreakMinutes
    ),
    longBreakMinutes: clampInt(
      raw.longBreakMinutes,
      POMODORO_LIMITS.longBreakMinutes,
      DEFAULT_POMODORO.longBreakMinutes
    ),
    pomodorosBeforeLong: clampInt(
      raw.pomodorosBeforeLong,
      POMODORO_LIMITS.pomodorosBeforeLong,
      DEFAULT_POMODORO.pomodorosBeforeLong
    ),
  };
}

export function normalizePrayerTimes(raw = {}) {
  const times = { ...DEFAULT_PRAYER_TIMES };
  for (const key of PRAYER_TIME_KEYS) {
    times[key] = normalizeTimeHm(raw[key]);
  }
  return times;
}

export function normalizePrayerPrefs(raw = {}) {
  const offsets = Array.isArray(raw.reminderOffsetsMinutes)
    ? raw.reminderOffsetsMinutes
        .map((n) => Math.round(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 0 && n <= 180)
        .slice(0, 5)
    : [];
  return {
    reminderEnabled: Boolean(raw.reminderEnabled),
    reminderOffsetsMinutes: offsets,
    times: normalizePrayerTimes(raw.times || {}),
  };
}

export function normalizeNotificationPrefs(raw = {}) {
  const tasksRaw = raw.tasks && typeof raw.tasks === 'object' ? raw.tasks : {};
  const habitsRaw = raw.habits && typeof raw.habits === 'object' ? raw.habits : {};
  const budgetRaw = raw.budget && typeof raw.budget === 'object' ? raw.budget : {};

  const tasksTime =
    normalizeTimeHm(tasksRaw.time) || DEFAULT_NOTIFICATION_PREFS.tasks.time;
  const habitsTime =
    normalizeTimeHm(habitsRaw.time) || DEFAULT_NOTIFICATION_PREFS.habits.time;

  return {
    browserEnabled: Boolean(raw.browserEnabled),
    inAppEnabled:
      raw.inAppEnabled === undefined
        ? DEFAULT_NOTIFICATION_PREFS.inAppEnabled
        : Boolean(raw.inAppEnabled),
    tasks: {
      enabled: Boolean(tasksRaw.enabled),
      time: tasksTime,
    },
    habits: {
      enabled: Boolean(habitsRaw.enabled),
      time: habitsTime,
    },
    budget: {
      enabled: Boolean(budgetRaw.enabled),
      thresholdPercent: clampInt(
        budgetRaw.thresholdPercent,
        [50, 100],
        DEFAULT_NOTIFICATION_PREFS.budget.thresholdPercent
      ),
    },
  };
}

export function normalizePreferences(raw = {}) {
  const theme =
    raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system'
      ? raw.theme
      : DEFAULT_PREFERENCES.theme;
  const timezone =
    typeof raw.timezone === 'string' ? raw.timezone.trim().slice(0, 64) : '';

  return {
    timezone,
    theme,
    pomodoroDefaults: clampPomodoroDefaults(raw.pomodoroDefaults || {}),
    prayerPrefs: normalizePrayerPrefs(raw.prayerPrefs || {}),
    notificationPrefs: normalizeNotificationPrefs(raw.notificationPrefs || {}),
  };
}

/** Merge partial preferences update onto existing prefs. */
export function mergePreferences(existing, patch) {
  const base = normalizePreferences(existing || {});
  if (!patch || typeof patch !== 'object') return base;

  const next = { ...base };
  if (patch.timezone !== undefined) {
    next.timezone =
      typeof patch.timezone === 'string' ? patch.timezone.trim().slice(0, 64) : '';
  }
  if (patch.theme !== undefined) {
    if (patch.theme === 'light' || patch.theme === 'dark' || patch.theme === 'system') {
      next.theme = patch.theme;
    }
  }
  if (patch.pomodoroDefaults !== undefined && typeof patch.pomodoroDefaults === 'object') {
    next.pomodoroDefaults = clampPomodoroDefaults({
      ...base.pomodoroDefaults,
      ...patch.pomodoroDefaults,
    });
  }
  if (patch.prayerPrefs !== undefined && typeof patch.prayerPrefs === 'object') {
    const prayerPatch = { ...patch.prayerPrefs };
    if (prayerPatch.times !== undefined && typeof prayerPatch.times === 'object') {
      prayerPatch.times = {
        ...base.prayerPrefs.times,
        ...prayerPatch.times,
      };
    }
    next.prayerPrefs = normalizePrayerPrefs({
      ...base.prayerPrefs,
      ...prayerPatch,
    });
  }
  if (patch.notificationPrefs !== undefined && typeof patch.notificationPrefs === 'object') {
    const nPatch = { ...patch.notificationPrefs };
    if (nPatch.tasks !== undefined && typeof nPatch.tasks === 'object') {
      nPatch.tasks = { ...base.notificationPrefs.tasks, ...nPatch.tasks };
    }
    if (nPatch.habits !== undefined && typeof nPatch.habits === 'object') {
      nPatch.habits = { ...base.notificationPrefs.habits, ...nPatch.habits };
    }
    if (nPatch.budget !== undefined && typeof nPatch.budget === 'object') {
      nPatch.budget = { ...base.notificationPrefs.budget, ...nPatch.budget };
    }
    next.notificationPrefs = normalizeNotificationPrefs({
      ...base.notificationPrefs,
      ...nPatch,
    });
  }
  return next;
}

export function toPublicUser(user) {
  if (!user) return null;
  const id = user._id ?? user.id;
  return {
    _id: id,
    name: user.name,
    email: user.email,
    preferences: normalizePreferences(user.preferences || {}),
  };
}
