import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCurrentStreak } from '../utils/streakUtils.js';
import { addUtcCalendarDays, normalizeDate, toDateKey } from '../utils/dateUtils.js';

function daysAgo(from, n) {
  return addUtcCalendarDays(from, -n);
}

test('computeCurrentStreak counts consecutive success days from today', () => {
  const today = normalizeDate('2026-06-07');
  const successDateKeys = new Set([
    toDateKey(today),
    toDateKey(daysAgo(today, 1)),
    toDateKey(daysAgo(today, 2)),
  ]);

  const streak = computeCurrentStreak(
    (date) => successDateKeys.has(toDateKey(date)),
    today
  );

  assert.equal(streak, 3);
});

test('computeCurrentStreak stops at first missed day', () => {
  const today = normalizeDate('2026-06-07');
  const successDateKeys = new Set([
    toDateKey(today),
    toDateKey(daysAgo(today, 2)),
  ]);

  const streak = computeCurrentStreak(
    (date) => successDateKeys.has(toDateKey(date)),
    today
  );

  assert.equal(streak, 1);
});

test('computeCurrentStreak returns zero when today is not a success day', () => {
  const today = normalizeDate('2026-06-07');
  const successDateKeys = new Set([
    toDateKey(daysAgo(today, 1)),
    toDateKey(daysAgo(today, 2)),
  ]);

  const streak = computeCurrentStreak(
    (date) => successDateKeys.has(toDateKey(date)),
    today
  );

  assert.equal(streak, 0);
});

test('computeCurrentStreak works when today is local midnight Date', () => {
  const todayLocal = new Date(2026, 8, 28, 0, 0, 0, 0);
  const storedToday = normalizeDate('2026-09-28');
  const successDateKeys = new Set([toDateKey(storedToday)]);

  const streak = computeCurrentStreak(
    (date) => successDateKeys.has(toDateKey(date)),
    todayLocal
  );

  assert.equal(streak, 1);
});
