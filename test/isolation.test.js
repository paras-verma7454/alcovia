// Store isolation: two apps in one process never share ids, counters or the
// monthly reschedule allowance. This is what the old module-global store could
// not guarantee.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';
import { monthKeyOf } from '../src/reschedulePolicy.js';
import { expectOk } from '../test-support/helpers.js';

const tempLog = (label) => path.join(os.tmpdir(), `alcovia-isolation-${process.pid}-${label}.jsonl`);

test('two stores in one process keep separate ids and reschedule allowances', async () => {
  const logA = tempLog('a');
  const logB = tempLog('b');
  const storeA = createStore({ actionLogPath: logA });
  const storeB = createStore({ actionLogPath: logB });
  const appA = createApp({ store: storeA });
  const appB = createApp({ store: storeB });

  try {
    const escalate = (app) =>
      request(app).post('/tools/escalate_to_coach').send({
        caller_id: 'P009',
        role: 'parent',
        args: { student_id: 'ST009', reason: 'isolation', summary: 'two stores in one process' },
      });

    assert.equal(expectOk(await escalate(appA)).task.task_id, 'T-0001');
    assert.equal(expectOk(await escalate(appA)).task.task_id, 'T-0002');
    assert.equal(expectOk(await escalate(appB)).task.task_id, 'T-0001');

    const reschedule = (app) =>
      request(app).post('/tools/reschedule_session').send({
        caller_id: 'P014',
        role: 'parent',
        args: { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' },
      });

    expectOk(await reschedule(appA));
    const monthKey = monthKeyOf(storeA.getNowMs(), storeA.getDb().meta.timezone);
    assert.equal(storeA.getMonthlyRescheduleCount(monthKey, 'ST014'), 1);
    assert.equal(storeB.getMonthlyRescheduleCount(monthKey, 'ST014'), 0, 'B is untouched by A');

    expectOk(await reschedule(appB));
    assert.equal(storeB.getMonthlyRescheduleCount(monthKey, 'ST014'), 1);
  } finally {
    for (const file of [logA, logB]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  }
});
