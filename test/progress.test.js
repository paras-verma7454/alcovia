// get_progress: replaying the sample call, normalizing mixed dataset date
// formats, range filtering (inclusive), dirty student ids, sorting, and the
// output allowlist (no logged_by).

import fs from 'node:fs';
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { call, reset, cleanupLog } from '../test-support/helpers.js';

const sampleCalls = JSON.parse(fs.readFileSync(new URL('../data/sample_calls.json', import.meta.url), 'utf8'));
const progressSample = sampleCalls.find((c) => c.tool === 'get_progress');

beforeEach(async () => {
  await reset();
});
after(() => cleanupLog());

const progress = (callerId, role, args) => call('get_progress', { caller_id: callerId, role, args });
const entries = (res) => res.body.data.entries;

function expectError(res, code) {
  assert.equal(res.body.ok, false);
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, 'string');
  assert.ok(res.body.error.message.length > 0);
}

test('replays the sample get_progress call exactly (P012 / ST012)', async () => {
  const res = await progress('P012', 'parent', { student_id: 'ST012', from: '2026-11-01', to: '2026-12-21' });
  assert.equal(res.body.ok, true);
  assert.deepEqual(entries(res).map((e) => e.log_id), ['L045', 'L046', 'L047', 'L048']);
  assert.deepEqual(res.body.data, progressSample.response.data);
});

// --- mixed date formats ------------------------------------------------------

test("normalizes ST002's 17/12/2026 entry (L006) to 2026-12-17", async () => {
  const res = await progress('P002', 'parent', { student_id: 'ST002', from: '2026-12-01', to: '2026-12-31' });
  assert.equal(res.body.ok, true);
  const l006 = entries(res).find((e) => e.log_id === 'L006');
  assert.ok(l006, 'L006 should be inside the December range');
  assert.equal(l006.date, '2026-12-17');
});

test("normalizes ST011's 09/11/2026 entry (L042) to 2026-11-09", async () => {
  const res = await progress('P011', 'parent', { student_id: 'ST011' });
  const l042 = entries(res).find((e) => e.log_id === 'L042');
  assert.ok(l042);
  assert.equal(l042.date, '2026-11-09');
});

test("normalizes ST006's 07/12/2026 entry (L023) to 2026-12-07", async () => {
  const res = await progress('P004', 'parent', { student_id: 'ST006' });
  const l023 = entries(res).find((e) => e.log_id === 'L023');
  assert.ok(l023);
  assert.equal(l023.date, '2026-12-07');
});

// --- dirty ids ---------------------------------------------------------------

test("attributes the lowercase 'st003' log (L010) to ST003", async () => {
  const res = await progress('P003', 'parent', { student_id: 'ST003' });
  assert.equal(res.body.ok, true);
  const l010 = entries(res).find((e) => e.log_id === 'L010');
  assert.ok(l010, 'L010 should be returned for ST003');
  assert.equal(l010.student_id, 'ST003');
  assert.equal(l010.date, '2026-11-02');
});

// --- sorting -----------------------------------------------------------------

test('entries are sorted by date ascending', async () => {
  const res = await progress('P002', 'parent', { student_id: 'ST002' });
  const rows = entries(res);
  assert.deepEqual(rows.map((e) => e.log_id), ['L008', 'L007', 'L005', 'L006', 'L057']);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i - 1].date <= rows[i].date, `expected ${rows[i - 1].date} <= ${rows[i].date}`);
  }
});

// --- argument validation -----------------------------------------------------

test('from > to is invalid_request', async () => {
  const res = await progress('P002', 'parent', { student_id: 'ST002', from: '2026-12-31', to: '2026-12-01' });
  expectError(res, 'invalid_request');
});

test("a non-ISO from date ('17/12/2026') is invalid_request", async () => {
  const res = await progress('P002', 'parent', { student_id: 'ST002', from: '17/12/2026' });
  expectError(res, 'invalid_request');
});

// --- empty result ------------------------------------------------------------

test('ST015 has no logs: ok with an empty entries list', async () => {
  const res = await progress('P015', 'parent', { student_id: 'ST015' });
  assert.equal(res.body.ok, true);
  assert.deepEqual(entries(res), []);

  const ranged = await progress('P015', 'parent', { student_id: 'ST015', from: '2026-01-01', to: '2026-12-31' });
  assert.equal(ranged.body.ok, true);
  assert.deepEqual(entries(ranged), []);
});

// --- output allowlist --------------------------------------------------------

test('entries never contain logged_by (exact projected shape)', async () => {
  const calls = [
    ['P002', 'parent', { student_id: 'ST002' }],
    ['P012', 'parent', { student_id: 'ST012', from: '2026-11-01', to: '2026-12-21' }],
    ['P003', 'parent', { student_id: 'ST003' }],
  ];
  for (const [callerId, role, args] of calls) {
    const res = await progress(callerId, role, args);
    assert.equal(res.body.ok, true);
    assert.ok(entries(res).length > 0);
    for (const entry of entries(res)) {
      assert.deepEqual(Object.keys(entry).sort(), ['date', 'log_id', 'student_id', 'text']);
      assert.ok(!('logged_by' in entry));
    }
  }
});
