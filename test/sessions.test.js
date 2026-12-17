// list_sessions + reschedule_session: timezone-safe classification against the
// fixed "now" (2026-12-21T10:00:00+05:30 from data/meta.json), dedupe, sorting,
// and the action-safety rules of rescheduling.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { call, reset, readLog, cleanupLog, expectError } from '../test-support/helpers.js';

beforeEach(async () => {
  await reset();
});
after(() => cleanupLog());

const list = (callerId, role, args) => call('list_sessions', { caller_id: callerId, role, args });
const reschedule = (callerId, role, args) => call('reschedule_session', { caller_id: callerId, role, args });

const ST006_MOVES = [
  ['S003', '2026-12-25T10:00:00+05:30'],
  ['S004', '2026-12-25T11:00:00+05:30'],
  ['S036', '2026-12-25T12:00:00+05:30'],
];

async function useSt006MonthlyAllowance() {
  for (const [sessionId, newDatetime] of ST006_MOVES) {
    const res = await reschedule('P004', 'parent', { session_id: sessionId, new_datetime: newDatetime });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
  }
}

const sessions = (res) => res.body.data.sessions;
const ids = (res) => sessions(res).map((s) => s.session_id);

function assertSortedByStart(rows) {
  for (let i = 1; i < rows.length; i++) {
    const prev = Date.parse(rows[i - 1].start);
    const next = Date.parse(rows[i].start);
    assert.ok(
      prev <= next,
      `expected ${rows[i - 1].session_id} (${rows[i - 1].start}) before ${rows[i].session_id} (${rows[i].start})`,
    );
  }
}

// --- timezone handling -------------------------------------------------------

test('S007 (a Z timestamp) is upcoming for ST007: 06:00Z is 11:30 IST, after now', async () => {
  const upcoming = await list('ST007', 'teen', { student_id: 'ST007', status: 'upcoming' });
  assert.equal(upcoming.body.ok, true);
  assert.deepEqual(ids(upcoming), ['S007', 'S040']);

  const past = await list('ST007', 'teen', { student_id: 'ST007', status: 'past' });
  assert.deepEqual(ids(past), ['S037', 'S038', 'S039']);
});

test('S008 (a Z timestamp on 2026-12-20) is past for ST010', async () => {
  const past = await list('ST010', 'teen', { student_id: 'ST010', status: 'past' });
  assert.deepEqual(ids(past), ['S049', 'S050', 'S051', 'S008']);

  const upcoming = await list('ST010', 'teen', { student_id: 'ST010', status: 'upcoming' });
  assert.deepEqual(ids(upcoming), ['S052']);
  assert.ok(!ids(upcoming).includes('S008'));
});

// --- stale status ------------------------------------------------------------

test("S006 has status 'scheduled' but is before now, so it is past for ST002", async () => {
  const past = await list('ST002', 'teen', { student_id: 'ST002', status: 'past' });
  assert.deepEqual(ids(past), ['S019', 'S006', 'S017', 'S018']);

  const upcoming = await list('ST002', 'teen', { student_id: 'ST002', status: 'upcoming' });
  assert.deepEqual(ids(upcoming), ['S020']);
  assert.ok(!ids(upcoming).includes('S006'));
});

test('a future cancelled session (S009) is never upcoming', async () => {
  const upcoming = await list('ST004', 'teen', { student_id: 'ST004', status: 'upcoming' });
  assert.deepEqual(ids(upcoming), ['S028']);
  assert.ok(!ids(upcoming).includes('S009'));

  const past = await list('ST004', 'teen', { student_id: 'ST004', status: 'past' });
  assert.deepEqual(ids(past), ['S025', 'S026', 'S027', 'S009']);
});

// --- dedupe, defaults, sorting ----------------------------------------------

test('S057 appears exactly once for ST012 despite the duplicate dataset row', async () => {
  const res = await list('ST012', 'teen', { student_id: 'ST012' });
  const rows = sessions(res);
  assert.equal(rows.filter((s) => s.session_id === 'S057').length, 1);
  assert.equal(rows.length, 4);
});

