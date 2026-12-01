# sovann-dev

Bakong **KHQR** for Node.js — generate payment QR codes with the **៛ / $** logo in the centre, and **check payments** through the Bakong Open API.

- Auto-generates a dynamic KHQR (individual or merchant) for USD or KHR
- Logo in the middle of the QR: **៛** for riel, **$** for dollar (or both, or your own image)
- Output as **SVG**, **PNG**, or a data-URL for `<img src>`; plain QR or a KHQR-style card
- Check payments by `md5`, `hash`, `shortHash`, `instructionRef`, `externalRef`
- `waitForPayment()` polls until paid, times out when the QR expires, can be aborted
- TypeScript types, ESM + CJS, Node ≥ 18, no HTTP library (uses built-in `fetch`)

QR generation uses NBC's official [`bakong-khqr`](https://www.npmjs.com/package/bakong-khqr) library.

## Install

```bash
npm i sovann-dev
```

PNG output uses the optional dependency `@resvg/resvg-js` (installed automatically on supported platforms). SVG output needs nothing extra.

## Quick start

```js
import { BakongPay } from 'sovann-dev';
import fs from 'node:fs';

const bakong = new BakongPay({
  bakongAccountId: 'your_name@aba',   // your Bakong account
  merchantName: 'SOVANN DEV',
  merchantCity: 'Phnom Penh',
  token: process.env.BAKONG_TOKEN,    // Bakong Open API token (for checking payments)
});

// 1) create the QR
const payment = bakong.createQR({
  amount: 1.5,           // USD up to 2 decimals, KHR whole riel
  currency: 'USD',       // or 'KHR'
  billNumber: 'INV-0001',
  expireMinutes: 10,
});

fs.writeFileSync('pay.png', await payment.toPNG());   // QR card with $ logo
const svg = payment.toSVG();                          // or an SVG string
const src = payment.toDataURL();                      // <img src={src}>

// 2) wait until the customer pays
try {
  const result = await payment.waitForPayment({ intervalMs: 3000 });
  console.log('PAID', result.data);   // { hash, amount, currency, toAccountId, ... }
} catch (e) {
  if (e.code === 'TIMEOUT') console.log('QR expired, not paid');
  else throw e;
}
```

### Express example

```js
app.post('/pay', (req, res) => {
  const p = bakong.createQR({ amount: 2, currency: 'USD', billNumber: req.body.orderId });
  orders.save(req.body.orderId, p.md5);              // keep the md5!
  res.json({ md5: p.md5, qr: p.toDataURL(), expiresAt: p.expiresAt });
});

app.get('/pay/:md5/status', async (req, res) => {
  const r = await bakong.checkByMd5(req.params.md5);
  res.json({ paid: r.paid, transaction: r.data });
});
```

## Logo

| `logo` | Result |
| --- | --- |
| `'auto'` (default) | ៛ when `currency` is `KHR`, $ when `USD` |
| `'usd'` / `'khr'` | force one |
| `'both'` | $ and ៛ side by side |
| `{ href: 'data:image/png;base64,...' }` | your own logo |
| `'none'` | no logo |

The glyphs are embedded as vector paths, so they look the same everywhere with no font required. The logo covers ~5% of the QR (error-correction level H), which stays scannable — change the size with `logoScale` (keep it ≤ 0.25).

```js
await payment.toPNG({ style: 'plain', logo: 'both', size: 600 });
```

## Render options

`payment.toSVG(opts)`, `toPNG(opts)`, `toDataURL(opts)`, `toPNGDataURL(opts)` all take:

| option | default | notes |
| --- | --- | --- |
| `style` | `'card'` | `'card'` = red KHQR header + name + amount, `'plain'` = QR only |
| `size` | 360 / 400 | width in px (PNG is rendered at 2×) |
| `dark` / `light` | `#000` / `#fff` | QR colours |
| `headerColor` | `#E1232E` | card header |
| `logo`, `logoScale` | `'auto'`, `0.22` | see above |
| `fontFiles` | – | PNG only: paths to fonts (e.g. a Khmer `.ttf`) if your merchant name is Khmer and the server has no Khmer font |

Set defaults once with `new BakongPay({ ..., render: { style: 'plain' } })`.

There are also standalone helpers if you already have a KHQR string: `renderSVG(qr, opts)`, `renderPNG(qr, opts)`.

## Checking payments

```js
await bakong.checkByMd5(md5)
await bakong.checkByHash(hash)
await bakong.checkByShortHash(shortHash, amount, 'USD')
await bakong.checkByInstructionRef(ref)
await bakong.checkByExternalRef(ref)
await bakong.client.checkByMd5List([md5a, md5b])
await bakong.client.renewToken('you@email.com')
```

All lookups return `{ paid, data, message, errorCode, raw }`. `paid` is `true` when Bakong returns a transaction. A payment that is not (yet) found is **not** an error — `paid` is `false`.

Errors are `BakongError` with a `code`: `CONFIG`, `KHQR`, `HTTP` (has `.status`, e.g. 401 = bad/expired token), `NETWORK`, `INVALID_RESPONSE`, `TIMEOUT`, `ABORTED`.

### Notes

- You need a Bakong Open API token to check payments. Register on the NBC Bakong Open API portal; tokens expire, so renew when you get `HTTP 401`.
- Some developers report the Bakong API only answers from Cambodian IPs. If checks time out from a foreign server, run the checking code from a host in Cambodia.
- A KHQR with an amount must have an expiry — `expireMinutes` defaults to 10.
- Always store the `md5` with your order; it is the key you check with.
- For production, confirm `data.amount` and `data.currency` match your order before fulfilling it.

## Merchant vs individual KHQR

Pass both `merchantId` and `acquiringBank` to make a *merchant* KHQR; omit both for an *individual* KHQR.

```js
new BakongPay({ bakongAccountId: 'shop@aba', merchantName: 'My Shop', merchantId: '123456', acquiringBank: 'ABA Bank', token });
```

## License

MIT © SOVANN DEV. Currency glyph outlines are derived from Noto Sans Khmer (SIL Open Font License 1.1).
