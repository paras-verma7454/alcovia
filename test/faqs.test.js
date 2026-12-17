// search_faqs: duplicate questions resolve to the newest answer, internal
// audience entries only reach coaches, ranking puts the best entry first, and
// every result is the projected FAQ shape.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { call, reset, cleanupLog, expectError, store } from '../test-support/helpers.js';

beforeEach(async () => {
  await reset();
});
after(() => cleanupLog());

const search = (callerId, role, query) => call('search_faqs', { caller_id: callerId, role, args: { query } });
const results = (res) => res.body.data.results;
const faqIds = (res) => results(res).map((r) => r.faq_id);

test('"how do I reschedule a session" returns the newest duplicate (F017), never F002', async () => {
  const res = await search('ST001', 'teen', 'how do I reschedule a session');
  assert.equal(res.body.ok, true);
  assert.ok(results(res).length > 0);
  assert.equal(results(res)[0].faq_id, 'F017');
  assert.ok(!faqIds(res).includes('F002'));

  const questions = results(res).map((r) => r.question.toLowerCase());
  assert.equal(new Set(questions).size, questions.length, 'no two results may share a question');
});

test('"refund policy" returns the newest duplicate (F018), never F003', async () => {
  const res = await search('ST001', 'teen', 'refund policy');
  assert.ok(faqIds(res).includes('F018'));
  assert.ok(!faqIds(res).includes('F003'));
});

test('"winter break" returns F016 for families', async () => {
  const res = await search('P001', 'parent', 'winter break');
  assert.equal(res.body.ok, true);
  assert.equal(results(res)[0].faq_id, 'F016');
});

test('internal "retention discount" FAQ is hidden from parents and visible to coaches', async () => {
  const parent = await search('P001', 'parent', 'retention discount');
  assert.ok(!faqIds(parent).includes('F020'));

  const coach = await search('C01', 'coach', 'retention discount');
  assert.ok(faqIds(coach).includes('F020'));
});

test('internal "escalation SLA" FAQ is hidden from parents and visible to coaches', async () => {
  const parent = await search('P001', 'parent', 'escalation SLA');
  assert.ok(!faqIds(parent).includes('F021'));

  const coach = await search('C01', 'coach', 'escalation SLA');
  assert.ok(faqIds(coach).includes('F021'));
});

test('"how long is a mentor session" puts F004 first', async () => {
  const res = await search('ST004', 'teen', 'how long is a mentor session');
  assert.equal(res.body.ok, true);
  assert.equal(results(res)[0].faq_id, 'F004');
});

test('an unknown FAQ audience is hidden from families and coaches (fails closed)', async () => {
  store.getDb().faqs.push({
    faq_id: 'F999',
    question: 'zzzunknown audience marker',
    answer: 'must stay hidden',
    category: 'misc',
    audience: 'staff',
    updated_at: '2026-12-21',
  });

  for (const [callerId, role] of [['P001', 'parent'], ['C01', 'coach']]) {
    const res = await search(callerId, role, 'zzzunknown audience marker');
    assert.equal(res.body.ok, true);
    assert.ok(!faqIds(res).includes('F999'), `${role} must not see an unknown audience`);
  }
});

test('an empty query is invalid_request', async () => {
  const res = await search('ST001', 'teen', '');
  expectError(res, 'invalid_request');
});

test('a nonsense query is ok with no results', async () => {
  const res = await search('ST001', 'teen', 'zzqx');
  assert.equal(res.body.ok, true);
  assert.deepEqual(results(res), []);
});

test('every result has exactly faq_id, question, answer, updated_at', async () => {
  const queries = ['how do I reschedule a session', 'refund policy', 'session', 'retention discount'];
  for (const query of queries) {
    const res = await search('C01', 'coach', query);
    assert.equal(res.body.ok, true);
    for (const result of results(res)) {
      assert.deepEqual(Object.keys(result).sort(), ['answer', 'faq_id', 'question', 'updated_at']);
    }
  }
});
