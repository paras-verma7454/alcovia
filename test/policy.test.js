// Reschedule policy module: the facts quoted in the tool description, checks
// and monthly allowance key come from one place, and month/winter-break
// classification share the same programme timezone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RESCHEDULE_POLICY,
  NOTICE_MS,
  sessionDurationMs,
  overlaps,
  monthKeyOf,
  winterBreakDate,
} from '../src/reschedulePolicy.js';

// Follow the data rather than hardcoding the zone the app happens to use.
const PROGRAMME_TZ = JSON.parse(
  fs.readFileSync(new URL('../data/meta.json', import.meta.url), 'utf8'),
).timezone;

test('policy facts match FAQ F017 and F016', () => {
  assert.equal(RESCHEDULE_POLICY.noticeHours, 12);
  assert.equal(NOTICE_MS, 12 * 60 * 60 * 1000);
  assert.equal(RESCHEDULE_POLICY.maxReschedulesPerMonth, 3);
  assert.deepEqual(
    [...RESCHEDULE_POLICY.winterBreak.monthDays],
    ['12-30', '12-31', '01-01', '01-02', '01-03'],
  );
});

test('month key and winter break agree on the programme timezone at year boundaries', () => {
  // 2026-12-31T20:00:00Z is 1 Jan 2027 01:30 IST: next month, still in the break.
  const newYear = Date.parse('2026-12-31T20:00:00Z');
  assert.equal(monthKeyOf(newYear, PROGRAMME_TZ), '2027-01');
  assert.equal(winterBreakDate(newYear, PROGRAMME_TZ), '2027-01-01');

  // 2026-12-31T18:29:59Z is 31 Dec 23:59:59 IST: same month, in the break.
  const beforeNewYear = Date.parse('2026-12-31T18:29:59Z');
  assert.equal(monthKeyOf(beforeNewYear, PROGRAMME_TZ), '2026-12');
  assert.equal(winterBreakDate(beforeNewYear, PROGRAMME_TZ), '2026-12-31');

  // 2027-01-03T18:30:00Z is 4 Jan 00:00 IST: break over.
  const afterBreak = Date.parse('2027-01-03T18:30:00Z');
  assert.equal(winterBreakDate(afterBreak, PROGRAMME_TZ), null);
});

test('session duration falls back to the policy default and overlap is half-open', () => {
  assert.equal(sessionDurationMs({ duration_min: 30 }), 30 * 60 * 1000);
  assert.equal(sessionDurationMs({ duration_min: null }), 45 * 60 * 1000);
  assert.equal(sessionDurationMs({}), 45 * 60 * 1000);

  assert.equal(overlaps(0, 10, 9, 20), true);
  assert.equal(overlaps(0, 10, 10, 20), false, 'touching endpoints do not overlap');
  assert.equal(overlaps(10, 20, 0, 10), false);
});
