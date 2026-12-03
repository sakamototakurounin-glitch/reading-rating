import { isJapaneseMeaning, normalizeUnknownWords } from './history-format.js';

export const VOCAB_KEY = 'reading-rating-vocab-v1';
const dateOf = (record) => String(record?.date || '');
const keyOf = (word) => String(word || '').trim().toLowerCase();
const UNFETCHED = '意味を取得できませんでした';
const isGoodMeaning = (entry) => !entry.pending && entry.generalMeaning !== UNFETCHED && isJapaneseMeaning(entry.generalMeaning);
const sessionIdOf = (mode, record) => record?.id ? String(record.id) : `${mode}-${dateOf(record)}`;

// Pure and idempotent: merging the same histories again never changes counts.
// Entries are only added/updated, so words survive deletion of their history records.
export function mergeVocabulary(list = [], histories = {}) {
  const map = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const key = keyOf(item?.word);
    if (!key) continue;
    map.set(key, {
      word: String(item.word).trim(),
      generalMeaning: String(item.generalMeaning || ''),
      exampleSentence: String(item.exampleSentence || ''),
      count: Number(item.count) || 0,
      firstSeen: String(item.firstSeen || ''),
      lastSeen: String(item.lastSeen || ''),
      modes: ['long', 'quick'].filter((m) => (item.modes || []).includes(m)),
      sessionIds: [...new Set((item.sessionIds || []).map(String))]
    });
  }
  const records = [];
  for (const mode of ['long', 'quick']) {
    for (const record of Array.isArray(histories?.[mode]) ? histories[mode] : []) records.push({ mode, record });
  }
  records.sort((a, b) => dateOf(a.record).localeCompare(dateOf(b.record)));
  for (const { mode, record } of records) {
    const date = dateOf(record);
    const sid = sessionIdOf(mode, record);
    for (const word of normalizeUnknownWords(record.unknownWords || [])) {
      const key = keyOf(word.word);
      let entry = map.get(key);
      if (!entry) {
        entry = { word: word.word, generalMeaning: word.generalMeaning, exampleSentence: word.exampleSentence, count: 0, firstSeen: date, lastSeen: date, modes: [], sessionIds: [] };
        map.set(key, entry);
      }
      if (!entry.sessionIds.includes(sid)) { entry.sessionIds.push(sid); entry.count = entry.sessionIds.length; }
      if (!entry.modes.includes(mode)) entry.modes = ['long', 'quick'].filter((m) => m === mode || entry.modes.includes(m));
      if (date && (!entry.firstSeen || date < entry.firstSeen)) entry.firstSeen = date;
      if (date >= entry.lastSeen) {
        entry.lastSeen = date;
        entry.word = word.word;
        // Newest session wins, but an unfetched meaning never replaces a good one.
        if (isGoodMeaning(word) || !isGoodMeaning(entry)) entry.generalMeaning = word.generalMeaning;
        if (word.exampleSentence) entry.exampleSentence = word.exampleSentence;
      }
    }
  }
  return [...map.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen) || a.word.localeCompare(b.word));
}

export function loadVocabulary() {
  try {
    const list = JSON.parse(localStorage.getItem(VOCAB_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
export function saveVocabulary(list) {
  try { localStorage.setItem(VOCAB_KEY, JSON.stringify(list)); return true; } catch { return false; }
}
export function clearVocabulary() { try { localStorage.removeItem(VOCAB_KEY); } catch { /* ignore */ } }

// Never throws, so a vocabulary failure cannot break state saving.
export function syncVocabulary(state) {
  try {
    const list = mergeVocabulary(loadVocabulary(), { long: state?.longHistory, quick: state?.quickHistory });
    saveVocabulary(list);
    return list;
  } catch { return loadVocabulary(); }
}

export const vocabularyTsv = (list) => list.map((v) => `${v.word}\t${v.generalMeaning}\t${v.exampleSentence || ''}`).join('\n');
