// Shared test helper. Each test file runs in its own node --test process, and
// each process gets a private action-log file so parallel files never share
// state (the service truncates its log on every load/reset).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';

const logPath = path.join(os.tmpdir(), `alcovia-actions-${process.pid}.jsonl`);
process.env.ACTION_LOG_PATH = logPath;

export const app = createApp();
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
