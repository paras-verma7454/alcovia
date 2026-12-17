// Pure normalization helpers: the dataset is messy on purpose, so these rules
// (case, whitespace, two date formats, offset datetimes) are tested directly
// instead of only through the HTTP layer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normId,
  cleanName,
  normName,
  toIsoDate,
  parseIsoDateArg,
  parseInstant,
  dateInTimeZone,
} from '../../src/normalize.js';

test('ids are trimmed and uppercased', () => {
  assert.equal(normId(' st003 '), 'ST003');
  assert.equal(normId(''), '');
  assert.equal(normId(null), null);
});

test('names are cleaned for display and casefolded for matching', () => {
  assert.equal(cleanName('  aarav   khanna '), 'aarav khanna');
  assert.equal(cleanName(null), '');
  assert.equal(normName(' Aarav  KHANNA '), 'aarav khanna');
});

test('dataset dates accept both formats and reject impossible dates', () => {
  assert.equal(toIsoDate('2026-12-01'), '2026-12-01');
  assert.equal(toIsoDate('17/12/2026'), '2026-12-17');
  assert.equal(toIsoDate('1/2/2026'), '2026-02-01');
  assert.equal(toIsoDate('2024-02-29'), '2024-02-29', 'leap day is real');
  assert.equal(toIsoDate('2026-02-29'), null, '2026 is not a leap year');
  assert.equal(toIsoDate('31/02/2026'), null);
  assert.equal(toIsoDate('nonsense'), null);
  assert.equal(toIsoDate(null), null);
});

test('tool date arguments are strict YYYY-MM-DD', () => {
  assert.equal(parseIsoDateArg('2026-12-21'), '2026-12-21');
  assert.equal(parseIsoDateArg(' 2026-12-21 '), '2026-12-21');
  assert.equal(parseIsoDateArg('17/12/2026'), null);
  assert.equal(parseIsoDateArg('2026-02-30'), null);
  assert.equal(parseIsoDateArg(''), null);
});

test('datetimes require an offset and accept common ISO 8601 spellings', () => {
  const expected = Date.parse('2026-12-28T17:30:00+05:30');
  assert.equal(parseInstant('2026-12-28T17:30:00+05:30'), expected);
  assert.equal(parseInstant('2026-12-28T12:00:00Z'), expected);
  assert.equal(parseInstant('2026-12-28t12:00:00z'), expected, 'lowercase t/z');
  assert.equal(parseInstant('2026-12-28T17:30:00+0530'), expected, 'compact offset');
  assert.equal(parseInstant('2026-12-28T17:30+05:30'), expected, 'seconds optional');
  assert.equal(parseInstant('2026-12-28T12:00:00.500Z'), Date.parse('2026-12-28T12:00:00.5Z'));
});

test('datetimes without an offset or with impossible fields are rejected', () => {
  assert.equal(parseInstant('2026-12-28T17:30:00'), null, 'no offset: server clock must not decide');
  assert.equal(parseInstant('2026-12-28'), null);
  assert.equal(parseInstant('2026-02-30T10:00:00Z'), null, 'Feb 30 must not roll over');
  assert.equal(parseInstant('2026-12-28T25:00:00Z'), null);
  assert.equal(parseInstant('2026-12-28T10:60:00Z'), null);
  assert.equal(parseInstant('2026-12-28T10:00:60Z'), null);
  assert.equal(parseInstant(42), null);
});

test('local dates are computed in the requested time zone', () => {
  const newYearUtc = Date.parse('2026-12-31T20:00:00Z');
  assert.equal(dateInTimeZone(newYearUtc, 'Asia/Kolkata'), '2027-01-01');
  assert.equal(dateInTimeZone(newYearUtc, 'UTC'), '2026-12-31');
  assert.equal(dateInTimeZone(Date.parse('2026-12-31T18:29:59Z'), 'Asia/Kolkata'), '2026-12-31');
});