test('omitting status returns every session of the student', async () => {
  const res = await list('ST001', 'teen', { student_id: 'ST001' });
  assert.equal(res.body.ok, true);
  assert.deepEqual(ids(res), ['S015', 'S014', 'S013', 'S001', 'S016']);
});

test('an unknown status value is invalid_request', async () => {
  const res = await list('ST001', 'teen', { student_id: 'ST001', status: 'cancelled' });
  expectError(res, 'invalid_request');
});

test('sessions are sorted by start ascending (every adjacent pair)', async () => {
  for (const student of ['ST001', 'ST002', 'ST004', 'ST007']) {
    const all = await list(student, 'teen', { student_id: student });
    assert.ok(sessions(all).length > 1);
    assertSortedByStart(sessions(all));

    const past = await list(student, 'teen', { student_id: student, status: 'past' });
    assertSortedByStart(sessions(past));
  }
});

// --- reschedule: success sequence -------------------------------------------

test('reschedule S005 -> ok, list shows the new time, reset restores the original', async () => {
  const original = '2026-12-29T16:30:00+05:30';
  const moved = '2026-12-28T17:30:00+05:30';

  const res = await reschedule('P014', 'parent', { session_id: 'S005', new_datetime: moved });
  assert.equal(res.body.ok, true);
  assert.equal(res.body.data.session.session_id, 'S005');
  assert.equal(res.body.data.session.start, moved);
  assert.equal(res.body.data.session.status, 'scheduled');

  const listed = await list('P014', 'parent', { student_id: 'ST014' });
  assert.equal(sessions(listed).find((s) => s.session_id === 'S005').start, moved);

  await reset();

  const restored = await list('P014', 'parent', { student_id: 'ST014' });
  assert.equal(sessions(restored).find((s) => s.session_id === 'S005').start, original);
});

// --- reschedule: refusals ---------------------------------------------------

const refusals = [
  ['a completed session cannot be moved', 'P003', 'parent', { session_id: 'S010', new_datetime: '2026-12-28T17:30:00+05:30' }, 'invalid_request'],
  ['a cancelled session cannot be moved', 'P005', 'parent', { session_id: 'S009', new_datetime: '2026-12-28T17:30:00+05:30' }, 'invalid_request'],
  ["another family's session is forbidden", 'P002', 'parent', { session_id: 'S001', new_datetime: '2026-12-28T17:30:00+05:30' }, 'forbidden'],
  ['an unknown session is not_found', 'P002', 'parent', { session_id: 'S999', new_datetime: '2026-12-28T17:30:00+05:30' }, 'not_found'],
  ['a new_datetime in the past is invalid_request', 'P014', 'parent', { session_id: 'S005', new_datetime: '2020-01-01T10:00:00+05:30' }, 'invalid_request'],
  ['a new_datetime without an offset is invalid_request', 'P014', 'parent', { session_id: 'S005', new_datetime: '2026-12-28T17:30:00' }, 'invalid_request'],
  ['an impossible calendar date (Feb 30) is invalid_request', 'P014', 'parent', { session_id: 'S005', new_datetime: '2026-02-30T17:30:00+05:30' }, 'invalid_request'],
  ['a new_datetime with an out-of-range hour is invalid_request', 'P014', 'parent', { session_id: 'S005', new_datetime: '2026-12-28T25:30:00+05:30' }, 'invalid_request'],
  ['a session under 12 hours away (S007, 1.5h after now) is invalid_request', 'P008', 'parent', { session_id: 'S007', new_datetime: '2026-12-28T17:30:00+05:30' }, 'invalid_request'],
  ['a new_datetime less than 12 hours ahead (11h59m) is invalid_request', 'P014', 'parent', { session_id: 'S005', new_datetime: '2026-12-21T21:59:00+05:30' }, 'invalid_request'],
];

