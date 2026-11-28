import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  nextOccurrence,
  parseRecurringInput,
  RECURRING_FREQUENCIES,
} from '../utils/recurringBudget.js';
import { toCalendarDateString } from '../utils/dateUtils.js';

describe('recurringBudget.nextOccurrence', () => {
  it('advances daily and weekly', () => {
    assert.equal(toCalendarDateString(nextOccurrence('2026-01-15', 'daily')), '2026-01-16');
    assert.equal(toCalendarDateString(nextOccurrence('2026-01-15', 'weekly')), '2026-01-22');
  });

  it('handles month-end clamping for monthly', () => {
    assert.equal(toCalendarDateString(nextOccurrence('2026-01-31', 'monthly')), '2026-02-28');
    assert.equal(toCalendarDateString(nextOccurrence('2024-01-31', 'monthly')), '2024-02-29');
  });

  it('handles yearly leap day clamp', () => {
    assert.equal(toCalendarDateString(nextOccurrence('2024-02-29', 'yearly')), '2025-02-28');
  });

  it('rejects unknown frequency', () => {
    assert.throws(() => nextOccurrence('2026-01-01', 'biweekly'), /Unsupported frequency/);
  });
});

describe('recurringBudget.parseRecurringInput', () => {
  it('accepts valid frequencies', () => {
    for (const frequency of RECURRING_FREQUENCIES) {
      const parsed = parseRecurringInput({ frequency }, '2026-01-01');
      assert.equal(parsed.recurring.frequency, frequency);
      assert.equal(parsed.recurring.endDate, null);
    }
  });

  it('clears recurring for none/empty', () => {
    assert.deepEqual(parseRecurringInput({ frequency: 'none' }, '2026-01-01').recurring, {
      frequency: null,
      endDate: null,
    });
    assert.deepEqual(parseRecurringInput(null, '2026-01-01'), null);
  });

  it('rejects endDate before occurrence', () => {
    const parsed = parseRecurringInput(
      { frequency: 'monthly', endDate: '2025-12-01' },
      '2026-01-01'
    );
    assert.match(parsed.error, /end date/i);
  });

  it('accepts endDate on or after occurrence', () => {
    const parsed = parseRecurringInput(
      { frequency: 'weekly', endDate: '2026-02-01' },
      '2026-01-01'
    );
    assert.equal(parsed.recurring.frequency, 'weekly');
    assert.equal(toCalendarDateString(parsed.recurring.endDate), '2026-02-01');
  });
});
