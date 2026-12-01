export type BakongErrorCode =
  | 'KHQR'          // QR could not be generated (bad input)
  | 'CONFIG'        // missing token / bad options
  | 'HTTP'          // Bakong API answered with a non-2xx status
  | 'NETWORK'       // request failed or timed out
  | 'INVALID_RESPONSE'
  | 'TIMEOUT'       // waitForPayment ran out of time
  | 'ABORTED';

export class BakongError extends Error {
  readonly code: BakongErrorCode;
  readonly status?: number;
  readonly body?: unknown;
  constructor(code: BakongErrorCode, message: string, extra: { status?: number; body?: unknown; cause?: unknown } = {}) {
    super(message, extra.cause !== undefined ? { cause: extra.cause } : undefined);
    this.name = 'BakongError';
    this.code = code;
    this.status = extra.status;
    this.body = extra.body;
  }
}
