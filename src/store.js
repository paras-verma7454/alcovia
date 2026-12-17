// In-memory store, one instance per app: loads the dataset once, keeps a
// pristine snapshot for /reset, and owns every mutation plus the action log.
// Handlers never touch the filesystem or the raw JSON themselves.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normId, cleanName, normName, toIsoDate, parseInstant, dateInTimeZone } from './normalize.js';
import { assertDatasetIntegrity } from './integrity.js';

// Defaults are anchored to the project root, not process.cwd(), so the server
// works when started as `node <path>/src/server.js` from any directory.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultDataDir = () => process.env.DATA_DIR ?? path.join(PROJECT_ROOT, 'data');
const defaultActionLogPath = () => process.env.ACTION_LOG_PATH ?? path.join(PROJECT_ROOT, 'actions_log.jsonl');

const pad4 = (n) => String(n).padStart(4, '0');

/**
 * Create an isolated store. Defaults come from the environment/project root;
 * tests pass explicit paths to get independent instances in one process.
 */
export function createStore({ dataDir = defaultDataDir(), actionLogPath = defaultActionLogPath() } = {}) {
  let pristine = null;
  let db = null;
  let counters = { task: 0, feedback: 0 };
  // Successful reschedules this month, keyed by "<YYYY-MM>|<student_id>".
  // Cleared with the dataset so /reset also resets the monthly allowance.
  // Full action history remains in the action log.
  const rescheduleCounts = new Map();

  function readJson(name) {
    return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));
  }

  function build() {
    const meta = readJson('meta.json');

    // meta.now is the only clock and meta.timezone is the only timezone; fail
    // loudly at startup instead of silently comparing against null or throwing
    // a RangeError on the first winter-break check.
    const nowMs = parseInstant(meta.now);
    if (nowMs === null) {
      throw new Error(`data/meta.json "now" must be an ISO datetime with an offset, got: ${JSON.stringify(meta.now)}`);
    }
    if (typeof meta.timezone !== 'string' || !meta.timezone.trim()) {
      throw new Error('data/meta.json "timezone" must be an IANA time zone name.');
    }
    try {
      dateInTimeZone(nowMs, meta.timezone);
    } catch {
      throw new Error(`data/meta.json "timezone" is not a valid IANA time zone: ${meta.timezone}`);
    }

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

    const sessions = readJson('sessions.json').map((s) => ({
      ...s,
      session_id: normId(s.session_id),
      student_id: normId(s.student_id),
      mentor_id: normId(s.mentor_id),
      startMs: parseInstant(s.start),
    }));

    const progressLogs = readJson('progress_logs.json').map((l) => {
      const date = toIsoDate(l.date);
      return {
        ...l,
        log_id: normId(l.log_id),
        student_id: normId(l.student_id),
        date: date ?? l.date, // keep raw if unparseable; excluded from range filters
        parsedDate: date,
      };
    });

    // Stale FAQ duplicates: same question, conflicting answers. Newest wins.
    const faqByQuestion = new Map();
    for (const f of readJson('faqs.json')) {
      const key = normName(f.question);
      const current = faqByQuestion.get(key);
      if (!current || String(f.updated_at) > String(current.updated_at)) faqByQuestion.set(key, f);
    }
    const faqs = [...faqByQuestion.values()];

    const dataset = { meta, nowMs, students, parents, coaches, roadmaps, sessions, progressLogs, faqs };
    assertDatasetIntegrity(dataset);
    // Integrity allows identical duplicate rows (S057 appears twice); keep one.
    return {
      ...dataset,
      sessions: dedupeById(sessions, 'session_id'),
      progressLogs: dedupeById(progressLogs, 'log_id'),
    };
  }

  function dedupeById(rows, key) {
    const seen = new Set();
    return rows.filter((row) => {
      if (seen.has(row[key])) return false;
      seen.add(row[key]);
      return true;
    });
  }

  function truncateLog() {
    fs.writeFileSync(actionLogPath, '');
  }

  function load() {
    db = build();
    pristine = structuredClone(db);
    counters = { task: 0, feedback: 0 };
    rescheduleCounts.clear();
    truncateLog();
    return db;
  }

  function reset() {
    if (!pristine) return load();
    db = structuredClone(pristine);
    counters = { task: 0, feedback: 0 };
    rescheduleCounts.clear();
    truncateLog();
    return db;
  }

  const getDb = () => db;
  const getNowMs = () => db.nowMs;
  const getNowIso = () => db.meta.now;

  function findStudent(id) {
    return db.students.find((s) => s.student_id === id);
  }

  function findSession(id) {
    return db.sessions.find((s) => s.session_id === id);
  }

  function findRoadmap(studentId) {
    return db.roadmaps.find((r) => r.student_id === studentId);
  }

  /** Replace a session with an updated copy so no held reference is mutated in place. */
  function updateSession(id, patch) {
    const index = db.sessions.findIndex((s) => s.session_id === id);
    if (index === -1) return null;
    const updated = { ...db.sessions[index], ...patch };
    if (patch.start !== undefined) updated.startMs = parseInstant(patch.start);
    db.sessions[index] = updated;
    return updated;
  }

  /** Successful reschedules already used by a student in the given YYYY-MM month. */
  function getMonthlyRescheduleCount(monthKey, studentId) {
    return rescheduleCounts.get(`${monthKey}|${studentId}`) ?? 0;
  }

  /** Record one successful reschedule against the student's monthly allowance. */
  function recordReschedule(monthKey, studentId) {
    const key = `${monthKey}|${studentId}`;
    rescheduleCounts.set(key, (rescheduleCounts.get(key) ?? 0) + 1);
  }

  /**
   * Run one action. The log append is the only fallible step, so it runs first:
   * if it throws, nothing has changed. The in-memory mutation after it cannot
   * fail. Tools therefore get all-or-nothing actions without sequencing it
   * themselves.
   */
  function commitAction({ tool, caller, args, resultId, mutate }) {
    fs.appendFileSync(
      actionLogPath,
      `${JSON.stringify({
        at: getNowIso(),
        tool,
        caller_id: caller.id,
        role: caller.role,
        args,
        result_id: resultId,
      })}\n`,
    );
    return mutate();
  }

  /** Move a session and consume one monthly allowance, atomically. */
  function commitReschedule({ caller, sessionId, newDatetime, monthKey, studentId }) {
    return commitAction({
      tool: 'reschedule_session',
      caller,
      args: { session_id: sessionId, new_datetime: newDatetime },
      resultId: sessionId,
      mutate: () => {
        const updated = updateSession(sessionId, { start: newDatetime });
        recordReschedule(monthKey, studentId);
        return updated;
      },
    });
  }

  /** Create a coach task and return it, atomically. */
  function createTask({ caller, studentId, reason, summary }) {
    // Lookups happen before the log: everything after it is infallible.
    const student = findStudent(studentId);
    const taskId = `T-${pad4(counters.task + 1)}`;
    return commitAction({
      tool: 'escalate_to_coach',
      caller,
      args: { student_id: studentId, reason, summary },
      resultId: taskId,
      mutate: () => {
        counters.task += 1;
        return { task_id: taskId, student_id: studentId, coach_id: student.coach_id, reason };
      },
    });
  }

  /** Record feedback and return it, atomically. */
  function recordFeedback({ caller, studentId, text }) {
    const feedbackId = `FB-${pad4(counters.feedback + 1)}`;
    return commitAction({
      tool: 'log_feedback',
      caller,
      args: { student_id: studentId, text },
      resultId: feedbackId,
      mutate: () => {
        counters.feedback += 1;
        return { feedback_id: feedbackId, student_id: studentId };
      },
    });
  }

  return {
    load,
    reset,
    getDb,
    getNowMs,
    findStudent,
    findSession,
    findRoadmap,
    getMonthlyRescheduleCount,
    commitReschedule,
    createTask,
    recordFeedback,
  };
}

// Derived timeline rules live beside the normalized fields they read
// (startMs, parsedDate) so every tool shares one definition.

/** Upcoming = scheduled AND starting at or after now. Everything else is past. */
export function isUpcomingSession(session, nowMs) {
  return session.status === 'scheduled' && session.startMs !== null && session.startMs >= nowMs;
}

/** Ascending by start instant, undated rows last, session_id as the tie-break. */
export function compareSessionsByStart(a, b) {
  if (a.startMs === null || b.startMs === null) {
    if (a.startMs !== b.startMs) return a.startMs === null ? 1 : -1;
  } else if (a.startMs !== b.startMs) {
    return a.startMs - b.startMs;
  }
  return a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : 0;
}

/** Ascending by parsed date, undated rows last, log_id as the tie-break. */
export function compareProgressByDate(a, b) {
  if (a.parsedDate === null || b.parsedDate === null) {
    if (a.parsedDate !== b.parsedDate) return a.parsedDate === null ? 1 : -1;
  } else if (a.parsedDate !== b.parsedDate) {
    return a.parsedDate < b.parsedDate ? -1 : 1;
  }
  return a.log_id < b.log_id ? -1 : a.log_id > b.log_id ? 1 : 0;
}
