// search_faqs: keyword search over the deduped FAQ set. The audience filter is
// applied before matching, so internal entries simply do not exist for
// non-coaches. Scoring: 3 per query token in the question, +1 per query token
// anywhere in question/answer/category.

import { projectFaq } from '../project.js';

const QUESTION_MATCH_WEIGHT = 3;
const ANY_FIELD_MATCH_WEIGHT = 1;
const MIN_TOKEN_LENGTH = 2;
const MAX_RESULTS = 5;

const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'could',
  'did', 'do', 'does', 'doing', 'down', 'during',
  'each', 'few', 'for', 'from', 'further',
  'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself',
  'just',
  'me', 'more', 'most', 'my', 'myself',
  'no', 'nor', 'not', 'now',
  'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own',
  'same', 'she', 'should', 'so', 'some', 'such',
  'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this',
  'those', 'through', 'to', 'too',
  'under', 'until', 'up',
  'very',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with',
  'would',
  'you', 'your', 'yours', 'yourself', 'yourselves',
]);

/**
 * Lowercase, strip punctuation, split, then drop stopwords and 1-char tokens.
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t.length >= MIN_TOKEN_LENGTH && !STOPWORDS.has(t));
}

/**
 * Audience allowlist: "all" reaches everyone, "internal" only coaches.
 * Unknown audience values are hidden from everyone (fail closed) so a typo or
 * a new audience cannot leak internal content to families.
 */
function isVisible(faq, caller) {
  if (faq.audience === 'internal') return caller.role === 'coach';
  return faq.audience === 'all';
}

function scoreFaq(faq, queryTokens) {
  const questionTokens = new Set(tokenize(faq.question));
  const allTokens = new Set(tokenize(`${faq.question} ${faq.answer} ${faq.category}`));

  let score = 0;
  for (const t of queryTokens) {
    if (questionTokens.has(t)) score += QUESTION_MATCH_WEIGHT;
    if (allTokens.has(t)) score += ANY_FIELD_MATCH_WEIGHT;
  }
  return score;
}

export default {
  name: 'search_faqs',
  description:
    'Search Alcovia\'s FAQ knowledge base for policy or how-to answers (sessions, payments, progress, app, support). Pass a short natural-language query; results are ranked by relevance and capped at five. Internal-only entries are returned only to coaches, and duplicate questions never appear twice.',
  input_schema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Natural-language search text, e.g. "how do I reschedule a session". Must be non-empty.',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },

  /**
   * @param {{ query: string }} args
   * @param {{ caller: { role: string, id: string, studentIds: Set<string> }, db: object }} ctx
   */
  handler(args, ctx) {
    const { caller, db } = ctx;
    const queryTokens = [...new Set(tokenize(args.query))];
    if (queryTokens.length === 0) return { results: [] };

    const scored = [];
    for (const faq of db.faqs) {
      if (!isVisible(faq, caller)) continue;
      const score = scoreFaq(faq, queryTokens);
      if (score > 0) scored.push({ faq, score });
    }

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        String(b.faq.updated_at).localeCompare(String(a.faq.updated_at)) ||
        String(a.faq.faq_id).localeCompare(String(b.faq.faq_id)),
    );

    return { results: scored.slice(0, MAX_RESULTS).map(({ faq }) => projectFaq(faq)) };
  },
};
