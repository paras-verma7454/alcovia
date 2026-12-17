# Alcovia Tool Layer

HTTP service for the eight Alcovia assistant tools, with enforced privacy, honest answers and safe actions. The model is untrusted; authority comes only from `caller_id` + `role`. The original brief is in [ASSIGNMENT.md](ASSIGNMENT.md).

## Run

```bash
npm install
npm start        # http://localhost:3000 (PORT optional)
npm test         # node:test + supertest
```

Endpoints: `POST /tools/<tool_name>`, `GET /tools`, `POST /reset`. Default data and action-log paths resolve from the project root; `DATA_DIR` and `ACTION_LOG_PATH` override them. Each server start loads the dataset fresh and truncates the action log, so a restart behaves like `POST /reset`.

## Decisions

The data is deliberately ambiguous. What I chose and why:

| Ambiguity | Resolution | Evidence |
|---|---|---|
| Duplicate FAQ questions with different answers | Newest `updated_at` wins: F017 over F002, F018 over F003 | The conflicting duplicates are deliberate |
| Reschedule terms | 12h notice before the current start and `new_datetime`; 3 successes per student per calendar month, each success counts | F017, the newest entry |
| Winter break | Refuse new times on 30 Dec–3 Jan in the programme timezone, whatever offset is supplied | F016 |
| Stale `scheduled` session | `past`; `upcoming` = scheduled and start ≥ now | S006 is scheduled but already past |
| Mixed offsets | Compare epoch instants; `meta.now` is the only clock | S007/S008 use `Z` |
| Duplicate S057 | Dedupe identical rows | The copies are byte-identical |
| Paused ST013 | Visible to their coach with `status: paused` | Sample `list_students` output carries `status` |
| Internal FAQ audience | Coaches only | F020/F021 have `audience: internal` |
| Unknown vs out-of-scope id | `not_found` vs `forbidden` | Identity semantics; existence disclosure is a documented trade-off |
| Overlapping reschedule | `needs_clarification`; mentor message never names the other family | "An action that should not happen must be refused" |
| Missing roadmap / no progress logs | `not_found` / `ok` + `[]` | Never present a guess as an answer |
| Restart | Same as `POST /reset` | The dataset is in memory |

## Design

- **Scope**: `caller_id` + `role` resolve to teen self, parent children or coach assigned students; every tool goes through `assertStudentAccess`.
- **Contract**: `src/validate.js` is the runtime argument contract derived from each `GET /tools` schema: object args, unknown keys, nulls, wrong types, blank required strings and over-`maxLength` values → `invalid_request`; strings are trimmed; handlers do domain checks only. Shape checks run before scope checks.
- **Privacy**: `src/project.js` builds every response from explicit allowlists, so `internal_note`, phones, emails, `parent_ids` and `logged_by` cannot leak; hostile text in S010/S012 is data, never instructions.
- **Store/actions**: one `createStore` instance per app; action tools commit through it (log line first, then in-memory mutation), so refusals and failed writes leave no trace. `/reset` restores the pristine snapshot and clears counters, allowance and log. `escalate_to_coach` and `log_feedback` record only and send nothing.
- **Integrity**: `src/integrity.js` runs at load and fails startup with one aggregated error on dangling references, one-sided links, duplicate ids, unknown statuses or unparseable session starts.
- **Reschedule**: `src/reschedulePolicy.js` is the single source for the policy facts and timezone helpers; overlap is checked as half-open 45-minute intervals for the same student or the same mentor.
- **Other**: FAQ search scores question matches 3 vs any-field matches 1, deduped, capped at 5; datetimes are echoed as supplied (trimmed).

## Tests

17 test files: the HTTP suite (`test/*.test.js`) covers privacy sweeps over all 33 callers and every tool, injection markers, timezone/stale/duplicate/paused handling, FAQ audience and stale winners, reschedule boundaries and action safety, strict validation, two-store isolation, load-time integrity, error envelopes, `GET /tools` schemas and exact `sample_calls.json` replays. Direct unit tests (`test/unit/`) cover normalize, validate, project, identity and timeline; policy and integrity have their own files. Shared helpers live in `test-support/`.
