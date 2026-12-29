import { describe, expect, it } from 'vitest';
import { CHAT_CLIENT_SCRIPT_PATH, renderChatPage } from '../../../src/chatbot/views/chat-page.js';

const on = { user: { id: 'u1', email: 'a@example.com' }, enabled: true, maxQuestionChars: 300 };

describe('renderChatPage', () => {
  it('案内文・リンク・入力欄・ボタン・スクリプトを出す', () => {
    const html = renderChatPage(on);
    expect(html).toContain('name="viewport"');
    expect(html).toContain('非公式');
    expect(html).toContain('AI が生成');
    expect(html).toContain('誤りを含む');
    expect(html).toContain('会話は保存されません');
    expect(html).toContain('<a href="/news">NEWS</a>');
    expect(html).toContain('<a href="/schedule">SCHEDULE</a>');
    expect(html).toContain('id="chat-log"');
    expect(html).toMatch(/<textarea id="chat-input"[^>]*maxlength="300"/);
    expect(html).toContain('id="chat-send"');
    expect(html).toContain('id="chat-clear"');
    expect(html).toContain(`<script src="${CHAT_CLIENT_SCRIPT_PATH}" defer></script>`);
    expect(html).toContain('ログイン中: a@example.com');
  });

  it('無効のときは「現在利用できません」を出し、入力を出さない', () => {
    const html = renderChatPage({ ...on, enabled: false });
    expect(html).toContain('現在利用できません');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('chat-send');
    expect(html).not.toContain(CHAT_CLIENT_SCRIPT_PATH);
    expect(html).toContain('非公式');
    expect(html).toContain('<a href="/news">NEWS</a>');
  });

  it('外部由来の文字列(メールアドレス)をエスケープする', () => {
    const html = renderChatPage({ ...on, user: { id: 'u', email: '<script>x</script>@e.com' } });
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;x');
  });
});
