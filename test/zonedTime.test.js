import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getZonedParts, hmToMinutes, monthBoundsFromParts } from '../utils/zonedTime.js';

describe('zonedTime', () => {
  it('parses HH:mm to minutes', () => {
    assert.equal(hmToMinutes('00:00'), 0);
    assert.equal(hmToMinutes('09:30'), 9 * 60 + 30);
    assert.equal(hmToMinutes('bad'), null);
  });

  it('returns zoned parts for UTC', () => {
    const d = new Date('2026-06-15T12:30:00.000Z');
    const parts = getZonedParts(d, 'UTC');
    assert.equal(parts.dateStr, '2026-06-15');
    assert.equal(parts.hour, 12);
    assert.equal(parts.minute, 30);
    assert.equal(parts.minutesOfDay, 12 * 60 + 30);
  });

  it('computes month bounds', () => {
    const bounds = monthBoundsFromParts({ year: 2026, month: 2, day: 10 });
    assert.equal(bounds.start, '2026-02-01');
    assert.equal(bounds.end, '2026-02-28');
  });
});
