import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addUtcCalendarDays,
  normalizeDate,
  resolveClientToday,
  toCalendarDateString,
  toDateKey,
} from '../utils/dateUtils.js';

test('toDateKey matches for date-only string and UTC midnight Date', () => {
  const fromString = toDateKey('2026-09-28');
  const fromUtc = toDateKey(new Date(Date.UTC(2026, 8, 28, 0, 0, 0, 0)));
  assert.equal(fromString, '2026-09-28T00:00:00.000Z');
  assert.equal(fromUtc, fromString);
});

test('toDateKey matches local midnight to the same calendar day as UTC storage', () => {
  // Simulate UTC+6 local midnight for calendar 2026-09-28 (= 2026-09-27T18:00:00.000Z)
  const localMidnightPlus6 = new Date('2026-09-27T18:00:00.000Z');
  // Only valid if this Date's local parts are Sep 28 — depends on process TZ.
  // Construct via local setters so the test is TZ-aware:
  const local = new Date(2026, 8, 28, 0, 0, 0, 0);
  const stored = normalizeDate('2026-09-28');
  assert.equal(toDateKey(local), toDateKey(stored));
  assert.equal(toCalendarDateString(local), '2026-09-28');
  assert.equal(toCalendarDateString(stored), '2026-09-28');
  // Document the +6 instant shape when process is Asia/Dhaka-like
  if (local.getTimezoneOffset() === -360) {
    assert.equal(localMidnightPlus6.getTime(), local.getTime());
  }
});

test('resolveClientToday prefers query date', () => {
  assert.equal(resolveClientToday('2026-09-28').toISOString(), '2026-09-28T00:00:00.000Z');
});

test('addUtcCalendarDays walks calendar days', () => {
  const d = normalizeDate('2026-08-31');
  assert.equal(addUtcCalendarDays(d, 1).toISOString(), '2026-09-01T00:00:00.000Z');
});
