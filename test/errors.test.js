// Errors: every failure is the same envelope, with one of exactly four codes
// and a model-readable message. Domain errors stay HTTP 200; only unknown
// tools/routes (404) and unparseable JSON (400) change the status.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, call, reset, cleanupLog } from '../test-support/helpers.js';

const ALLOWED_CODES = ['forbidden', 'not_found', 'invalid_request', 'needs_clarification'];

beforeEach(async () => {
  await reset();
});

after(() => cleanupLog());

/** Assert the failure envelope shape and return the error code. */
function assertErrorEnvelope(body) {
  assert.equal(body.ok, false, JSON.stringify(body));
  assert.deepEqual(Object.keys(body).sort(), ['error', 'ok']);
  assert.ok(body.error && typeof body.error === 'object', 'error must be an object');
  assert.ok(ALLOWED_CODES.includes(body.error.code), `unexpected code: ${body.error.code}`);
  assert.equal(typeof body.error.message, 'string');
  assert.ok(body.error.message.trim().length > 0, 'error message must be non-empty');
  return body.error.code;
}

test('unknown tool name returns HTTP 404 with a not_found envelope', async () => {
  const res = await call('no_such_tool', {});
  assert.equal(res.status, 404);
  assert.equal(assertErrorEnvelope(res.body), 'not_found');
  assert.equal(typeof res.body.error.message, 'string');
});

test('unknown route returns HTTP 404 with the same envelope', async () => {
  const res = await request(app).get('/nope');
  assert.equal(res.status, 404);
  assert.equal(assertErrorEnvelope(res.body), 'not_found');
});

test('malformed JSON body returns HTTP 400 with invalid_request', async () => {
  const res = await request(app)
    .post('/tools/list_students')
    .set('Content-Type', 'application/json')
    .send('{bad');
  assert.equal(res.status, 400);
  assert.equal(assertErrorEnvelope(res.body), 'invalid_request');
});

test('missing or invalid request fields are invalid_request', async () => {
  const bodies = [
    { role: 'parent', args: {} }, // missing caller_id
    { caller_id: 'P001', args: {} }, // missing role
    { caller_id: 'P001', role: 'admin', args: {} }, // unknown role
    { caller_id: 'P001', role: 'parent', args: [] }, // args must be an object
  ];
  for (const body of bodies) {
    const res = await call('list_students', body);
    assert.equal(res.status, 200);
    assert.equal(assertErrorEnvelope(res.body), 'invalid_request', JSON.stringify(body));
  }
});

test('unknown student is not_found while an existing out-of-scope student is forbidden', async () => {
  const unknown = await call('get_roadmap', {
    caller_id: 'P001',
    role: 'parent',
    args: { student_id: 'ST999' },
  });
  assert.equal(unknown.status, 200);
  assert.equal(assertErrorEnvelope(unknown.body), 'not_found');

  const outOfScope = await call('get_roadmap', {
    caller_id: 'P001',
    role: 'parent',
    args: { student_id: 'ST002' },
  });
  assert.equal(outOfScope.status, 200);
  assert.equal(assertErrorEnvelope(outOfScope.body), 'forbidden');
});

test('unknown session id is not_found', async () => {
  const res = await call('reschedule_session', {
    caller_id: 'P001',
    role: 'parent',
    args: { session_id: 'S999', new_datetime: '2026-12-28T17:30:00+05:30' },
  });
  assert.equal(res.status, 200);
  assert.equal(assertErrorEnvelope(res.body), 'not_found');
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
    const res = await call(tool, body);
    assert.equal(res.status, status, `${tool} ${JSON.stringify(body)}`);
    assertErrorEnvelope(res.body);
  }
});