for (const [name, callerId, role, args, code] of refusals) {
  test(`reschedule refuses: ${name}`, async () => {
    const res = await reschedule(callerId, role, args);
    expectError(res, code);
  });
}

test('rescheduling onto another session of the same student needs clarification', async () => {
  // S004 starts at exactly this instant and belongs to the same student, ST006.
  const res = await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: '2026-12-24T17:00:00+05:30' });
  expectError(res, 'needs_clarification');
});

// --- reschedule: current FAQ F017 policy ------------------------------------

test('lowercase t/z and a compact offset are accepted ISO 8601 forms', async () => {
  const first = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-28t12:00:00z',
  });
  assert.equal(first.body.ok, true, JSON.stringify(first.body));

  const second = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-29T11:00:00+0530',
  });
  assert.equal(second.body.ok, true, JSON.stringify(second.body));
});

test('a new_datetime exactly 12 hours ahead is allowed (inclusive boundary)', async () => {
  const boundary = '2026-12-21T22:00:00+05:30';
  const res = await reschedule('P014', 'parent', { session_id: 'S005', new_datetime: boundary });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(res.body.data.session.start, boundary);
  assert.equal(readLog().length, 1);
});

test('a student gets 3 reschedules a month; failures and the 4th attempt leave no trace; other students are unaffected', async () => {
  // Two refused calls first must not consume any of ST006's allowance.
  const past = await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: '2020-01-01T10:00:00+05:30' });
  expectError(past, 'invalid_request');
  const tooSoon = await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: '2026-12-21T15:00:00+05:30' });
  expectError(tooSoon, 'invalid_request');
  assert.equal(readLog().length, 0);

  await useSt006MonthlyAllowance();
  assert.equal(readLog().length, 3, 'only the 3 successful moves are logged');

  const fourth = await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: '2026-12-25T13:00:00+05:30' });
  expectError(fourth, 'invalid_request');
  assert.match(fourth.body.error.message, /limit/i);
  assert.equal(readLog().length, 3, 'the refused 4th attempt adds no log line');

  const listed = await list('P004', 'parent', { student_id: 'ST006' });
  assert.equal(sessions(listed).find((s) => s.session_id === 'S003').start, ST006_MOVES[0][1]);

  // The allowance is per student: ST014 can still reschedule in the same month.
  const otherStudent = await reschedule('P014', 'parent', { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' });
  assert.equal(otherStudent.body.ok, true, JSON.stringify(otherStudent.body));
  assert.equal(readLog().length, 4);
});

test('reset clears the monthly reschedule count', async () => {
  await useSt006MonthlyAllowance();
  expectError(
    await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: '2026-12-25T13:00:00+05:30' }),
    'invalid_request',
  );

  await reset();

  const afterReset = await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: '2026-12-25T13:00:00+05:30' });
  assert.equal(afterReset.body.ok, true, JSON.stringify(afterReset.body));
  assert.equal(afterReset.body.data.session.start, '2026-12-25T13:00:00+05:30');
  assert.equal(readLog().length, 1, 'reset also truncated the log before the new move');
});

// --- reschedule: no-op -------------------------------------------------------

test('a move to the session\'s current start (same instant, even in another offset) is refused and uses no allowance', async () => {
  const sameOffset = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-29T16:30:00+05:30',
  });
  expectError(sameOffset, 'invalid_request');

  // The same instant written in UTC must also be recognised as a no-op.
  const sameInstantUtc = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-29T11:00:00Z',
  });
  expectError(sameInstantUtc, 'invalid_request');
  assert.equal(readLog().length, 0);

  // ST014 still has all three monthly moves available after the two refusals.
  for (const newDatetime of [
    '2026-12-22T10:00:00+05:30',
    '2026-12-23T10:00:00+05:30',
    '2026-12-24T10:00:00+05:30',
  ]) {
    const res = await reschedule('P014', 'parent', { session_id: 'S005', new_datetime: newDatetime });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
  }
  assert.equal(readLog().length, 3);

  const fourth = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-25T10:00:00+05:30',
  });
  expectError(fourth, 'invalid_request');
  assert.equal(readLog().length, 3);
});

