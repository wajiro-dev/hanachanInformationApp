import { renderCardPage } from '../../views/card-page.js';
import { escapeHtml } from '../../views/html.js';

export const CLIENT_SCRIPT_PATH = '/auth/assets/client.js';

export { escapeHtml };

export interface LayoutOptions {
  readonly title: string;
  readonly body: string;
  readonly wide?: boolean;
}

export function renderAuthLayout({ title, body, wide }: LayoutOptions): string {
  return renderCardPage({
    title,
    body,
    scripts: `<script src="${CLIENT_SCRIPT_PATH}" defer></script>`,
    ...(wide === undefined ? {} : { wide }),
  });
}

export interface MessageOptions {
  readonly error?: string | undefined;
  readonly notice?: string | undefined;
}

export function renderMessages({ error, notice }: MessageOptions): string {
  const errorAttr = error === undefined ? ' hidden' : '';
  const errorText = error === undefined ? '' : escapeHtml(error);
  const noticeBlock = notice === undefined ? '' : `<p class="msg ok">${escapeHtml(notice)}</p>`;
  return `${noticeBlock}<p role="alert" class="msg err" data-auth-error${errorAttr}>${errorText}</p>`;
}
