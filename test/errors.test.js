// Errors: every failure is the same envelope, with one of exactly four codes
// and a model-readable message. Domain errors stay HTTP 200; only unknown
// tools/routes (404) and unparseable JSON (400) change the status.

import { test, beforeEach, after } from 'node:test';
import request from 'supertest';
import { app, call, reset, cleanupLog, expectError } from '../test-support/helpers.js';

beforeEach(async () => {
  await reset();
});

after(() => cleanupLog());

test('unknown tool name returns HTTP 404 with a not_found envelope', async () => {
  expectError(await call('no_such_tool', {}), 'not_found', 404);
});

test('unknown route returns HTTP 404 with the same envelope', async () => {
  expectError(await request(app).get('/nope'), 'not_found', 404);
});

test('malformed JSON body returns HTTP 400 with invalid_request', async () => {
  const res = await request(app)
    .post('/tools/list_students')
    .set('Content-Type', 'application/json')
    .send('{bad');
  expectError(res, 'invalid_request', 400);
});

test('missing or invalid request fields are invalid_request', async () => {
  const bodies = [
    { role: 'parent', args: {} }, // missing caller_id
    { caller_id: 'P001', args: {} }, // missing role
    { caller_id: 'P001', role: 'admin', args: {} }, // unknown role
    { caller_id: 'P001', role: 'parent', args: [] }, // args must be an object
  ];
  for (const body of bodies) {
    expectError(await call('list_students', body), 'invalid_request');
  }
});

test('unknown student is not_found while an existing out-of-scope student is forbidden', async () => {
  const unknown = await call('get_roadmap', {
    caller_id: 'P001',
    role: 'parent',
    args: { student_id: 'ST999' },
  });
  expectError(unknown, 'not_found');

  const outOfScope = await call('get_roadmap', {
    caller_id: 'P001',
    role: 'parent',
    args: { student_id: 'ST002' },
  });
  expectError(outOfScope, 'forbidden');
});

test('unknown session id is not_found', async () => {
  const res = await call('reschedule_session', {
    caller_id: 'P001',
    role: 'parent',
    args: { session_id: 'S999', new_datetime: '2026-12-28T17:30:00+05:30' },
  });
  expectError(res, 'not_found');
});

test('every failure uses one of the four codes with a readable message', async () => {
  const cases = [
    ['no_such_tool', {}, 404],
    ['get_roadmap', { caller_id: 'P999', role: 'parent', args: { student_id: 'ST001' } }, 200],
    ['get_roadmap', { caller_id: 'P001', role: 'parent', args: { student_id: 'ST002' } }, 200],
    ['get_roadmap', { caller_id: 'P001', role: 'parent', args: { student_id: 'ST999' } }, 200],
    ['get_roadmap', { caller_id: 'P001', role: 'parent', args: {} }, 200],
    ['list_sessions', { caller_id: 'P001', role: 'parent', args: { student_id: 'ST001', status: 'whenever' } }, 200],
    [
      'reschedule_session',
      { caller_id: 'P001', role: 'parent', args: { session_id: 'S999', new_datetime: '2026-12-28T17:30:00+05:30' } },
      200,
    ],
    ['search_faqs', { caller_id: 'P001', role: 'parent', args: { query: '   ' } }, 200],
  ];
  for (const [tool, body, status] of cases) {
    expectError(await call(tool, body), undefined, status);
  }
});
