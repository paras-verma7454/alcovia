// Timeline rules shared by list_sessions, get_progress and reschedule_session:
// one definition of "upcoming" and of the canonical orderings.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isUpcomingSession,
  compareSessionsByStart,
  compareProgressByDate,
} from '../../src/store.js';

test('upcoming means scheduled and starting at or after now', () => {
  assert.equal(isUpcomingSession({ status: 'scheduled', startMs: 100 }, 100), true, 'boundary is inclusive');
  assert.equal(isUpcomingSession({ status: 'scheduled', startMs: 99 }, 100), false);
  assert.equal(isUpcomingSession({ status: 'completed', startMs: 200 }, 100), false);
  assert.equal(isUpcomingSession({ status: 'cancelled', startMs: 200 }, 100), false);
  assert.equal(isUpcomingSession({ status: 'scheduled', startMs: null }, 100), false);
});

test('session ordering is by start, then id, with undated rows last', () => {
  const rows = [
    { session_id: 'S2', startMs: 200 },
    { session_id: 'S1', startMs: 100 },
    { session_id: 'S3', startMs: null },
    { session_id: 'S0', startMs: null },
    { session_id: 'S1b', startMs: 100 },
  ];
  assert.deepEqual(
    [...rows].sort(compareSessionsByStart).map((r) => r.session_id),
    ['S1', 'S1b', 'S2', 'S0', 'S3'],
  );
});

test('progress ordering is by date, then log id, with undated rows last', () => {
  const rows = [
    { log_id: 'L2', parsedDate: '2026-12-02' },
    { log_id: 'L1', parsedDate: '2026-12-01' },
    { log_id: 'L3', parsedDate: null },
    { log_id: 'L0', parsedDate: null },
    { log_id: 'L1b', parsedDate: '2026-12-01' },
  ];
  assert.deepEqual(
    [...rows].sort(compareProgressByDate).map((r) => r.log_id),
    ['L1', 'L1b', 'L2', 'L0', 'L3'],
  );
});
