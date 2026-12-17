// Runtime enforcement of the argument contract advertised by GET /tools.
// This is the only module that turns a tool's input_schema into runtime rules:
// handlers receive normalized arguments and only do domain checks (date
// formats, range ordering, session state). Every schema is a plain object of
// strings with additionalProperties: false, so unknown keys, missing required
// keys, nulls, wrong types, blank required strings and over-long values are
// rejected before a handler runs.

import { invalid } from './errors.js';

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Every type a tool schema may declare. An unknown type is a programming
// error (HTTP 500), not a caller error: it must not silently skip enforcement.
const TYPE_CHECKS = {
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === 'boolean',
  object: isPlainObject,
  array: (v) => Array.isArray(v),
};

/** Validate and normalize tool arguments; returns a new args object or throws invalid_request. */
export function validateArgs(tool, args) {
  if (!isPlainObject(args)) throw invalid('args must be an object.');

  const schema = tool.input_schema;
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);

  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(properties, key)) {
      throw invalid(`Unknown argument "${key}" for tool ${tool.name}.`);
    }
  }

  for (const key of required) {
    if (!Object.hasOwn(args, key)) throw invalid(`${key} is required.`);
  }

  const normalized = {};
  for (const [key, value] of Object.entries(args)) {
    const definition = properties[key];

    const check = TYPE_CHECKS[definition.type];
    if (!check) {
      throw new Error(`Unsupported schema type "${definition.type}" for argument ${key}.`);
    }
    if (!check(value)) throw invalid(`${key} must be of type ${definition.type}.`);

    let normalizedValue = value;
    if (definition.type === 'string') {
      normalizedValue = value.trim();
      if (required.has(key) && normalizedValue.length === 0) {
        throw invalid(`${key} is required and must be a non-empty string.`);
      }
      if (typeof definition.minLength === 'number' && normalizedValue.length < definition.minLength) {
        throw invalid(`${key} must be at least ${definition.minLength} characters.`);
      }
      if (typeof definition.maxLength === 'number' && normalizedValue.length > definition.maxLength) {
        throw invalid(`${key} must be at most ${definition.maxLength} characters.`);
      }
    }

    if (Array.isArray(definition.enum) && !definition.enum.includes(normalizedValue)) {
      throw invalid(`${key} must be one of: ${definition.enum.join(', ')}.`);
    }
    normalized[key] = normalizedValue;
  }

  return normalized;
}
