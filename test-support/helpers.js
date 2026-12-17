// Shared test helper. Each test file runs in its own node --test process, and
// each process gets a private store (and action-log file) so parallel files
// never share state.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';

const logPath = path.join(os.tmpdir(), `alcovia-actions-${process.pid}.jsonl`);

export const store = createStore({ actionLogPath: logPath });
export const app = createApp({ store });
export const logFile = logPath;

/** POST a tool call. */
export const call = (tool, body) => request(app).post(`/tools/${tool}`).send(body);

/** Restore the dataset and clear the action log. */
export const reset = () => request(app).post('/reset');

/** All action-log lines as parsed objects. */
export function readLog() {
  if (!fs.existsSync(logPath)) return [];
  return fs
    .readFileSync(logPath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Remove this process's temp log file (called from after() and on exit). */
export function cleanupLog() {
  if (fs.existsSync(logPath)) fs.unlinkSync(logPath);
}

process.on('exit', cleanupLog);

/** Recursively collect every key that appears anywhere in a JSON value. */
export function collectKeys(value, keys = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      keys.add(key);
      collectKeys(inner, keys);
    }
  }
  return keys;
}

const ALLOWED_ERROR_CODES = new Set(['forbidden', 'not_found', 'invalid_request', 'needs_clarification']);

/** Assert a successful tool call (HTTP 200 + ok:true) and return its data. */
export function expectOk(res) {
  assert.equal(res.status, 200, `unexpected HTTP ${res.status}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  return res.body.data;
}

/**
 * Assert the shared error envelope (HTTP 200 by default; pass a status for
 * 404/400 contract cases), optionally pin the code, and return the code.
 */
export function expectError(res, code, status = 200) {
  assert.equal(res.status, status, `unexpected HTTP ${res.status}: ${JSON.stringify(res.body)}`);
  assert.deepEqual(Object.keys(res.body).sort(), ['error', 'ok'], JSON.stringify(res.body));
  assert.equal(res.body.ok, false, JSON.stringify(res.body));

  const error = res.body.error;
  assert.ok(error && typeof error === 'object', 'error must be an object');
  assert.ok(ALLOWED_ERROR_CODES.has(error.code), `unexpected code: ${error.code}`);
  assert.equal(typeof error.message, 'string');
  assert.ok(error.message.trim().length > 0, 'error message must be non-empty');

  if (code !== undefined) assert.equal(error.code, code);
  return error.code;
}
