import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeVocabulary, syncVocabulary, loadVocabulary, VOCAB_KEY, vocabularyTsv } from '../lib/vocabulary-list.js';

const w = (word, generalMeaning = '配分', exampleSentence = '') => ({ word, generalMeaning, exampleSentence });
const rec = (id, date, ...unknownWords) => ({ id, date, unknownWords });
const FAIL = '意味を取得できませんでした';

test('Long と Quick を統合し、大文字小文字・空白を無視して重複除去する', () => {
  const list = mergeVocabulary([], {
    long: [rec('l1', '2026-01-01T00:00:00Z', w('Allocate'), w('rare'))],
    quick: [rec('q1', '2026-02-01T00:00:00Z', w(' allocate '))]
  });
  assert.equal(list.length, 2);
  const a = list.find((v) => v.word.toLowerCase() === 'allocate');
  assert.equal(a.count, 2);
  assert.deepEqual(a.modes, ['long', 'quick']);
  assert.equal(a.firstSeen, '2026-01-01T00:00:00Z');
  assert.equal(a.lastSeen, '2026-02-01T00:00:00Z');
  assert.equal(list[0].word.toLowerCase(), 'allocate'); // lastSeen の新しい順
});

test('何度統合しても count は増えない（冪等）', () => {
  const h = { long: [rec('l1', '2026-01-01', w('alpha'))], quick: [rec('q1', '2026-01-02', w('alpha'))] };
  const once = mergeVocabulary([], h);
  const twice = mergeVocabulary(once, h);
  assert.deepEqual(twice, once);
  assert.equal(twice[0].count, 2);
});

test('意味・例文は最新を優先し、未取得なら良い値を残す', () => {
  let list = mergeVocabulary([], { long: [rec('l1', '2026-01-01', w('x', '古い意味', 'Old.'))] });
  list = mergeVocabulary(list, { quick: [rec('q1', '2026-02-01', w('x', FAIL, ''))] });
  assert.equal(list[0].generalMeaning, '古い意味');
  assert.equal(list[0].exampleSentence, 'Old.');
  list = mergeVocabulary(list, { quick: [rec('q1', '2026-02-01', w('x', '新しい意味', 'New.'))] });
  assert.equal(list[0].generalMeaning, '新しい意味');
  assert.equal(list[0].exampleSentence, 'New.');
  assert.equal(list[0].count, 2);
  // 古いレコードは新しい値を上書きしない
  list = mergeVocabulary(list, { long: [rec('l1', '2026-01-01', w('x', '古い意味', 'Old.'))] });
  assert.equal(list[0].generalMeaning, '新しい意味');
});

test('履歴を削除しても単語は残る', () => {
  const first = mergeVocabulary([], { long: [rec('l1', '2026-01-01', w('keep'))] });
  const after = mergeVocabulary(first, { long: [], quick: [] });
  assert.equal(after.length, 1);
  assert.equal(after[0].word, 'keep');
  assert.equal(after[0].count, 1);
});

test('syncVocabulary は localStorage に保存し、失敗しても投げない', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const state = { longHistory: [rec('l1', '2026-01-01', w('beta', '二番目', 'Beta.'))], quickHistory: [] };
  syncVocabulary(state); syncVocabulary(state);
  assert.equal(loadVocabulary().length, 1);
  assert.equal(loadVocabulary()[0].count, 1);
  assert.equal(vocabularyTsv(loadVocabulary()), 'beta\t二番目\tBeta.');
  store.set(VOCAB_KEY, '{broken');
  assert.deepEqual(loadVocabulary(), []);
  globalThis.localStorage = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.doesNotThrow(() => syncVocabulary(state));
  delete globalThis.localStorage;
});
