import khqrLib from 'bakong-khqr';
import { BakongClient, type BakongClientOptions, type TransactionResult, type WaitOptions } from './client.js';
import { BakongError } from './errors.js';
import { renderPNG, renderSVG, svgToDataURL, type Currency, type RenderOptions } from './render.js';

const { BakongKHQR, khqrData, IndividualInfo, MerchantInfo } = khqrLib as any;

export interface BakongPayOptions extends BakongClientOptions {
  /** Your Bakong account, e.g. "vann_dev@aba". */
  bakongAccountId: string;
  merchantName: string;
  /** Default "Phnom Penh". */
  merchantCity?: string;
  /** Set BOTH merchantId and acquiringBank to generate a *merchant* KHQR; otherwise an *individual* KHQR is made. */
  merchantId?: string;
  acquiringBank?: string;
  mobileNumber?: string;
  storeLabel?: string;
  terminalLabel?: string;
  merchantCategoryCode?: string;
  /** Default render options for every QR (can be overridden per `createQR`). */
  render?: RenderOptions;
}

export interface CreateQROptions {
  /** USD: up to 2 decimals. KHR: whole riel. */
  amount: number;
  /** Default 'USD'. */
  currency?: Currency;
  billNumber?: string;
  purposeOfTransaction?: string;
  /** QR lifetime in minutes. Default 10. Ignored if expirationTimestamp is set. */
  expireMinutes?: number;
  /** Absolute expiry in epoch milliseconds. */
  expirationTimestamp?: number;
  render?: RenderOptions;
}

export class Payment {
  readonly qr: string;
  readonly md5: string;
  readonly amount: number;
  readonly currency: Currency;
  readonly billNumber?: string;
  readonly expiresAt: Date;

  /** @internal */
  constructor(
    init: { qr: string; md5: string; amount: number; currency: Currency; billNumber?: string; expiresAt: Date },
    private readonly client: BakongClient,
    private readonly renderDefaults: RenderOptions,
  ) {
    Object.assign(this, init);
    this.qr = init.qr;
    this.md5 = init.md5;
    this.amount = init.amount;
    this.currency = init.currency;
    this.billNumber = init.billNumber;
    this.expiresAt = init.expiresAt;
  }

  private opts(o?: RenderOptions): RenderOptions {
    return { currency: this.currency, amount: this.amount, ...this.renderDefaults, ...o };
  }

  isExpired(): boolean {
    return Date.now() >= this.expiresAt.getTime();
  }

  /** SVG string (card style by default). */
  toSVG(o?: RenderOptions): string {
    return renderSVG(this.qr, this.opts(o));
  }

  /** `data:image/svg+xml;base64,...` — drop straight into <img src>. */
  toDataURL(o?: RenderOptions): string {
    return svgToDataURL(this.toSVG(o));
  }

  /** PNG Buffer (needs optional dep @resvg/resvg-js). */
  toPNG(o?: RenderOptions): Promise<Buffer> {
    return renderPNG(this.qr, this.opts(o));
  }

  /** `data:image/png;base64,...` */
  async toPNGDataURL(o?: RenderOptions): Promise<string> {
    return `data:image/png;base64,${(await this.toPNG(o)).toString('base64')}`;
  }

  /** One-off check against Bakong. */
  check(): Promise<TransactionResult> {
    return this.client.checkByMd5(this.md5);
  }

  /** Poll Bakong until this payment arrives (default: until the QR expires). */
  waitForPayment(o: WaitOptions = {}): Promise<TransactionResult> {
    const untilExpiry = Math.max(this.expiresAt.getTime() - Date.now(), 0) + 5000;
    return this.client.waitForPayment(this.md5, { timeoutMs: untilExpiry, ...o });
  }
}

export class BakongPay {
  readonly client: BakongClient;

  constructor(private readonly opts: BakongPayOptions) {
    if (!opts?.bakongAccountId) throw new BakongError('CONFIG', 'bakongAccountId is required (e.g. "name@aba")');
    if (!opts.merchantName) throw new BakongError('CONFIG', 'merchantName is required');
    if (!!opts.merchantId !== !!opts.acquiringBank) {
      throw new BakongError('CONFIG', 'For a merchant KHQR set both merchantId and acquiringBank (or neither for individual).');
    }
    this.client = new BakongClient(opts);
  }

  /** Generate a dynamic KHQR for a fixed amount. */
  createQR(o: CreateQROptions): Payment {
    const currency: Currency = o.currency ?? 'USD';
    if (currency !== 'USD' && currency !== 'KHR') throw new BakongError('KHQR', `Unsupported currency: ${currency}`);
    if (!Number.isFinite(o.amount) || o.amount <= 0) throw new BakongError('KHQR', 'amount must be greater than 0');
    if (currency === 'KHR' && !Number.isInteger(o.amount)) throw new BakongError('KHQR', 'KHR amounts must be whole numbers');
    if (currency === 'USD' && Math.round(o.amount * 100) / 100 !== o.amount) {
      throw new BakongError('KHQR', 'USD amounts can have at most 2 decimal places');
    }

    const expiresAtMs = o.expirationTimestamp ?? Date.now() + (o.expireMinutes ?? 10) * 60_000;
    const optional = {
      currency: currency === 'USD' ? khqrData.currency.usd : khqrData.currency.khr,
      amount: o.amount,
      billNumber: o.billNumber,
      purposeOfTransaction: o.purposeOfTransaction,
      mobileNumber: this.opts.mobileNumber,
      storeLabel: this.opts.storeLabel,
      terminalLabel: this.opts.terminalLabel,
      merchantCategoryCode: this.opts.merchantCategoryCode,
      expirationTimestamp: expiresAtMs,
    };

    const kh = new BakongKHQR();
    const city = this.opts.merchantCity ?? 'Phnom Penh';
    const res = this.opts.merchantId
      ? kh.generateMerchant(new MerchantInfo(this.opts.bakongAccountId, this.opts.merchantName, city, this.opts.merchantId, this.opts.acquiringBank, optional))
      : kh.generateIndividual(new IndividualInfo(this.opts.bakongAccountId, this.opts.merchantName, city, optional));

    if (!res?.data?.qr) {
      const msg = res?.status?.message ?? 'Failed to generate KHQR';
      throw new BakongError('KHQR', msg, { body: res?.status });
    }

    return new Payment(
      { qr: res.data.qr, md5: res.data.md5, amount: o.amount, currency, billNumber: o.billNumber, expiresAt: new Date(expiresAtMs) },
      this.client,
      { merchantName: this.opts.merchantName, ...this.opts.render, ...o.render },
    );
  }

  checkByMd5 = (md5: string) => this.client.checkByMd5(md5);
  checkByHash = (hash: string) => this.client.checkByHash(hash);
  checkByShortHash = (hash: string, amount: number, currency: Currency) => this.client.checkByShortHash(hash, amount, currency);
  checkByInstructionRef = (ref: string) => this.client.checkByInstructionRef(ref);
  checkByExternalRef = (ref: string) => this.client.checkByExternalRef(ref);
  waitForPayment = (md5: string, o?: WaitOptions) => this.client.waitForPayment(md5, o);
}

/** Validate a KHQR string (CRC + structure). */
export function verifyKHQR(qr: string): boolean {
  return !!BakongKHQR.verify(qr)?.isValid;
}

/** Decode a KHQR string into its fields. */
export function decodeKHQR(qr: string): unknown {
  return BakongKHQR.decode(qr);
}
