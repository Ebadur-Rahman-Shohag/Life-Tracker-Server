import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPomodoroDefaults,
  mergePreferences,
  normalizePreferences,
  normalizeTimeHm,
  toPublicUser,
  DEFAULT_POMODORO,
} from '../utils/userPreferences.js';

describe('userPreferences', () => {
  it('clamps pomodoro defaults to allowed ranges', () => {
    assert.deepEqual(
      clampPomodoroDefaults({
        workMinutes: 999,
        shortBreakMinutes: 0,
        longBreakMinutes: -5,
        pomodorosBeforeLong: 1,
      }),
      {
        workMinutes: 60,
        shortBreakMinutes: 1,
        longBreakMinutes: 1,
        pomodorosBeforeLong: 2,
      }
    );
  });

  it('normalizes preferences with defaults', () => {
    const prefs = normalizePreferences({});
    assert.equal(prefs.theme, 'system');
    assert.equal(prefs.timezone, '');
    assert.deepEqual(prefs.pomodoroDefaults, DEFAULT_POMODORO);
    assert.equal(prefs.prayerPrefs.reminderEnabled, false);
    assert.equal(prefs.prayerPrefs.times.fajr, '');
    assert.equal(prefs.notificationPrefs.inAppEnabled, true);
    assert.equal(prefs.notificationPrefs.tasks.time, '09:00');
    assert.equal(prefs.notificationPrefs.habits.time, '20:00');
    assert.equal(prefs.notificationPrefs.budget.thresholdPercent, 80);
  });

  it('normalizes HH:mm times', () => {
    assert.equal(normalizeTimeHm('5:30'), '05:30');
    assert.equal(normalizeTimeHm('23:59'), '23:59');
    assert.equal(normalizeTimeHm('bad'), '');
  });

  it('merges partial preference patches', () => {
    const merged = mergePreferences(
      { theme: 'light', timezone: 'UTC' },
      {
        theme: 'dark',
        pomodoroDefaults: { workMinutes: 30 },
        prayerPrefs: { reminderEnabled: true, times: { fajr: '05:10' } },
        notificationPrefs: { browserEnabled: true, habits: { enabled: true } },
      }
    );
    assert.equal(merged.theme, 'dark');
    assert.equal(merged.timezone, 'UTC');
    assert.equal(merged.pomodoroDefaults.workMinutes, 30);
    assert.equal(merged.pomodoroDefaults.shortBreakMinutes, 5);
    assert.equal(merged.prayerPrefs.reminderEnabled, true);
    assert.equal(merged.prayerPrefs.times.fajr, '05:10');
    assert.equal(merged.prayerPrefs.times.zuhr, '');
    assert.equal(merged.notificationPrefs.browserEnabled, true);
    assert.equal(merged.notificationPrefs.habits.enabled, true);
    assert.equal(merged.notificationPrefs.habits.time, '20:00');
  });

  it('toPublicUser includes normalized preferences', () => {
    const pub = toPublicUser({
      _id: 'abc',
      name: 'Ada',
      email: 'ada@example.com',
      preferences: { theme: 'dark' },
    });
    assert.equal(pub._id, 'abc');
    assert.equal(pub.preferences.theme, 'dark');
    assert.ok(pub.preferences.pomodoroDefaults.workMinutes);
    assert.ok(pub.preferences.notificationPrefs);
  });
});
