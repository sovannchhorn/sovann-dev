import QRCode from 'qrcode';
import { DOLLAR, RIEL, type Glyph } from './glyphs.js';
import { BakongError } from './errors.js';

export type Currency = 'USD' | 'KHR';

export interface RenderOptions {
  /** 'plain' = just the QR. 'card' = KHQR-style card with header, name and amount. Default 'card'. */
  style?: 'plain' | 'card';
  /** Output width in px. Default 400 (plain) / 360 (card). */
  size?: number;
  /** Quiet zone in modules (plain). Default 2. */
  margin?: number;
  /** Module colour. Default '#000000'. */
  dark?: string;
  /** Background colour. Default '#ffffff'. */
  light?: string;
  /**
   * Centre logo.
   *  - 'auto' (default): ៛ for KHR, $ for USD
   *  - 'usd' | 'khr': force one
   *  - 'both': $ and ៛ side by side
   *  - 'none'
   *  - { href }: your own image (data: URI or URL) in the centre
   */
  logo?: 'auto' | 'usd' | 'khr' | 'both' | 'none' | { href: string };
  /** Logo size as a fraction of the QR width. Default 0.22 (safe with error-correction level H). */
  logoScale?: number;
  /** Used by 'auto' logo and the card. */
  currency?: Currency;
  merchantName?: string;
  amount?: number;
  /** Card header colour. Default KHQR red '#E1232E'. */
  headerColor?: string;
  fontFamily?: string;
  /** PNG only: extra font files (e.g. a Khmer .ttf) so Khmer merchant names render on servers without Khmer fonts. */
  fontFiles?: string[];
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function glyphEl(g: Glyph, cx: number, cy: number, height: number, fill: string): string {
  const s = height / (g.y2 - g.y1);
  const tx = cx - s * ((g.x1 + g.x2) / 2);
  const ty = cy - s * ((g.y1 + g.y2) / 2);
  return `<path transform="translate(${r(tx)} ${r(ty)}) scale(${r(s)})" d="${g.d}" fill="${fill}"/>`;
}

const r = (n: number) => Math.round(n * 1000) / 1000;

function logoMarkup(o: Required<Pick<RenderOptions, 'dark' | 'light' | 'logoScale'>> & RenderOptions, n: number): string {
  const mode = o.logo ?? 'auto';
  if (mode === 'none') return '';
  const c = (n + 2 * (o.margin ?? 0)) / 2; // centre in module units
  const D = n * o.logoScale;
  const ring = 0.7; // white ring thickness, in modules

  if (typeof mode === 'object') {
    const rad = D / 2 + ring;
    return (
      `<circle cx="${c}" cy="${c}" r="${r(rad)}" fill="${o.light}"/>` +
      `<image href="${esc(mode.href)}" x="${r(c - D / 2)}" y="${r(c - D / 2)}" width="${r(D)}" height="${r(D)}" preserveAspectRatio="xMidYMid meet"/>`
    );
  }

  const kind = mode === 'auto' ? (o.currency === 'KHR' ? 'khr' : 'usd') : mode;

  if (kind === 'both') {
    const d = D * 0.62;
    const gap = D * 0.06;
    const w = 2 * d + 3 * gap;
    const h = d + 2 * gap;
    const circle = (cx: number, g: Glyph, gh: number) =>
      `<circle cx="${r(cx)}" cy="${c}" r="${r(d / 2)}" fill="${o.dark}"/>` + glyphEl(g, cx, c, gh, o.light);
    return (
      `<rect x="${r(c - w / 2 - ring)}" y="${r(c - h / 2 - ring)}" width="${r(w + 2 * ring)}" height="${r(h + 2 * ring)}" rx="${r(h / 2 + ring)}" fill="${o.light}"/>` +
      circle(c - d / 2 - gap / 2, DOLLAR, d * 0.62) +
      circle(c + d / 2 + gap / 2, RIEL, d * 0.6)
    );
  }

  const glyph = kind === 'khr' ? RIEL : DOLLAR;
  const gh = D * (kind === 'khr' ? 0.6 : 0.62);
  return (
    `<circle cx="${c}" cy="${c}" r="${r(D / 2 + ring)}" fill="${o.light}"/>` +
    `<circle cx="${c}" cy="${c}" r="${r(D / 2)}" fill="${o.dark}"/>` +
    glyphEl(glyph, c, c, gh, o.light)
  );
}

/** Module-unit drawing of the QR (+ logo). Returns the inner SVG and the total size in modules. */
function qrBody(text: string, o: RenderOptions & { dark: string; light: string; logoScale: number; margin: number }) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const total = n + 2 * o.margin;
  let d = '';
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (!qr.modules.get(row, col)) { col++; continue; }
      const start = col;
      while (col < n && qr.modules.get(row, col)) col++;
      d += `M${start + o.margin} ${row + o.margin}h${col - start}v1h-${col - start}z`;
    }
  }
  const body =
    `<rect width="${total}" height="${total}" fill="${o.light}"/>` +
    `<path d="${d}" fill="${o.dark}" shape-rendering="crispEdges"/>` +
    logoMarkup(o, n);
  return { body, total };
}

