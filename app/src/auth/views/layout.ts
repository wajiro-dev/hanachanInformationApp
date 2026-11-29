import { SITE_NAME } from '../../views/top-page.js';

export const CLIENT_SCRIPT_PATH = '/auth/assets/client.js';

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

export interface LayoutOptions {
  readonly title: string;
  readonly body: string;
}

const STYLE = `
      body { font-family: system-ui, sans-serif; margin: 0; background: #fafafa; color: #222; }
      main { max-width: 28rem; margin: 2rem auto; padding: 0 1rem; }
      form { display: grid; gap: 0.75rem; margin: 1rem 0; }
      label { display: grid; gap: 0.25rem; }
      input, button, .button { font: inherit; padding: 0.5rem; }
      button, .button { cursor: pointer; text-align: center; text-decoration: none; border: 1px solid #888; background: #fff; color: inherit; border-radius: 4px; }
      [role="alert"] { color: #b00020; }
      [data-auth-notice], .notice { color: #1b5e20; }
      footer { max-width: 28rem; margin: 2rem auto; padding: 0 1rem; font-size: 0.85rem; color: #555; }
      [hidden] { display: none; }`;

export function renderAuthLayout({ title, body }: LayoutOptions): string {
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} | ${SITE_NAME}</title>
    <style>${STYLE}
    </style>
  </head>
  <body>
    <main>
      <h1>${SITE_NAME}</h1>
${body}
    </main>
    <footer>
      <p>このサイトは =LOVE 大場花菜さんの非公式ファンサイトです。公式とは関係ありません。</p>
      <p><a href="/privacy">プライバシーポリシー</a></p>
    </footer>
    <script src="${CLIENT_SCRIPT_PATH}" defer></script>
  </body>
</html>
`;
}

export interface MessageOptions {
  readonly error?: string | undefined;
  readonly notice?: string | undefined;
}

export function renderMessages({ error, notice }: MessageOptions): string {
  const errorAttr = error === undefined ? ' hidden' : '';
  const errorText = error === undefined ? '' : escapeHtml(error);
  const noticeBlock = notice === undefined ? '' : `<p class="notice">${escapeHtml(notice)}</p>`;
  return `${noticeBlock}<p role="alert" data-auth-error${errorAttr}>${errorText}</p>`;
}
