import { BakongError } from './errors.js';

export const DEFAULT_BASE_URL = 'https://api-bakong.nbc.gov.kh';

/** Transaction data returned by the Bakong Open API when a payment is found. */
export interface BakongTransaction {
  hash?: string;
  fromAccountId?: string;
  toAccountId?: string;
  currency?: string;
  amount?: number;
  description?: string | null;
  createdDateMs?: number;
  acknowledgedDateMs?: number;
  trackingStatus?: string | null;
  receiverBank?: string | null;
  receiverBankAccount?: string | null;
  instructionRef?: string | null;
  externalRef?: string | null;
  [key: string]: unknown;
}

export interface BakongApiResponse<T = BakongTransaction> {
  responseCode: number;
  responseMessage?: string;
  errorCode?: number | null;
  data?: T | null;
}

export interface TransactionResult {
  /** true when Bakong returned a transaction for the lookup. */
  paid: boolean;
  data: BakongTransaction | null;
  message?: string;
  errorCode?: number | null;
  raw: BakongApiResponse;
}

export interface BakongClientOptions {
  /** Bakong Open API token (register at https://api-bakong.nbc.gov.kh). */
  token?: string;
  baseUrl?: string;
  /** Custom fetch (defaults to global fetch, Node >= 18). */
  fetch?: typeof fetch;
  /** Per-request timeout. Default 15000 ms. */
  timeoutMs?: number;
}

export class BakongClient {
  private readonly token?: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: BakongClientOptions = {}) {
    this.token = opts.token;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    if (!this.fetchImpl) throw new BakongError('CONFIG', 'No fetch available. Use Node >= 18 or pass options.fetch.');
  }

  private async post<T>(path: string, body: unknown, auth = true): Promise<BakongApiResponse<T>> {
    if (auth && !this.token) {
      throw new BakongError('CONFIG', 'A Bakong API token is required to check transactions (options.token).');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = `Bearer ${this.token}`;

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      throw new BakongError('NETWORK', `Request to Bakong failed: ${(cause as Error).message}`, { cause });
    }

    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const hint = res.status === 401 ? ' (token missing, invalid or expired — renew it)' : '';
      throw new BakongError('HTTP', `Bakong API returned HTTP ${res.status}${hint}`, { status: res.status, body: json ?? text });
    }
    if (!json || typeof json !== 'object' || !('responseCode' in json)) {
      throw new BakongError('INVALID_RESPONSE', 'Unexpected response from Bakong API', { status: res.status, body: text });
    }
    return json as BakongApiResponse<T>;
  }

  private toResult(raw: BakongApiResponse): TransactionResult {
    const paid = raw.responseCode === 0 && !!raw.data;
    return { paid, data: paid ? (raw.data as BakongTransaction) : null, message: raw.responseMessage, errorCode: raw.errorCode, raw };
  }

  /** Check a payment using the md5 of the KHQR string (what `createQR` returns). */
  async checkByMd5(md5: string): Promise<TransactionResult> {
    return this.toResult(await this.post('/v1/check_transaction_by_md5', { md5 }));
  }

  /** Check many md5 values at once. Returns one raw response with the matching transactions. */
  async checkByMd5List(md5List: string[]): Promise<BakongApiResponse<BakongTransaction[]>> {
    return this.post('/v1/check_transaction_by_md5_list', md5List);
  }

  /** Check by full transaction hash (64 chars). */
  async checkByHash(hash: string): Promise<TransactionResult> {
    return this.toResult(await this.post('/v1/check_transaction_by_hash', { hash }));
  }

  /** Check by short hash (8 chars) — amount and currency are required by the API. */
  async checkByShortHash(hash: string, amount: number, currency: 'USD' | 'KHR'): Promise<TransactionResult> {
    return this.toResult(await this.post('/v1/check_transaction_by_short_hash', { hash, amount, currency }));
  }

  async checkByInstructionRef(instructionRef: string): Promise<TransactionResult> {
    return this.toResult(await this.post('/v1/check_transaction_by_instruction_ref', { instructionRef }));
  }

  async checkByExternalRef(externalRef: string): Promise<TransactionResult> {
    return this.toResult(await this.post('/v1/check_transaction_by_external_ref', { externalRef }));
  }

  /** Request a new token for a registered email (does not need an existing token). */
  async renewToken(email: string): Promise<BakongApiResponse<unknown>> {
    return this.post('/v1/renew_token', { email }, false);
  }

  /**
   * Poll `checkByMd5` until the payment shows up.
   * Transient network errors are tolerated (up to `maxConsecutiveErrors` in a row);
   * 401/403 are thrown immediately.
   */
  async waitForPayment(md5: string, opts: WaitOptions = {}): Promise<TransactionResult> {
    const { intervalMs = 3000, timeoutMs = 5 * 60_000, signal, onPoll, maxConsecutiveErrors = 5 } = opts;
    const deadline = Date.now() + timeoutMs;
    let attempt = 0;
    let errors = 0;

    for (;;) {
      if (signal?.aborted) throw new BakongError('ABORTED', 'waitForPayment aborted');
      attempt++;
      try {
        const result = await this.checkByMd5(md5);
        errors = 0;
        onPoll?.(result, attempt);
        if (result.paid) return result;
      } catch (e) {
        const err = e as BakongError;
        if (err.code === 'CONFIG' || (err.code === 'HTTP' && (err.status === 401 || err.status === 403))) throw err;
        if (++errors >= maxConsecutiveErrors) throw err;
      }
      if (Date.now() + intervalMs > deadline) {
        throw new BakongError('TIMEOUT', `Payment not received within ${Math.round(timeoutMs / 1000)}s`);
      }
      await sleep(intervalMs, signal);
    }
  }
}

export interface WaitOptions {
  /** Poll interval. Default 3000 ms. */
  intervalMs?: number;
  /** Give up after this long. Default 5 minutes. */
  timeoutMs?: number;
  signal?: AbortSignal;
  onPoll?: (result: TransactionResult, attempt: number) => void;
  maxConsecutiveErrors?: number;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }
    function onAbort() {
      clearTimeout(t);
      reject(new BakongError('ABORTED', 'waitForPayment aborted'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