// --- reschedule: FAQ F016 winter break (30 Dec - 3 Jan inclusive) ------------

const WINTER_BREAK_REFUSALS = [
  ['30 December in IST', '2026-12-30T10:00:00+05:30'],
  ['3 January in IST', '2027-01-03T10:00:00+05:30'],
  ['29 Dec 18:30Z, which is 30 Dec 00:00 IST', '2026-12-29T18:30:00Z'],
  ['3 Jan 18:29:59Z, which is 3 Jan 23:59:59 IST', '2027-01-03T18:29:59Z'],
];

for (const [name, newDatetime] of WINTER_BREAK_REFUSALS) {
  test(`winter break refuses new_datetime on ${name}`, async () => {
    const res = await reschedule('P014', 'parent', { session_id: 'S005', new_datetime: newDatetime });
    expectError(res, 'invalid_request');
    assert.match(res.body.error.message, /30 December to 3 January/);
    assert.equal(readLog().length, 0);
  });
}

test('winter break allows 29 December and 4 January in IST, including UTC inputs outside the break', async () => {
  const beforeBreak = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-29T10:00:00+05:30',
  });
  assert.equal(beforeBreak.body.ok, true, JSON.stringify(beforeBreak.body));

  // 2027-01-03T18:30:00Z is 2027-01-04T00:00:00+05:30: UTC date is inside the
  // break, but the programme's local date is not, so this move is allowed.
  const afterBreak = await reschedule('P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2027-01-03T18:30:00Z',
  });
  assert.equal(afterBreak.body.ok, true, JSON.stringify(afterBreak.body));
  assert.equal(afterBreak.body.data.session.start, '2027-01-03T18:30:00Z');
  assert.equal(readLog().length, 2);
});

// --- reschedule: 45-minute interval overlaps ---------------------------------

test('overlapping the same student\'s session within its 45 minutes needs clarification', async () => {
  // S004 runs 17:00-17:45 on 24 Dec. 17:15 and the equivalent 11:30Z overlap it.
  for (const newDatetime of ['2026-12-24T17:15:00+05:30', '2026-12-24T11:30:00Z']) {
    const res = await reschedule('P004', 'parent', { session_id: 'S003', new_datetime: newDatetime });
    expectError(res, 'needs_clarification');
  }
  assert.equal(readLog().length, 0);
});

test('same-student sessions that only touch at an endpoint do not overlap', async () => {
  // S003 starts at 17:45, exactly when S004 ends; touching is allowed.
  const res = await reschedule('P004', 'parent', {
    session_id: 'S003',
    new_datetime: '2026-12-24T17:45:00+05:30',
  });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
});

test('a mentor double-booking across families needs clarification and leaks no other family data', async () => {
  // S003 (ST006, mentor M02) at 17:30 on 25 Dec overlaps M02's S032 (ST005) at 18:00.
  const res = await reschedule('P004', 'parent', {
    session_id: 'S003',
    new_datetime: '2026-12-25T17:30:00+05:30',
  });
  expectError(res, 'needs_clarification');
  const body = JSON.stringify(res.body);
  assert.ok(!body.includes('ST005'), `leaked other student id: ${body}`);
  assert.ok(!body.includes('S032'), `leaked other session id: ${body}`);
  assert.match(res.body.error.message, /mentor/i);
  assert.equal(readLog().length, 0);

  const listed = await list('P004', 'parent', { student_id: 'ST006' });
  assert.equal(sessions(listed).find((s) => s.session_id === 'S003').start, '2026-12-23T17:00:00+05:30');
});

test('mentor sessions that only touch at an endpoint do not overlap', async () => {
  // S003 (45 min) ends at 18:00, exactly when M02's S032 starts; allowed.
  const res = await reschedule('P004', 'parent', {
    session_id: 'S003',
    new_datetime: '2026-12-25T17:15:00+05:30',
  });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
});
