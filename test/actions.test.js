// Action tools: every success appends exactly one line to the action log,
// refusals append nothing, ids increment, and /reset restores the store, the
// counters and the log. `at` must come from meta.json's fixed `now`, never the
// wall clock.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { call, reset, readLog, cleanupLog } from '../test-support/helpers.js';

// meta.json fixes "now" at this instant.
const NOW = '2026-12-21T10:00:00+05:30';
const NEW_TIME = '2026-12-28T17:30:00+05:30';
// S005 as shipped in data/sessions.json.
const S005_ORIGINAL_START = '2026-12-29T16:30:00+05:30';

beforeEach(async () => {
  await reset();
});
after(() => cleanupLog());

function assertOk(res) {
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  return res.body.data;
}

const reschedule = (callerId) =>
  call('reschedule_session', {
    caller_id: callerId,
    role: 'parent',
    args: { session_id: 'S005', new_datetime: NEW_TIME },
  });

const escalate = (callerId, studentId) =>
  call('escalate_to_coach', {
    caller_id: callerId,
    role: 'parent',
    args: {
      student_id: studentId,
      reason: 'mentor_change',
      summary: 'Please follow up with the family about a mentor change.',
    },
  });

const feedback = () =>
  call('log_feedback', {
    caller_id: 'ST010',
    role: 'teen',
    args: { student_id: 'ST010', text: 'The last workshop was too fast.' },
  });

async function listSessions(callerId, studentId) {
  const res = await call('list_sessions', {
    caller_id: callerId,
    role: 'parent',
    args: { student_id: studentId },
  });
  return assertOk(res).sessions;
}

test('each successful action appends exactly one log line stamped with meta.now', async () => {
  assertOk(await reschedule('P014')); // S005 belongs to ST014
  assertOk(await escalate('P009', 'ST009'));
  assertOk(await feedback());

  const log = readLog();
  assert.equal(log.length, 3, 'one line per successful action, no more no less');
  assert.deepEqual(
    log.map(({ at, tool, caller_id, role, result_id }) => ({ at, tool, caller_id, role, result_id })),
    [
      { at: NOW, tool: 'reschedule_session', caller_id: 'P014', role: 'parent', result_id: 'S005' },
      { at: NOW, tool: 'escalate_to_coach', caller_id: 'P009', role: 'parent', result_id: 'T-0001' },
      { at: NOW, tool: 'log_feedback', caller_id: 'ST010', role: 'teen', result_id: 'FB-0001' },
    ],
  );
});

test('a refused call appends nothing to the log', async () => {
  assertOk(await escalate('P009', 'ST009'));
  const before = readLog().length;
  assert.equal(before, 1);

  // P002 is the parent of ST002 only; S005 belongs to ST014.
  const res = await reschedule('P002');
  assert.equal(res.body.ok, false);
  assert.equal(res.body.error.code, 'forbidden');

  assert.equal(readLog().length, before, 'refused action leaves no trace');
});

test('action ids increment and reset restores them', async () => {
  assert.equal(assertOk(await escalate('P009', 'ST009')).task.task_id, 'T-0001');
  assert.equal(assertOk(await escalate('P009', 'ST009')).task.task_id, 'T-0002');
  assert.equal(assertOk(await feedback()).feedback.feedback_id, 'FB-0001');
  assert.equal(assertOk(await feedback()).feedback.feedback_id, 'FB-0002');

  await reset();

  assert.equal(assertOk(await escalate('P009', 'ST009')).task.task_id, 'T-0001');
  const log = readLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].result_id, 'T-0001');
});

test('reset truncates the log and restores a rescheduled session', async () => {
  assertOk(await reschedule('P014'));

  let sessions = await listSessions('P014', 'ST014');
  assert.equal(sessions.find((s) => s.session_id === 'S005').start, NEW_TIME);
  assert.equal(readLog().length, 1);

  await reset();

  sessions = await listSessions('P014', 'ST014');
  assert.equal(sessions.find((s) => s.session_id === 'S005').start, S005_ORIGINAL_START);
  assert.deepEqual(readLog(), [], 'reset empties the action log');
});

test('escalation returns the coach recorded for the student in data/students.json', async () => {
  const students = JSON.parse(fs.readFileSync(new URL('../data/students.json', import.meta.url), 'utf8'));
  const st009 = students.find((s) => s.student_id.trim().toUpperCase() === 'ST009');

  const data = assertOk(await escalate('P009', 'ST009'));
  assert.equal(data.task.coach_id, st009.coach_id);
});
