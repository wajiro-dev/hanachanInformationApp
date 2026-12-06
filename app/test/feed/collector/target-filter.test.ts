import { describe, expect, it } from 'vitest';
import { isTargetTitle } from '../../../src/feed/collector/target-filter.js';

describe('isTargetTitle', () => {
  it('※の対象に大場花菜が含まれれば対象(2.4)', () => {
    expect(isTargetTitle('イベント開催 ※大場花菜、山本杏奈')).toBe(true);
  });
  it('区切り文字 , ・ / 空白でも分割する', () => {
    expect(isTargetTitle('A ※山本杏奈,大場花菜')).toBe(true);
    expect(isTargetTitle('A ※山本杏奈・大場花菜')).toBe(true);
    expect(isTargetTitle('A ※山本杏奈/大場花菜')).toBe(true);
    expect(isTargetTitle('A ※山本杏奈 大場花菜')).toBe(true);
  });
  it('※＝LOVE は全角半角とも対象(2.5)', () => {
    expect(isTargetTitle('A ※＝LOVE')).toBe(true);
    expect(isTargetTitle('A ※=LOVE')).toBe(true);
  });
  it('※なしはグループ全体として対象(2.6)', () => {
    expect(isTargetTitle('グッズ発売のお知らせ')).toBe(true);
  });
  it('他メンバーのみは除外(2.7)', () => {
    expect(isTargetTitle('A ※齋藤樹愛羅')).toBe(false);
  });
  it('※より前の大場花菜は判定に使わない(2.8)', () => {
    expect(isTargetTitle('大場花菜 バースデー ※齋藤樹愛羅')).toBe(false);
  });
  it('完全一致のみ(部分一致は対象外)', () => {
    expect(isTargetTitle('A ※大場花菜子')).toBe(false);
    expect(isTargetTitle('A ※=LOVE2')).toBe(false);
  });
  it('※の後が空なら除外', () => {
    expect(isTargetTitle('A ※')).toBe(false);
    expect(isTargetTitle('A ※  、 ')).toBe(false);
  });
  it('最初の※より後ろ全体を対象とする', () => {
    expect(isTargetTitle('A ※齋藤樹愛羅 ※ 大場花菜')).toBe(true);
    expect(isTargetTitle('A ※齋藤樹愛羅 ※大場花菜')).toBe(false);
    expect(isTargetTitle('大場花菜 ※齋藤樹愛羅')).toBe(false);
  });
});
