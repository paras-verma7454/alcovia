// Identity and scope: caller_id + role is the only source of authority, and
// student access distinguishes in-scope, existing-but-out-of-scope and unknown.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCaller, assertStudentAccess } from '../../src/identity.js';
import { ToolError } from '../../src/errors.js';

const db = {
  students: [
    { student_id: 'ST001', status: 'active' },
    { student_id: 'ST002', status: 'paused' },
  ],
  parents: [{ parent_id: 'P001', student_ids: ['ST001'] }],
  coaches: [{ coach_id: 'C01', student_ids: ['ST001', 'ST002'] }],
};

function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ToolError, `expected ToolError, got ${err?.name}`);
    assert.equal(err.code, code);
    return true;
  });
}

test('scopes come from the caller record and ids are normalized', () => {
  const teen = resolveCaller(db, ' st001 ', 'teen');
  assert.equal(teen.id, 'ST001');
  assert.deepEqual([...teen.studentIds], ['ST001']);

  const parent = resolveCaller(db, 'p001', 'parent');
  assert.deepEqual([...parent.studentIds], ['ST001']);

  const coach = resolveCaller(db, 'C01', 'coach');
  assert.deepEqual([...coach.studentIds].sort(), ['ST001', 'ST002']);
});

test('an unknown role or missing caller id is invalid_request', () => {
  expectCode(() => resolveCaller(db, 'P001', 'admin'), 'invalid_request');
  expectCode(() => resolveCaller(db, 'P001', undefined), 'invalid_request');
  expectCode(() => resolveCaller(db, '', 'parent'), 'invalid_request');
});

test('unknown accounts and ids used with the wrong role are forbidden', () => {
  expectCode(() => resolveCaller(db, 'P999', 'parent'), 'forbidden');
  expectCode(() => resolveCaller(db, 'ST999', 'teen'), 'forbidden');
  expectCode(() => resolveCaller(db, 'C99', 'coach'), 'forbidden');
  expectCode(() => resolveCaller(db, 'ST001', 'parent'), 'forbidden');
  expectCode(() => resolveCaller(db, 'P001', 'teen'), 'forbidden');
});

test('student access separates in-scope, out-of-scope and unknown ids', () => {
  const parent = resolveCaller(db, 'P001', 'parent');
  assert.equal(assertStudentAccess(db, parent, ' st001 '), 'ST001');
  expectCode(() => assertStudentAccess(db, parent, 'ST002'), 'forbidden');
  expectCode(() => assertStudentAccess(db, parent, 'ST999'), 'not_found');
  expectCode(() => assertStudentAccess(db, parent, ''), 'invalid_request');
  expectCode(() => assertStudentAccess(db, parent, null), 'invalid_request');
});

test('a scoped id that does not exist is not_found, and paused students stay in scope', () => {
  const dangling = { role: 'parent', id: 'P002', studentIds: new Set(['ST999']) };
  expectCode(() => assertStudentAccess(db, dangling, 'ST999'), 'not_found');

  const coach = resolveCaller(db, 'C01', 'coach');
  assert.equal(assertStudentAccess(db, coach, 'ST002'), 'ST002');
});
