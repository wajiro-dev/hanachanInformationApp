import { createHash } from 'node:crypto';

export type ColorToken =
  | 'ink'
  | 'bg'
  | 'surface'
  | 'muted'
  | 'line'
  | 'lineStrong'
  | 'accent'
  | 'accentText'
  | 'accentSoft'
  | 'onGrad'
  | 'gradFrom'
  | 'gradTo'
  | 'focus';

export const PALETTE: {
  readonly light: Readonly<Record<ColorToken, string>>;
  readonly dark: Readonly<Record<ColorToken, string>>;
} = {
  light: {
    ink: '#2b2230',
    bg: '#fffaf4',
    surface: '#ffffff',
    muted: '#6a5d73',
    line: '#f6e3d0',
    lineStrong: '#8f6f55',
    accent: '#f26b1d',
    accentText: '#a63a08',
    accentSoft: '#ffe8d6',
    onGrad: '#2b2230',
    gradFrom: '#ffb347',
    gradTo: '#ff6a1a',
    focus: '#a63a08',
  },
  dark: {
    ink: '#fbf1e8',
    bg: '#1c1510',
    surface: '#271d15',
    muted: '#bfae9d',
    line: '#42301f',
    lineStrong: '#9c846c',
    accent: '#f26b1d',
    accentText: '#ffb067',
    accentSoft: '#4a2a14',
    onGrad: '#2b2230',
    gradFrom: '#ffb347',
    gradTo: '#ff6a1a',
    focus: '#ffb347',
  },
};

export const CONTRAST_PAIRS: readonly {
  readonly text: ColorToken;
  readonly background: ColorToken;
  readonly min: 3 | 4.5;
}[] = [
  { text: 'ink', background: 'bg', min: 4.5 },
  { text: 'ink', background: 'surface', min: 4.5 },
  { text: 'ink', background: 'accentSoft', min: 4.5 },
  { text: 'muted', background: 'bg', min: 4.5 },
  { text: 'muted', background: 'surface', min: 4.5 },
  { text: 'accentText', background: 'bg', min: 4.5 },
  { text: 'accentText', background: 'surface', min: 4.5 },
  { text: 'accentText', background: 'accentSoft', min: 4.5 },
  { text: 'onGrad', background: 'gradFrom', min: 4.5 },
  { text: 'onGrad', background: 'gradTo', min: 4.5 },
  { text: 'lineStrong', background: 'bg', min: 3 },
  { text: 'lineStrong', background: 'surface', min: 3 },
  { text: 'focus', background: 'bg', min: 3 },
  { text: 'focus', background: 'surface', min: 3 },
];

const kebab = (token: string): string => token.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

function renderVariables(colors: Readonly<Record<ColorToken, string>>): string {
  return (Object.keys(colors) as ColorToken[])
    .map((token) => `--${kebab(token)}: ${colors[token]};`)
    .join(' ');
}

