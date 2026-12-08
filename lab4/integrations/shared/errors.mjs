/** Expected failure safe to return to a local integration client. */
export class IntegrationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'IntegrationError';
    this.code = code;
    this.status = status;
  }
}

/** Never serialize stack traces, request headers or provider error objects. */
export function errorResult(error) {
  if (error instanceof IntegrationError) return { code: error.code, message: error.message };
  return { code: 'INTERNAL_ERROR', message: 'Integration request failed' };
}
