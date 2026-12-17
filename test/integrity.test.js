// Dataset integrity: the load-time gate rejects dangling references,
// asymmetric links, duplicate ids and impossible values, and reports every
// problem at once. The shipped dataset must pass (the store's own tests prove
// that on every run); these fixtures exercise each check in isolation.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertDatasetIntegrity } from '../src/integrity.js';
import { createStore } from '../src/store.js';

function validDb() {
  return {
    meta: { now: '2026-12-21T10:00:00+05:30', timezone: 'Asia/Kolkata' },
    nowMs: Date.parse('2026-12-21T10:00:00+05:30'),
    students: [{ student_id: 'ST001', coach_id: 'C01', parent_ids: ['P001'], status: 'active' }],
    parents: [{ parent_id: 'P001', student_ids: ['ST001'] }],
    coaches: [{ coach_id: 'C01', student_ids: ['ST001'] }],
    roadmaps: [{ student_id: 'ST001' }],
    sessions: [
      {
        session_id: 'S001',
        student_id: 'ST001',
        mentor_id: 'M01',
        mentor_name: 'Meera',
        start: '2026-12-22T10:00:00+05:30',
        startMs: Date.parse('2026-12-22T10:00:00+05:30'),
        duration_min: 45,
        status: 'scheduled',
      },
    ],
    progressLogs: [{ log_id: 'L001', student_id: 'ST001', date: '2026-12-01', parsedDate: '2026-12-01' }],
    faqs: [{ faq_id: 'F001' }],
  };
}

function expectProblem(mutate, pattern) {
  const db = validDb();
  mutate(db);
  assert.throws(
    () => assertDatasetIntegrity(db),
    (err) => {
      assert.match(err.message, /Dataset integrity check failed/);
      assert.match(err.message, pattern);
      return true;
    },
  );
}

test('a consistent dataset passes', () => {
  assert.doesNotThrow(() => assertDatasetIntegrity(validDb()));
});

test('identical duplicate rows are allowed (the S057 case)', () => {
  const db = validDb();
  db.sessions.push({ ...db.sessions[0] });
  db.progressLogs.push({ ...db.progressLogs[0] });
  assert.doesNotThrow(() => assertDatasetIntegrity(db));
});

test('conflicting duplicate rows are rejected', () => {
  expectProblem((db) => db.sessions.push({ ...db.sessions[0], duration_min: 30 }), /duplicate session_id S001/);
});

test('dangling coach, parent and student references are reported', () => {
  expectProblem((db) => { db.students[0].coach_id = 'C99'; }, /unknown coach C99/);
  expectProblem((db) => { db.students[0].parent_ids = ['P999']; }, /unknown parent P999/);
  expectProblem((db) => { db.parents[0].student_ids = ['ST999']; }, /parents P001 references unknown student ST999/);
  expectProblem((db) => { db.coaches[0].student_ids = ['ST999']; }, /coaches C01 references unknown student ST999/);
  expectProblem((db) => { db.roadmaps[0].student_id = 'ST999'; }, /roadmaps references unknown student ST999/);
  expectProblem((db) => { db.sessions[0].student_id = 'ST999'; }, /sessions S001 references unknown student ST999/);
  expectProblem((db) => { db.progressLogs[0].student_id = 'ST999'; }, /progress_logs L001 references unknown student ST999/);
});

test('one-sided parent and coach links are reported', () => {
  expectProblem((db) => { db.parents[0].student_ids = []; }, /that parent does not list the student/);
  expectProblem((db) => { db.coaches[0].student_ids = []; }, /that coach does not list the student/);
});

test('duplicate ids and repeated ids inside a relationship list are reported', () => {
  expectProblem((db) => db.students.push({ ...db.students[0] }), /duplicate student_id ST001/);
  expectProblem((db) => { db.students[0].parent_ids = ['P001', 'P001']; }, /repeats an id in parent_ids/);
});

test('impossible session and student values are reported', () => {
  expectProblem((db) => { db.sessions[0].status = 'moved'; }, /unknown status "moved"/);
  expectProblem((db) => { db.sessions[0].startMs = null; }, /unparseable start/);
  expectProblem((db) => { db.sessions[0].duration_min = 0; }, /invalid duration_min/);
  expectProblem((db) => { db.students[0].status = 'gone'; }, /unknown status "gone"/);
  expectProblem((db) => { db.sessions[0].mentor_id = ''; }, /has no mentor_id/);
});

test('one mentor id cannot have two names', () => {
  expectProblem(
    (db) => db.sessions.push({ ...db.sessions[0], session_id: 'S002', mentor_name: 'Someone else' }),
    /mentor M01 has conflicting names/,
  );
});

test('the store refuses to load a data directory with a broken reference', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alcovia-broken-'));
  const dataDir = path.join(root, 'data');
  const logPath = path.join(root, 'actions.jsonl');
  try {
    fs.cpSync(fileURLToPath(new URL('../data', import.meta.url)), dataDir, { recursive: true });

    const studentsFile = path.join(dataDir, 'students.json');
    const students = JSON.parse(fs.readFileSync(studentsFile, 'utf8'));
    students[0].coach_id = 'C99';
    fs.writeFileSync(studentsFile, JSON.stringify(students));

    const store = createStore({ dataDir, actionLogPath: logPath });
    assert.throws(() => store.load(), /Dataset integrity check failed[\s\S]*unknown coach C99/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
