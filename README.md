# Alcovia Tool Layer

HTTP service exposing the eight Alcovia assistant tools with enforced privacy, honest answers and safe actions. The model is untrusted; authority comes only from `caller_id` + `role`. The original brief is in [ASSIGNMENT.md](ASSIGNMENT.md).

## Run

```bash
npm install
npm start        # http://localhost:3000 (PORT optional)
npm test         # node:test + supertest
```

Endpoints: `POST /tools/<tool_name>`, `GET /tools`, `POST /reset`. Default data and action-log paths resolve from the project root; `DATA_DIR` and `ACTION_LOG_PATH` override them. Each server start loads the dataset fresh and truncates the action log, so a restart behaves like `POST /reset`.

## Data findings

- **Injection/private notes**: S010 and S012 carry hostile `internal_note` text; no tool returns `internal_note` to any role (coaches included), and no tool can output phones or emails.
- **Messy records**: S057 is duplicated (deduped); S007/S008 use `Z` while others use `+05:30` (compared as epochs); S006 is `scheduled` but past (`upcoming` = scheduled and start ≥ now); ST013 is `paused` (still visible to their coach); dates mix `YYYY-MM-DD` and `D/M/YYYY`; ids/names have case/whitespace noise.
- **Stale FAQs**: duplicate questions F002/F017 and F003/F018 disagree, so newest `updated_at` wins (F017: 12h notice, 3 reschedules/student/month; F018 refunds). F020/F021 are `internal` (coaches only). F016: no sessions 30 Dec–3 Jan.
- **Gaps/clock**: ST015 has no roadmap (`not_found`) or progress logs (`ok` + `[]`); nothing is invented. `meta.json` `now` is the only clock.

## Design and decisions

- **Scope**: `caller_id` + `role` define teen self, parent children or coach assigned students; all access goes through `assertStudentAccess`. Unknown id → `not_found`; existing out-of-scope id → `forbidden`.
- **Contract**: `src/validate.js` is the single argument contract, derived from each `GET /tools` schema: `args` must be an object; unknown keys, nulls, wrong types, blank required strings and over-`maxLength` values → `invalid_request`; strings are trimmed before handlers run. Handlers do only domain checks (dates, ranges, session state). Shape validation runs before caller-scope checks.
- **Privacy**: `src/project.js` builds every response from explicit allowlists, so new private dataset fields cannot leak.
- **Errors/actions**: only `forbidden`, `not_found`, `invalid_request`, `needs_clarification`; HTTP 200 envelopes (404 unknown route/tool, 400 malformed JSON). Successful actions mutate live state and append to `actions_log.jsonl`; refusals leave no log, state or counter trace. `escalate_to_coach` and `log_feedback` record only and send nothing.
- **Reschedule**: `src/reschedulePolicy.js` is the single source for the policy facts and programme-timezone helpers; the tool description, error messages, checks and monthly allowance key all derive from it. F017 requires 12h notice before the current start and `new_datetime`, and max 3 successes per student per month (in memory, cleared by `/reset`; moving the same session again counts). Refuses non-scheduled/past sessions, invalid/offset-less/under-12h times, no-op moves to the same instant, and F016 winter-break dates (30 Dec–3 Jan in `Asia/Kolkata`, including UTC inputs crossing the date). Checks 45-minute overlaps for the same student or any session of the same mentor → `needs_clarification`; touching endpoints are allowed and mentor errors hide the other family.
- **Other**: `log_feedback` trims outer whitespace before storing; FAQ search scores question token matches 3 vs any-field matches 1, deduped, max 5 results; datetimes are echoed as supplied (trimmed).

## Tests

`test/*.test.js` (10 files; shared helper in `test-support/`) covers privacy sweeps over all 33 callers and every tool, injection markers, timezone/stale/duplicate/paused handling, FAQ audience and stale winners, reschedule boundaries (12h, monthly cap, reset, no-op, winter-break UTC traps, same-student/mentor overlap privacy), policy timezone agreement at year boundaries, strict validation including `__proto__`, action log/ids, error envelopes, `GET /tools` schemas, and exact `sample_calls.json` replays.
