// In-memory store: loads the dataset once, keeps a pristine snapshot for
// /reset, and owns every mutation plus the action log. Handlers never touch
// the filesystem or the raw JSON themselves.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normId, cleanName, normName, toIsoDate, parseInstant } from './normalize.js';

// Defaults are anchored to the project root, not process.cwd(), so the server
// works when started as `node <path>/src/server.js` from any directory.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = () => process.env.DATA_DIR ?? path.join(PROJECT_ROOT, 'data');
const actionLogPath = () => process.env.ACTION_LOG_PATH ?? path.join(PROJECT_ROOT, 'actions_log.jsonl');

let pristine = null;
let db = null;
let counters = { task: 0, feedback: 0 };
// Successful reschedules this month, keyed by "<YYYY-MM>|<student_id>". Reset
// with the dataset so /reset also resets the monthly policy allowance.
// Full action history remains in actions_log.jsonl.
const rescheduleCounts = new Map();

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(dataDir(), name), 'utf8'));
}

function build() {
  const meta = readJson('meta.json');

  const students = readJson('students.json').map((s) => ({
    ...s,
    student_id: normId(s.student_id),
    name: cleanName(s.name),
    coach_id: normId(s.coach_id),
    parent_ids: (s.parent_ids ?? []).map(normId),
  }));

  const parents = readJson('parents.json').map((p) => ({
    ...p,
    parent_id: normId(p.parent_id),
    student_ids: (p.student_ids ?? []).map(normId),
  }));

  const coaches = readJson('coaches.json').map((c) => ({
    ...c,
    coach_id: normId(c.coach_id),
    student_ids: (c.student_ids ?? []).map(normId),
  }));

  const roadmaps = readJson('roadmaps.json').map((r) => ({ ...r, student_id: normId(r.student_id) }));

  const sessions = [];
  const seenSessions = new Set();
  for (const s of readJson('sessions.json')) {
    const id = normId(s.session_id);
    if (seenSessions.has(id)) continue; // S057 appears twice in the dataset
    seenSessions.add(id);
    sessions.push({
      ...s,
      session_id: id,
      student_id: normId(s.student_id),
      startMs: parseInstant(s.start),
    });
  }

  const seenLogs = new Set();
  const progressLogs = [];
  for (const l of readJson('progress_logs.json')) {
    const id = normId(l.log_id);
    if (seenLogs.has(id)) continue;
    seenLogs.add(id);
    const date = toIsoDate(l.date);
    progressLogs.push({
      ...l,
      log_id: id,
      student_id: normId(l.student_id),
      date: date ?? l.date, // keep raw if unparseable; excluded from range filters
      parsedDate: date,
    });
  }

  // Stale FAQ duplicates: same question, conflicting answers. Newest wins.
  const faqByQuestion = new Map();
  for (const f of readJson('faqs.json')) {
    const key = normName(f.question);
    const current = faqByQuestion.get(key);
    if (!current || String(f.updated_at) > String(current.updated_at)) faqByQuestion.set(key, f);
  }
  const faqs = [...faqByQuestion.values()];

  return { meta, nowMs: parseInstant(meta.now), students, parents, coaches, roadmaps, sessions, progressLogs, faqs };
}

function truncateLog() {
  fs.writeFileSync(actionLogPath(), '');
}

export function load() {
  db = build();
  pristine = structuredClone(db);
  counters = { task: 0, feedback: 0 };
  rescheduleCounts.clear();
  truncateLog();
  return db;
}

export function reset() {
  if (!pristine) return load();
  db = structuredClone(pristine);
  counters = { task: 0, feedback: 0 };
  rescheduleCounts.clear();
  truncateLog();
  return db;
}

export const getDb = () => db;
export const getNowMs = () => db.nowMs;
export const getNowIso = () => db.meta.now;

export function findStudent(id) {
  return db.students.find((s) => s.student_id === id);
}

export function findSession(id) {
  return db.sessions.find((s) => s.session_id === id);
}

export function findRoadmap(studentId) {
  return db.roadmaps.find((r) => r.student_id === studentId);
}

/** Replace a session with an updated copy so no held reference is mutated in place. */
export function updateSession(id, patch) {
  const index = db.sessions.findIndex((s) => s.session_id === id);
  if (index === -1) return null;
  const updated = { ...db.sessions[index], ...patch };
  if (patch.start !== undefined) updated.startMs = parseInstant(patch.start);
  db.sessions[index] = updated;
  return updated;
}

export function nextTaskId() {
  return `T-${String(++counters.task).padStart(4, '0')}`;
}

export function nextFeedbackId() {
  return `FB-${String(++counters.feedback).padStart(4, '0')}`;
}

/** Append one line per successful action. Refused calls are never logged. */
export function appendAction(entry) {
  fs.appendFileSync(actionLogPath(), `${JSON.stringify(entry)}\n`);
}

/** Successful reschedules already used by a student in the given YYYY-MM month. */
export function getMonthlyRescheduleCount(monthKey, studentId) {
  return rescheduleCounts.get(`${monthKey}|${studentId}`) ?? 0;
}

/** Record one successful reschedule against the student's monthly allowance. */
export function recordReschedule(monthKey, studentId) {
  const key = `${monthKey}|${studentId}`;
  rescheduleCounts.set(key, (rescheduleCounts.get(key) ?? 0) + 1);
}
