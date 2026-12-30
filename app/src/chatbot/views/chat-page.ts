import type { CurrentUser } from '../../http/feature-module.js';
import { escapeHtml } from '../../views/html.js';
import { renderTopPage } from '../../views/top-page.js';

/** 画面側スクリプトの配信パス(認証ゲートの内側)。 */
export const CHAT_CLIENT_SCRIPT_PATH = '/chat/client.js';
/** 質問の送信先。 */
export const CHAT_MESSAGES_PATH = '/chat/messages';

/** 画面側スクリプトが参照する要素の id。 */
export const CHAT_ELEMENT_IDS = {
  root: 'chat-root',
  log: 'chat-log',
  form: 'chat-form',
  input: 'chat-input',
  send: 'chat-send',
  clear: 'chat-clear',
  status: 'chat-status',
} as const;

export interface ChatPageInput {
  readonly user: CurrentUser | undefined;
  /** 機能の有効・無効(運営者設定)。無効のとき入力は出さない。 */
  readonly enabled: boolean;
  /** 質問の最大文字数(運営者設定)。入力欄の `maxlength` になる。 */
  readonly maxQuestionChars: number;
}

const NOTICE = `<ul class="notes">
  <li>このチャットは =LOVE 大場花菜さんの非公式ファンサイトの機能で、公式とは関係ありません。</li>
  <li>回答は AI が生成しており、誤りを含むことがあります。公式サイトで確認してください。</li>
  <li>会話は保存されません。画面を閉じる・再読み込みすると消えます。</li>
</ul>`;

function renderForm(maxQuestionChars: number): string {
  const ids = CHAT_ELEMENT_IDS;
  const max = Math.max(1, Math.trunc(maxQuestionChars));
  return `<div class="panel">
  <div class="chat-head"><button type="button" class="link-btn" id="${ids.clear}">会話を消去</button></div>
  <div id="${ids.log}" role="log" aria-live="polite"></div>
  <p id="${ids.status}" role="status"></p>
  <form id="${ids.form}" class="compose">
    <div class="field">
      <label for="${ids.input}">質問(${max}文字まで)</label>
      <textarea id="${ids.input}" name="question" rows="3" maxlength="${max}" required></textarea>
    </div>
    <div class="actions"><button type="submit" class="btn" id="${ids.send}">送信</button></div>
  </form>
</div>
<script src="${escapeHtml(CHAT_CLIENT_SCRIPT_PATH)}" defer></script>`;
}

/** チャット画面(HTML 文書)を描画する。共通レイアウトの上に載せる。 */
export function renderChatPage(input: ChatPageInput): string {
  const body = input.enabled
    ? renderForm(input.maxQuestionChars)
    : '<p class="msg info">現在利用できません。しばらくしてからお試しください。</p>';
  const main = `${NOTICE}
<section id="${CHAT_ELEMENT_IDS.root}" data-max-question-chars="${input.enabled ? Math.max(1, Math.trunc(input.maxQuestionChars)) : ''}">
${body}
</section>`;
  return renderTopPage(input.user, main, {
    title: 'AI チャット',
    current: 'chat',
    hero: {
      title: 'AI チャット',
      lead: '確認済みの情報をもとに、大場花菜さんのことを質問できます。',
    },
  });
}
