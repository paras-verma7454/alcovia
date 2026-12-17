// Argument contract: GET /tools advertises strict schemas (all-string
// properties, additionalProperties: false), so runtime rejects nulls, wrong
// types, blank required strings, unknown keys and __proto__ payloads before
// any handler runs -- with no log entry or state change.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import request from 'supertest';
import { app, call, reset, readLog, cleanupLog } from '../test-support/helpers.js';

const sampleCalls = JSON.parse(fs.readFileSync(new URL('../data/sample_calls.json', import.meta.url), 'utf8'));

beforeEach(async () => {
  await reset();
});
after(() => cleanupLog());

function expectInvalid(res, context) {
  assert.equal(res.status, 200, `${context}: unexpected HTTP ${res.status}`);
  assert.equal(res.body.ok, false, `${context}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.error.code, 'invalid_request', context);
  assert.equal(typeof res.body.error.message, 'string');
  assert.ok(res.body.error.message.trim().length > 0, `${context}: empty message`);
}

async function schemasByTool() {
  const res = await request(app).get('/tools');
  assert.equal(res.status, 200);
  return new Map(res.body.data.tools.map((t) => [t.name, t.input_schema]));
}

test('args must be an object: null, array and string are invalid_request', async () => {
  for (const args of [null, [], 'ST001']) {
    const res = await call('list_students', { caller_id: 'P001', role: 'parent', args });
    expectInvalid(res, `args=${JSON.stringify(args)}`);
  }
});

test('every tool rejects unknown argument keys', async () => {
  for (const sample of sampleCalls) {
    const args = { ...sample.request.args, unexpected: 'x' };
    const res = await call(sample.tool, { ...sample.request, args });
    expectInvalid(res, `${sample.tool} with unexpected key`);
  }
  assert.equal(readLog().length, 0);
});

test('a __proto__ key is treated as an unknown argument and does not pollute prototypes', async () => {
  const res = await request(app)
    .post('/tools/list_students')
    .set('Content-Type', 'application/json')
    .send('{"caller_id":"P001","role":"parent","args":{"__proto__":{"polluted":true}}}');
  expectInvalid(res, '__proto__ payload');
  assert.equal({}.polluted, undefined);
});

test('every declared argument rejects null, number, boolean, object and array values for every tool', async () => {
  const schemas = await schemasByTool();
  const badValues = [null, 42, true, {}, []];
  for (const sample of sampleCalls) {
    const schema = schemas.get(sample.tool);
    for (const key of Object.keys(schema.properties)) {
      for (const value of badValues) {
        const res = await call(sample.tool, {
          ...sample.request,
          args: { ...sample.request.args, [key]: value },
        });
        expectInvalid(res, `${sample.tool}.${key}=${JSON.stringify(value)}`);
      }
    }
  }
  assert.equal(readLog().length, 0);
});

test('blank required strings are invalid_request for every tool', async () => {
  const schemas = await schemasByTool();
  for (const sample of sampleCalls) {
    const schema = schemas.get(sample.tool);
    for (const key of schema.required) {
      const res = await call(sample.tool, {
        ...sample.request,
        args: { ...sample.request.args, [key]: '   ' },
      });
      expectInvalid(res, `${sample.tool}.${key} blank`);
    }
  }
  assert.equal(readLog().length, 0);
});

test('maxLength is enforced by the argument contract before the handler runs', async () => {
  const summary = await call('escalate_to_coach', {
    caller_id: 'P009',
    role: 'parent',
    args: { student_id: 'ST009', reason: 'mentor_change', summary: 'x'.repeat(2001) },
  });
  expectInvalid(summary, 'summary over maxLength');

  const text = await call('log_feedback', {
    caller_id: 'ST010',
    role: 'teen',
    args: { student_id: 'ST010', text: 'x'.repeat(4001) },
  });
  expectInvalid(text, 'text over maxLength');
  assert.equal(readLog().length, 0);
});

test('strings exactly at maxLength are accepted', async () => {
  const summary = await call('escalate_to_coach', {
    caller_id: 'P009',
    role: 'parent',
    args: { student_id: 'ST009', reason: 'mentor_change', summary: 'x'.repeat(2000) },
  });
  assert.equal(summary.body.ok, true, JSON.stringify(summary.body));

  const text = await call('log_feedback', {
    caller_id: 'ST010',
    role: 'teen',
    args: { student_id: 'ST010', text: 'y'.repeat(4000) },
  });
  assert.equal(text.body.ok, true, JSON.stringify(text.body));
  assert.equal(readLog().length, 2);
});

test('strings are trimmed before handlers see them', async () => {
  const res = await call('log_feedback', {
    caller_id: 'ST010',
    role: 'teen',
    args: { student_id: 'ST010', text: '  padded feedback  ' },
  });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(readLog()[0].args.text, 'padded feedback');
});

test('request-shape validation runs before caller scope checks', async () => {
  // P001 may only act for ST001; ST002 is out of scope, but malformed args fail first.
  const malformed = await call('get_roadmap', {
    caller_id: 'P001',
    role: 'parent',
    args: { student_id: 'ST002', unexpected: 'x' },
  });
  expectInvalid(malformed, 'out-of-scope caller with malformed args');

  const valid = await call('get_roadmap', {
    caller_id: 'P001',
    role: 'parent',
    args: { student_id: 'ST002' },
  });
  assert.equal(valid.status, 200);
  assert.equal(valid.body.ok, false);
  assert.equal(valid.body.error.code, 'forbidden');
});
