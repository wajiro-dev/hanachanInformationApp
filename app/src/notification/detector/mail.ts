import { escapeHtml } from '../../views/html.js';
import type { NotificationEvent } from '../types.js';

export interface ComposedMail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly unsubscribeUrl: string;
}

export interface ComposeMailInput {
  readonly event: NotificationEvent;
  readonly siteBaseUrl: string;
  readonly unsubscribeToken: string;
  readonly operatorContact: string;
}

const KIND_LABEL = { news: '新着', schedule: '今日の予定' } as const;
const KIND_NAME = { news: 'NEWS', schedule: 'SCHEDULE' } as const;
const SITE_TITLE = '大場花菜 情報まとめ';
const DISCLAIMER =
  'このメールは =LOVE 大場花菜さんの非公式ファンサイトから送信しています。公式とは関係ありません。情報の出典は公式サイト(equal-love.jp)です。';

const singleLine = (value: string): string => value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

export function composeMail({
  event,
  siteBaseUrl,
  unsubscribeToken,
  operatorContact,
}: ComposeMailInput): ComposedMail {
  const base = siteBaseUrl.replace(/\/+$/, '');
  const unsubscribeUrl = `${base}/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;
  const settingsUrl = `${base}/notifications`;
  const title = singleLine(event.title);
  const subject = `【${KIND_LABEL[event.source]}】${title}`;
  const kind = KIND_NAME[event.source];
  const contact = singleLine(operatorContact);

  const text = [
    `【${KIND_LABEL[event.source]}】${title}`,
    '',
    `種別: ${kind}`,
    `日付: ${event.date}`,
    `カテゴリ: ${singleLine(event.category)}`,
    `公式サイトで見る: ${event.url}`,
    '',
    DISCLAIMER,
    '',
    `通知設定: ${settingsUrl}`,
    `配信停止: ${unsubscribeUrl}`,
    '',
    `送信者: ${SITE_TITLE}(運営者)`,
    `連絡先: ${contact}`,
    '',
  ].join('\n');

  const html = `<!doctype html>
<html lang="ja">
<body>
<h1>【${KIND_LABEL[event.source]}】${escapeHtml(title)}</h1>
<ul>
<li>種別: ${kind}</li>
<li>日付: ${escapeHtml(event.date)}</li>
<li>カテゴリ: ${escapeHtml(singleLine(event.category))}</li>
</ul>
<p><a href="${escapeHtml(event.url)}">公式サイトで見る</a></p>
<p>${escapeHtml(DISCLAIMER)}</p>
<p><a href="${escapeHtml(settingsUrl)}">通知設定</a> / <a href="${escapeHtml(unsubscribeUrl)}">配信停止</a></p>
<p>送信者: ${escapeHtml(SITE_TITLE)}(運営者)<br />連絡先: ${escapeHtml(contact)}</p>
</body>
</html>
`;

  return { subject, text, html, unsubscribeUrl };
}
