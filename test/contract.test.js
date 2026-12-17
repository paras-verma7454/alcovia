// The public contract: GET /tools advertises exactly the eight assignment
// tools with strict, self-describing schemas, and every recorded sample call in
// data/sample_calls.json replays to the documented response.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import request from 'supertest';
import { app, call, reset, cleanupLog } from '../test-support/helpers.js';

const readData = (name) =>
  JSON.parse(fs.readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

const EXPECTED_REQUIRED = {
  list_students: [],
  get_roadmap: ['student_id'],
  list_sessions: ['student_id'],
  get_progress: ['student_id'],
  search_faqs: ['query'],
  reschedule_session: ['session_id', 'new_datetime'],
  escalate_to_coach: ['student_id', 'reason', 'summary'],
  log_feedback: ['student_id', 'text'],
};

beforeEach(async () => {
  await reset();
});
after(() => cleanupLog());

test('GET /tools lists exactly the eight assignment tools with strict schemas', async () => {
  const res = await request(app).get('/tools');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  const tools = res.body.data.tools;
  assert.equal(tools.length, 8);
  assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(EXPECTED_REQUIRED).sort());

  for (const tool of tools) {
    assert.equal(typeof tool.name, 'string');
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 0, `${tool.name} has a description`);

    const schema = tool.input_schema;
    assert.equal(schema.type, 'object', `${tool.name}: schema type is object`);
    assert.equal(schema.additionalProperties, false, `${tool.name}: rejects unknown properties`);
    assert.equal(typeof schema.properties, 'object', `${tool.name}: has a properties object`);
    assert.ok(schema.properties !== null && !Array.isArray(schema.properties));
    assert.ok(Array.isArray(schema.required), `${tool.name}: required is an array`);
    assert.deepEqual(schema.required, EXPECTED_REQUIRED[tool.name], `${tool.name}: required args`);
    for (const arg of schema.required) {
      assert.ok(schema.properties[arg], `${tool.name}: ${arg} is declared in properties`);
    }
  }
});

// One test per recorded sample so beforeEach's reset isolates every replay
// (reschedule mutates S005; task/feedback ids are deterministic after reset).
for (const sample of readData('sample_calls.json')) {
  test(`sample call replays: ${sample.tool}`, async () => {
    const res = await call(sample.tool, sample.request);
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true, JSON.stringify(res.body));

    if (sample.tool === 'search_faqs') {
      // The sample's note allows extra relevant results after the top hit, so
      // only the best match and the audience rules are contractual.
      const results = res.body.data.results;
      assert.ok(results.length >= 1);
      assert.equal(results[0].faq_id, 'F004');

      const faqs = new Map(readData('faqs.json').map((f) => [f.faq_id, f]));
      for (const result of results) {
        const source = faqs.get(result.faq_id);
        assert.ok(source, `${result.faq_id} comes from data/faqs.json`);
        assert.notEqual(source.audience, 'internal', `teen caller must not receive internal FAQ ${result.faq_id}`);
      }
    } else {
      assert.deepEqual(res.body.data, sample.response.data);
    }
  });
}
