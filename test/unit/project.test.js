// Output projection is the privacy chokepoint: every projection is an explicit
// allowlist, so a row stuffed with private fields must still serialize to
// exactly the public shape. These tests feed each projector a hostile row.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  projectStudent,
  projectSession,
  projectRoadmap,
  projectProgress,
  projectFaq,
} from '../../src/project.js';

const SECRET = 'PRIVATE-MARKER';
const privateFields = {
  internal_note: SECRET,
  phone: '+91-9999999999',
  email: 'x@example.com',
  parent_ids: ['P001'],
  logged_by: 'C01',
  audience: 'internal',
  category: SECRET,
  mentor_id: 'M01',
};

const keys = (obj) => Object.keys(obj).sort();

function assertNoPrivateData(projected) {
  const body = JSON.stringify(projected);
  assert.ok(!body.includes(SECRET), 'private marker leaked');
  assert.ok(!body.includes('+91-'), 'phone leaked');
  assert.ok(!body.includes('@example.com'), 'email leaked');
}

test('projectStudent keeps only the public student fields', () => {
  const student = projectStudent({
    student_id: 'ST001',
    name: 'Aarav Khanna',
    grade: 8,
    coach_id: 'C01',
    status: 'active',
    ...privateFields,
  });
  assert.deepEqual(keys(student), ['coach_id', 'grade', 'name', 'status', 'student_id']);
  assertNoPrivateData(student);
});

test('projectSession keeps only family-safe session fields and never internal_note', () => {
  const session = projectSession({
    session_id: 'S001',
    student_id: 'ST001',
    type: 'mentor_1on1',
    mentor_name: 'Karan Oberoi',
    start: '2026-12-22T18:00:00+05:30',
    duration_min: 45,
    status: 'scheduled',
    summary_for_family: 'Worked on the career shortlist.',
    ...privateFields,
  });
  assert.deepEqual(keys(session), [
    'duration_min',
    'mentor_name',
    'session_id',
    'start',
    'status',
    'student_id',
    'summary',
    'type',
  ]);
  assert.equal(session.summary, 'Worked on the career shortlist.');
  assertNoPrivateData(session);

  assert.equal(projectSession({ session_id: 'S002' }).summary, null, 'missing summary becomes null');
});

test('projectRoadmap allowlists the goal and milestone fields recursively', () => {
  const roadmap = projectRoadmap({
    student_id: 'ST001',
    updated_at: '2026-12-01',
    goals: [
      {
        goal_id: 'G1',
        title: 'Career',
        internal_note: SECRET,
        milestones: [
          {
            milestone_id: 'M1',
            title: 'Shortlist paths',
            status: 'done',
            due_date: '2026-12-01',
            internal_note: SECRET,
          },
        ],
      },
    ],
  });
  assert.deepEqual(keys(roadmap), ['goals', 'student_id', 'updated_at']);
  assert.deepEqual(keys(roadmap.goals[0]), ['goal_id', 'milestones', 'title']);
  assert.deepEqual(keys(roadmap.goals[0].milestones[0]), ['due_date', 'milestone_id', 'status', 'title']);
  assertNoPrivateData(roadmap);

  assert.deepEqual(projectRoadmap({ student_id: 'ST002' }).goals, [], 'missing goals becomes an empty list');
});

test('projectProgress returns the parsed date, falling back to the raw value', () => {
  const progress = projectProgress({
    log_id: 'L001',
    student_id: 'ST001',
    date: '17/12/2026',
    parsedDate: '2026-12-17',
    text: 'Finished the exercise.',
    ...privateFields,
  });
  assert.deepEqual(keys(progress), ['date', 'log_id', 'student_id', 'text']);
  assert.equal(progress.date, '2026-12-17');
  assertNoPrivateData(progress);

  assert.equal(projectProgress({ log_id: 'L002', date: 'not a date', parsedDate: null }).date, 'not a date');
});

test('projectFaq keeps the answer fields but not audience or category', () => {
  const faq = projectFaq({
    faq_id: 'F001',
    question: 'How do I reschedule?',
    answer: 'With notice.',
    updated_at: '2026-09-01',
    ...privateFields,
  });
  assert.deepEqual(keys(faq), ['answer', 'faq_id', 'question', 'updated_at']);
  assertNoPrivateData(faq);
});
