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
    expect(html).toContain('ログイン中');
    expect(html).toContain('<a href="/chat" aria-current="page">AIチャット</a>');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).not.toContain('<style');
    expect(html).not.toContain('style=');
  });

  it('id・role・aria-live を維持し、注意書きは 3 項目', () => {
    const html = renderChatPage(on);
    for (const id of [
      'chat-root',
      'chat-log',
      'chat-form',
      'chat-input',
      'chat-send',
      'chat-clear',
      'chat-status',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toMatch(/<div id="chat-log" role="log" aria-live="polite">/);
    expect(html).toMatch(/<p id="chat-status" role="status">/);
    expect(html).toContain('data-max-question-chars="300"');
    const notes = html.slice(html.indexOf('<ul class="notes">'), html.indexOf('</ul>'));
    expect(notes.match(/<li>/g)).toHaveLength(3);
  });

  it('送信は入力欄と同じフォーム、「会話を消去」はログの上に離して置く', () => {
    const html = renderChatPage(on);
    const form = html.slice(html.indexOf('<form id="chat-form"'), html.indexOf('</form>'));
    expect(form).toContain('id="chat-input"');
    expect(form).toContain('type="submit" class="btn" id="chat-send"');
    expect(form).not.toContain('chat-clear');
    expect(html).toContain(
      '<button type="button" class="link-btn" id="chat-clear">会話を消去</button>',
    );
    expect(html.indexOf('chat-clear')).toBeLessThan(html.indexOf('id="chat-log"'));
    expect(html.indexOf('chat-input')).toBeGreaterThan(html.indexOf('id="chat-log"'));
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
    expect(html).not.toContain('@e.com');
  });
});