const fmtAmount = (amount: number, currency?: Currency) =>
  currency === 'KHR' ? Math.round(amount).toLocaleString('en-US') : amount.toFixed(2);

/** Render a KHQR string to an SVG string. */
export function renderSVG(khqr: string, options: RenderOptions = {}): string {
  const o = {
    ...options,
    style: options.style ?? 'card',
    dark: options.dark ?? '#000000',
    light: options.light ?? '#ffffff',
    logoScale: options.logoScale ?? 0.22,
    margin: options.margin ?? 2,
  };

  if (o.style === 'plain') {
    const { body, total } = qrBody(khqr, o);
    const size = o.size ?? 400;
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}">${body}</svg>`;
  }

  // Card: QR gets a 0 quiet zone since the card's white space already provides one.
  const { body, total } = qrBody(khqr, { ...o, margin: 0 });
  const W = 360;
  const qrW = 280;
  const qrY = 206;
  const H = qrY + qrW + 28;
  const font = esc(o.fontFamily ?? "'Noto Sans Khmer','Khmer OS',Arial,Helvetica,sans-serif");
  const head = o.headerColor ?? '#E1232E';
  const name = o.merchantName
    ? `<text x="${W / 2}" y="112" text-anchor="middle" font-size="19" fill="#555555">${esc(o.merchantName)}</text>`
    : '';
  const amt =
    o.amount != null
      ? `<text x="${W / 2}" y="160" text-anchor="middle" font-size="36" font-weight="700" fill="#111111">${esc(fmtAmount(o.amount, o.currency))}<tspan font-size="16" font-weight="600" fill="#777777" dx="6">${o.currency ?? ''}</tspan></text>`
      : '';
  const size = o.size ?? 360;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${size}" height="${r((size * H) / W)}" font-family="${font}">` +
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="18" fill="#ffffff" stroke="#e3e3e3"/>` +
    `<path d="M0.5 18.5Q0.5 0.5 18.5 0.5H${W - 18.5}Q${W - 0.5} 0.5 ${W - 0.5} 18.5V72H0.5Z" fill="${head}"/>` +
    `<text x="${W / 2}" y="49" text-anchor="middle" font-size="29" font-weight="800" letter-spacing="3" fill="#ffffff">KHQR</text>` +
    name + amt +
    `<line x1="24" y1="184" x2="${W - 24}" y2="184" stroke="#cccccc" stroke-width="1.5" stroke-dasharray="5 5"/>` +
    `<g transform="translate(${(W - qrW) / 2} ${qrY}) scale(${r(qrW / total)})">${body}</g>` +
    `</svg>`
  );
}

/** Render a KHQR string to a PNG Buffer (needs the optional dependency @resvg/resvg-js). */
export async function renderPNG(khqr: string, options: RenderOptions = {}): Promise<Buffer> {
  const svg = renderSVG(khqr, options);
  return svgToPNG(svg, options);
}

export async function svgToPNG(svg: string, options: RenderOptions = {}): Promise<Buffer> {
  let Resvg: typeof import('@resvg/resvg-js').Resvg;
  try {
    ({ Resvg } = await import('@resvg/resvg-js'));
  } catch (cause) {
    throw new BakongError('CONFIG', 'PNG output needs the optional dependency "@resvg/resvg-js". Run: npm i @resvg/resvg-js', { cause });
  }
  const width = options.size ?? (options.style === 'plain' ? 400 : 360);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: width * 2 }, // 2x for crisp scanning
    font: { loadSystemFonts: true, fontFiles: options.fontFiles, defaultFontFamily: 'Arial' },
  });
  return resvg.render().asPng();
}

export function svgToDataURL(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}