const BODY_CSS = `
:root {
  --grad: linear-gradient(135deg, var(--grad-from) 0%, var(--grad-to) 100%);
  --radius: 16px;
  --shadow: 0 6px 24px color-mix(in srgb, var(--accent) 18%, transparent);
  --font: "Hiragino Sans", "Noto Sans JP", "Yu Gothic", system-ui, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: var(--bg); color: var(--ink); font-family: var(--font); line-height: 1.7; overflow-wrap: anywhere; }
[hidden] { display: none !important; }
a { color: var(--accent-text); }
h1, h2, h3 { line-height: 1.35; }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }

.top { position: sticky; top: 0; z-index: 10; background: color-mix(in srgb, var(--bg) 88%, transparent); border-bottom: 1px solid var(--line); backdrop-filter: blur(12px); }
.bar { max-width: 56rem; margin: 0 auto; padding: 8px 16px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
.logo { font-weight: 800; letter-spacing: .02em; color: var(--accent-text); text-decoration: none; }
.tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-left: auto; }
.tabs a { display: inline-block; min-height: 44px; padding: 8px 14px; line-height: 28px; border-radius: 999px; font-size: .9rem; color: var(--muted); text-decoration: none; }
.tabs a[aria-current="page"] { background: var(--accent-soft); color: var(--accent-text); font-weight: 700; }
.account { display: flex; align-items: center; gap: 8px; font-size: .8rem; color: var(--muted); }

.hero { max-width: 56rem; width: 100%; margin: 20px auto 0; padding: 0 16px; }
.hero-card { position: relative; overflow: hidden; padding: 28px 24px; border-radius: 24px; background: var(--grad); color: var(--on-grad); box-shadow: var(--shadow); }
.hero-card::after { content: ""; position: absolute; right: -40px; top: -40px; width: 180px; height: 180px; border-radius: 50%; background: color-mix(in srgb, var(--surface) 20%, transparent); pointer-events: none; }
.hero-card > * { position: relative; z-index: 1; }
.hero-card h1 { margin: 0 0 4px; font-size: 1.5rem; }
.hero-card p { margin: 0; font-size: .9rem; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.chip { padding: 4px 12px; border-radius: 999px; background: var(--surface); color: var(--ink); font-size: .8rem; }

main:not(.card-body) { flex: 1; width: 100%; max-width: 56rem; margin: 0 auto; padding: 24px 16px 48px; }
main:not(.card-body) > * + * { margin-top: 16px; }
.site-footer { width: 100%; max-width: 56rem; margin: 0 auto; padding: 0 16px 32px; font-size: .78rem; color: var(--muted); }
.site-footer p { margin: 0 0 4px; }

.meta { font-size: .78rem; color: var(--muted); }
.panel { padding: 16px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow); }
.notes { margin: 0; padding: 12px 16px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--accent-soft); color: var(--ink); font-size: .82rem; }
ul.notes { padding-left: 32px; }
.list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.item, .card-item { padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); }
.item a { font-weight: 600; text-decoration: none; }
.item a:hover { text-decoration: underline; }
.item.day { display: grid; grid-template-columns: 56px 1fr; gap: 14px; align-items: start; }
.date-badge { padding: 6px 0; border-radius: 12px; background: var(--accent-soft); color: var(--accent-text); text-align: center; line-height: 1.2; }
.date-badge b { display: block; font-size: 1.4rem; }
.date-badge span { font-size: .7rem; font-weight: 700; }
.tag { display: inline-block; margin-right: 6px; padding: 2px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--accent-text); font-size: .7rem; font-weight: 700; }

.btn { display: inline-block; min-height: 44px; padding: 10px 18px; border: 0; border-radius: 999px; background: var(--grad); color: var(--on-grad); font: inherit; font-weight: 700; text-align: center; text-decoration: none; cursor: pointer; }
.btn.ghost { border: 1px solid var(--line-strong); background: var(--surface); color: var(--ink); }
.btn:disabled { opacity: .6; cursor: not-allowed; }
.link-btn { min-height: 44px; padding: 4px 8px; border: 0; border-radius: 8px; background: none; color: var(--muted); font: inherit; font-size: .8rem; text-decoration: underline; cursor: pointer; }
.link-btn:hover { color: var(--accent-text); }

.field, label.field { display: grid; gap: 4px; font-size: .85rem; font-weight: 600; color: var(--muted); }
input, textarea { width: 100%; padding: 11px 14px; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--bg); color: var(--ink); font: inherit; font-size: 1rem; }
textarea { resize: vertical; }
form.stack { display: grid; gap: 14px; }

.msg { margin: 0; padding: 10px 14px; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--surface); color: var(--ink); font-size: .85rem; }
.msg.err { border-left: 6px solid var(--accent-text); background: var(--accent-soft); }
.msg.ok { border-left: 6px solid var(--line-strong); }
.msg.info { background: var(--accent-soft); }

.wrap { flex: 1; display: grid; place-items: center; padding: 24px 16px; }
.card { width: 100%; max-width: 26rem; overflow: hidden; border: 1px solid var(--line); border-radius: 24px; background: var(--surface); box-shadow: var(--shadow); }
.card.wide { max-width: 40rem; }
.brand { position: relative; overflow: hidden; padding: 28px 24px 20px; background: var(--grad); color: var(--on-grad); }
.brand::after { content: ""; position: absolute; right: -40px; top: -40px; width: 160px; height: 160px; border-radius: 50%; background: color-mix(in srgb, var(--surface) 20%, transparent); pointer-events: none; }
.brand > * { position: relative; z-index: 1; }
.brand h1 { margin: 0; font-size: 1.3rem; }
.brand p { margin: 2px 0 0; font-size: .85rem; }
.card-body { padding: 24px; }
.card-body h2 { margin: 0 0 16px; font-size: 1.1rem; }
.card-body form { display: grid; gap: 14px; margin: 16px 0; }
.card-body .btn { display: block; width: 100%; }
.card-body h3 { margin: 20px 0 6px; font-size: 1rem; }
.card-body ul { margin: 0 0 8px; padding-left: 1.4rem; }
.card-body .links { display: grid; gap: 4px; margin-top: 18px; font-size: .85rem; text-align: center; }
.card-footer { padding: 0 16px 28px; font-size: .78rem; color: var(--muted); text-align: center; }
.card-footer p { margin: 0 0 4px; }

.chat-head { display: flex; justify-content: flex-end; margin: -4px 0 8px; }
#chat-log { display: flex; flex-direction: column; gap: 10px; min-height: 14rem; padding: 4px 0; }
#chat-log > [data-role] { max-width: 90%; padding: 10px 14px; border-radius: 16px; font-size: .9rem; white-space: pre-wrap; overflow-wrap: anywhere; }
#chat-log > [data-role="user"] { align-self: flex-end; border-bottom-right-radius: 4px; background: var(--grad); color: var(--on-grad); }
#chat-log > [data-role="assistant"] { align-self: flex-start; border-bottom-left-radius: 4px; background: var(--accent-soft); color: var(--ink); }
#chat-log > [data-role="sources"] { align-self: flex-start; border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
#chat-log > [data-role="sources"] p { margin: 0 0 4px; }
#chat-log > [data-role="sources"] ul { margin: 0 0 4px; padding-left: 1.2rem; }
#chat-status { min-height: 1.4em; margin: 0; font-size: .8rem; color: var(--muted); }
.compose { display: flex; align-items: stretch; gap: 8px; margin-top: 12px; }
.compose .field { display: flex; flex: 1; flex-direction: column; }
.compose textarea { flex: 1; border-radius: 16px; }
.compose .actions { display: flex; align-items: stretch; margin-top: calc(.85rem * 1.7 + 4px); }
.compose .actions .btn { min-width: 6.5rem; border-radius: 16px; font-size: 1.05rem; }

.status-line { margin: 0; font-weight: 700; }
.action-row { margin: 0; }

@media (max-width: 36rem) {
  .tabs { margin-left: 0; width: 100%; }
  .tabs a { padding: 8px 10px; }
  .compose { flex-direction: column; }
  .compose .actions { margin-top: 0; }
  .compose .actions .btn { width: 100%; }
}
@media (prefers-color-scheme: dark) {
  :root { __DARK__ }
}
@media (prefers-reduced-motion: no-preference) {
  .btn, .link-btn, .item, .tabs a { transition: transform .15s ease, box-shadow .15s ease, background-color .15s ease; }
  .item:hover { transform: translateY(-2px); box-shadow: var(--shadow); }
  .btn:hover { transform: translateY(-1px); }
}
`;

export const APP_CSS: string =
  `:root { ${renderVariables(PALETTE.light)} }` +
  BODY_CSS.replace('__DARK__', renderVariables(PALETTE.dark));

export const APP_CSS_PATH = '/assets/app.css';

export const APP_CSS_HREF: string = `${APP_CSS_PATH}?v=${createHash('sha256').update(APP_CSS).digest('hex').slice(0, 12)}`;
