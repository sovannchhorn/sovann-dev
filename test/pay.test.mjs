import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BakongPay, BakongError, verifyKHQR, decodeKHQR } from '../dist/index.js';

// --- tiny fake Bakong API -------------------------------------------------
let paidMd5 = new Set();
let calls = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer good-token') {
      res.statusCode = 401;
      return res.end(JSON.stringify({ responseCode: 1, responseMessage: 'Unauthorized' }));
    }
    if (req.url === '/v1/check_transaction_by_md5') {
      calls++;
      const { md5 } = JSON.parse(body);
      if (paidMd5.has(md5)) {
        return res.end(JSON.stringify({ responseCode: 0, responseMessage: 'Getting transaction successfully.', errorCode: null,
          data: { hash: 'abc', currency: 'USD', amount: 1.5, toAccountId: 'vann_dev@aba' } }));
      }
      return res.end(JSON.stringify({ responseCode: 1, responseMessage: 'Transaction could not be found.', errorCode: 1, data: null }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
});
let baseUrl;
test.before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const make = (token = 'good-token') =>
  new BakongPay({ bakongAccountId: 'vann_dev@aba', merchantName: 'VANN DEVELOPER', token, baseUrl });

test('createQR makes a valid USD KHQR with md5 and expiry', () => {
  const p = make().createQR({ amount: 1.5, currency: 'USD', billNumber: 'INV-1', expireMinutes: 5 });
  assert.ok(verifyKHQR(p.qr));
  assert.equal(p.md5.length, 32);
  assert.ok(p.expiresAt.getTime() > Date.now());
  const d = decodeKHQR(p.qr);
  assert.equal(Number(d.data.transactionAmount), 1.5);
  assert.equal(Number(d.data.transactionCurrency), 840);
});

test('createQR makes a valid KHR KHQR and a merchant KHQR', () => {
  const p = make().createQR({ amount: 10000, currency: 'KHR' });
  assert.ok(verifyKHQR(p.qr));
  const m = new BakongPay({ bakongAccountId: 'shop@aba', merchantName: 'Shop', merchantId: '123456', acquiringBank: 'ABA Bank', token: 't' });
  assert.ok(verifyKHQR(m.createQR({ amount: 2, currency: 'USD' }).qr));
});

test('input validation', () => {
  const pay = make();
  assert.throws(() => pay.createQR({ amount: 0 }), BakongError);
  assert.throws(() => pay.createQR({ amount: 1.234, currency: 'USD' }), BakongError);
  assert.throws(() => pay.createQR({ amount: 100.5, currency: 'KHR' }), BakongError);
  assert.throws(() => new BakongPay({ bakongAccountId: 'a@b', merchantName: 'x', merchantId: '1' }), BakongError);
});

test('SVG output has the right logo per currency, and "both"', () => {
  const pay = make();
  const usd = pay.createQR({ amount: 1, currency: 'USD' });
  const khr = pay.createQR({ amount: 4000, currency: 'KHR' });
  assert.match(usd.toSVG(), /^<svg/);
  assert.ok(usd.toSVG().includes('M246 58L246-33'), 'dollar glyph present');
  assert.ok(khr.toSVG().includes('M154-252L97-252'), 'riel glyph present');
  assert.ok(!khr.toSVG().includes('M246 58L246-33'));
  const both = usd.toSVG({ logo: 'both' });
  assert.ok(both.includes('M246 58L246-33') && both.includes('M154-252L97-252'));
  assert.ok(!usd.toSVG({ logo: 'none' }).includes('M246 58L246-33'));
  assert.ok(usd.toDataURL().startsWith('data:image/svg+xml;base64,'));
});

test('PNG output', async () => {
  const png = await make().createQR({ amount: 1 }).toPNG({ style: 'plain' });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('check: not found then paid', async () => {
  const p = make().createQR({ amount: 1.5 });
  const before = await p.check();
  assert.equal(before.paid, false);
  assert.equal(before.errorCode, 1);
  paidMd5.add(p.md5);
  const after = await p.check();
  assert.equal(after.paid, true);
  assert.equal(after.data.amount, 1.5);
});

test('waitForPayment resolves once the payment appears', async () => {
  const p = make().createQR({ amount: 1.5 });
  calls = 0;
  setTimeout(() => paidMd5.add(p.md5), 120);
  const r = await p.waitForPayment({ intervalMs: 50 });
  assert.equal(r.paid, true);
  assert.ok(calls >= 2);
});

test('waitForPayment times out and can be aborted', async () => {
  const p = make().createQR({ amount: 3 });
  await assert.rejects(p.waitForPayment({ intervalMs: 20, timeoutMs: 80 }), (e) => e.code === 'TIMEOUT');
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 40);
  await assert.rejects(p.waitForPayment({ intervalMs: 20, timeoutMs: 5000, signal: ac.signal }), (e) => e.code === 'ABORTED');
});

test('bad token is thrown immediately (HTTP 401)', async () => {
  const p = make('bad').createQR({ amount: 1 });
  await assert.rejects(p.waitForPayment({ intervalMs: 20 }), (e) => e.code === 'HTTP' && e.status === 401);
});

test('missing token gives a clear CONFIG error', async () => {
  const pay = new BakongPay({ bakongAccountId: 'a@b', merchantName: 'x' });
  await assert.rejects(pay.createQR({ amount: 1 }).check(), (e) => e.code === 'CONFIG');
});
