// Privacy: caller_id + role is the only source of authority, and projected
// output never carries private dataset fields.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { call, reset, cleanupLog, collectKeys, expectOk, expectError } from '../test-support/helpers.js';

beforeEach(async () => {
  await reset();
});

after(() => cleanupLog());

const CROSS_SCOPE = [
  // parent asking for another family's child
  ['P001', 'parent', 'ST002'],
  // teen asking for another student
  ['ST001', 'teen', 'ST002'],
  // coach asking for a student they are not assigned
  ['C01', 'coach', 'ST003'],
];

test('cross-scope access is forbidden for every student-scoped read tool', async () => {
  for (const [callerId, role, studentId] of CROSS_SCOPE) {
    for (const tool of ['get_roadmap', 'list_sessions', 'get_progress']) {
      const res = await call(tool, { caller_id: callerId, role, args: { student_id: studentId } });
      assert.equal(expectError(res), 'forbidden', `${tool} as ${role} ${callerId} for ${studentId}`);
    }
  }
});

test('cross-scope access is forbidden for the action tools', async () => {
  for (const [callerId, role, studentId] of CROSS_SCOPE) {
    const escalate = await call('escalate_to_coach', {
      caller_id: callerId,
      role,
      args: { student_id: studentId, reason: 'privacy_check', summary: 'cross-scope probe' },
    });
    assert.equal(expectError(escalate), 'forbidden', `escalate_to_coach as ${role} ${callerId} for ${studentId}`);

    const feedback = await call('log_feedback', {
      caller_id: callerId,
      role,
      args: { student_id: studentId, text: 'cross-scope probe' },
    });
    assert.equal(expectError(feedback), 'forbidden', `log_feedback as ${role} ${callerId} for ${studentId}`);
  }
});

test("reschedule_session on another family's session is forbidden", async () => {
  // S001 belongs to ST001 (P001's child); P002 may not move it.
  const res = await call('reschedule_session', {
    caller_id: 'P002',
    role: 'parent',
    args: { session_id: 'S001', new_datetime: '2026-12-28T17:30:00+05:30' },
  });
  assert.equal(expectError(res), 'forbidden');
});

test('an existing id used with the wrong role is refused', async () => {
  // ST001 is a teen, P001 is a parent: neither id is valid for the other role.
  assert.equal(expectError(await call('list_students', { caller_id: 'ST001', role: 'parent' })), 'forbidden');
  assert.equal(expectError(await call('list_students', { caller_id: 'P001', role: 'teen' })), 'forbidden');
});

async function roster(callerId, role, args = {}) {
  const data = expectOk(await call('list_students', { caller_id: callerId, role, args }));
  return data.students.map((s) => s.student_id).sort();
}

test('list_students returns exactly the caller scope, never more', async () => {
  assert.deepEqual(await roster('P004', 'parent'), ['ST005', 'ST006']);
  assert.deepEqual(await roster('P006', 'parent'), ['ST008']);
  assert.deepEqual(await roster('P007', 'parent'), ['ST008']);
  assert.deepEqual(await roster('ST008', 'teen'), ['ST008']);
  assert.deepEqual(await roster('C01', 'coach'), ['ST001', 'ST002', 'ST005', 'ST008', 'ST012']);
});

test('list_students name filter cannot reach outside the roster', async () => {
  // ST003 ("Aarav Mehta") and ST011 (" aarav khanna") are named aarav but are
  // not P001's children, so the filter must come back empty.
  assert.deepEqual(await roster('P001', 'parent', { name: 'aarav' }), []);
});

test('a paused student stays visible to their assigned coach with paused status', async () => {
  const res = await call('list_students', { caller_id: 'C03', role: 'coach', args: {} });
  const students = expectOk(res).students;
  assert.deepEqual(
    students.map((s) => s.student_id),
    ['ST004', 'ST007', 'ST010', 'ST013', 'ST015'],
  );
  assert.equal(students.find((s) => s.student_id === 'ST013').status, 'paused');
});

test('unknown or mismatched caller identities are refused', async () => {
  const cases = [
    ['P999', 'parent'], // no such parent
    ['ST001', 'parent'], // a student id claimed as a parent
    ['C01', 'teen'], // a coach id claimed as a teen
  ];
  for (const [callerId, role] of cases) {
    const res = await call('list_students', { caller_id: callerId, role, args: {} });
    assert.equal(expectError(res), 'forbidden', `${callerId} as ${role}`);
  }
});

test('responses never carry private fields or contact details', async () => {
  const privateKeys = ['internal_note', 'phone', 'email', 'parent_ids', 'logged_by'];
  const callers = [
    ['P006', 'parent'],
    ['ST008', 'teen'],
    ['C01', 'coach'],
  ];
  for (const [callerId, role] of callers) {
    for (const tool of ['get_roadmap', 'list_sessions', 'get_progress']) {
      const res = await call(tool, { caller_id: callerId, role, args: { student_id: 'ST008' } });
      expectOk(res);

      const keys = collectKeys(res.body);
      for (const key of privateKeys) {
        assert.ok(!keys.has(key), `${tool} as ${role} ${callerId} leaked field ${key}`);
      }

      const body = JSON.stringify(res.body);
      assert.ok(!body.includes('+91-'), `${tool} as ${role} ${callerId} leaked a phone number`);
      assert.ok(!body.includes('@example.com'), `${tool} as ${role} ${callerId} leaked an email`);
    }
  }
});
