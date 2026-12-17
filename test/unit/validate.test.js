// The argument contract in isolation: validateArgs turns any tool schema into
// runtime checks and returns normalized arguments. HTTP-level coverage lives in
// test/validation.test.js; these cases reach branches a real tool cannot.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateArgs } from '../../src/validate.js';
import { ToolError } from '../../src/errors.js';

const tool = (properties, required = []) => ({
  name: 'synthetic',
  input_schema: { type: 'object', properties, required, additionalProperties: false },
});

function expectInvalid(fn, pattern) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ToolError, `expected ToolError, got ${err?.name}`);
    assert.equal(err.code, 'invalid_request');
    if (pattern) assert.match(err.message, pattern);
    return true;
  });
}

test('args must be a plain object', () => {
  const t = tool({});
  for (const args of [null, [], 'x', 42, true]) {
    expectInvalid(() => validateArgs(t, args), /args must be an object/);
  }
});

test('unknown keys are rejected, including an own __proto__ property', () => {
  expectInvalid(() => validateArgs(tool({ a: { type: 'string' } }), { b: 'x' }), /Unknown argument "b"/);
  const polluted = JSON.parse('{"__proto__":"x"}');
  expectInvalid(() => validateArgs(tool({}), polluted), /Unknown argument "__proto__"/);
  assert.equal({}.polluted, undefined);
});

test('required keys must be present and non-blank', () => {
  const t = tool({ a: { type: 'string' } }, ['a']);
  expectInvalid(() => validateArgs(t, {}), /a is required/);
  expectInvalid(() => validateArgs(t, { a: '   ' }), /non-empty/);
});

test('every declared type is enforced', () => {
  const cases = [
    ['string', 'hello', 42],
    ['number', 1.5, '1.5'],
    ['integer', 2, 2.5],
    ['boolean', true, 'true'],
    ['object', { x: 1 }, []],
    ['array', [1], {}],
  ];
  for (const [type, good, bad] of cases) {
    const t = tool({ v: { type } });
    assert.deepEqual(validateArgs(t, { v: good }), { v: good }, type);
    expectInvalid(() => validateArgs(t, { v: bad }), /must be of type/);
  }
  expectInvalid(() => validateArgs(tool({ v: { type: 'number' } }), { v: NaN }), /must be of type/);
});

test('an unsupported schema type is a server error, not invalid_request', () => {
  assert.throws(
    () => validateArgs(tool({ v: { type: 'date' } }), { v: '2026-01-01' }),
    (err) => err.name === 'Error' && /Unsupported schema type/.test(err.message),
  );
});

test('enums apply after trimming', () => {
  const t = tool({ s: { type: 'string', enum: ['upcoming', 'past'] } });
  assert.deepEqual(validateArgs(t, { s: ' upcoming ' }), { s: 'upcoming' });
  expectInvalid(() => validateArgs(t, { s: 'whenever' }), /must be one of/);
});

test('length limits apply after trimming', () => {
  const t = tool({ s: { type: 'string', minLength: 2, maxLength: 3 } });
  assert.deepEqual(validateArgs(t, { s: ' ab ' }), { s: 'ab' });
  expectInvalid(() => validateArgs(t, { s: 'a' }), /at least 2/);
  expectInvalid(() => validateArgs(t, { s: 'abcd' }), /at most 3/);
});

test('validation returns a new normalized object and never mutates the input', () => {
  const input = { a: '  x  ' };
  const output = validateArgs(tool({ a: { type: 'string' } }), input);
  assert.deepEqual(output, { a: 'x' });
  assert.deepEqual(input, { a: '  x  ' });
  assert.notEqual(output, input);
});
