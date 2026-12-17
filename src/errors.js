// Domain errors for the tool layer. Every failure a tool can produce must map
// to exactly one of the four codes the assignment defines.
export const CODES = Object.freeze({
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  INVALID: 'invalid_request',
  CLARIFY: 'needs_clarification',
});

export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

export const forbidden = (m) => new ToolError(CODES.FORBIDDEN, m);
export const notFound = (m) => new ToolError(CODES.NOT_FOUND, m);
export const invalid = (m) => new ToolError(CODES.INVALID, m);
export const clarify = (m) => new ToolError(CODES.CLARIFY, m);
