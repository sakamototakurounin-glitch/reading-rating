import { RATING } from './config.js';
import { displayRating, expectedAccuracy, updateRating } from './rating.js';
import { longScoreMax } from './long-scoring.js';

export const LONG_RATING_VERSION = 'long-cap-2.0-v1';
const originalFields = ['internalRatingBefore','internalRatingAfter','displayRatingBefore','displayRatingAfter','expectedAccuracy','ratingMultiplier','ratingDelta','ratingRuleVersion'];

function accuracy(record) {
  if (Number.isFinite(record.actualAccuracy) && record.actualAccuracy >= 0 && record.actualAccuracy <= 1) return record.actualAccuracy;
  const max = longScoreMax(record);
  if (Number.isFinite(record.totalScore) && record.totalScore >= 0 && record.totalScore <= max) return record.totalScore / max;
  throw new Error(`履歴 ${record.id || '不明'} の得点情報が不足しています。元データを確認してください。`);
}

// Pure replay: only Rating fields change; passages, answers and original score scales stay intact.
export function recalculateLongHistory(state) {
  const history = state.longHistory || [];
  if (!history.length || history.every(record => record.ratingRuleVersion === LONG_RATING_VERSION)) return state;
  const chronological = [...history].reverse().sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
  for (const record of chronological) {
    if (!Number.isFinite(Date.parse(record.date)) || !Number.isInteger(record.passageDifficulty) || record.passageDifficulty < 0 || record.passageDifficulty > RATING.difficultyMax) {
      throw new Error(`履歴 ${record.id || '不明'} の日付・Level情報が不足しています。元データを確認してください。`);
    }
    accuracy(record);
  }
  const first = chronological[0].ratingMigrationOriginal || chronological[0];
  if (!Number.isFinite(first.internalRatingBefore) || first.internalRatingBefore < 0) throw new Error('最古の履歴に内部開始Ratingがないため、正確な再計算を保留しました。');
  const resets = (state.longRatingResets || []).filter(r => r && Number.isFinite(Date.parse(r.date)) && Number.isFinite(r.rating) && r.rating >= 0)
    .sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
  let resetIndex = 0;
  const applyResets = (limit, current) => { // Long Ratingの手動リセットは、その時点以降の再計算の起点にする
    while (resetIndex < resets.length && Date.parse(resets[resetIndex].date) <= limit) current = resets[resetIndex++].rating;
    return current;
  };
  let rating = first.internalRatingBefore;
  const updated = new Map();
  for (const record of chronological) {
    rating = applyResets(Date.parse(record.date), rating);
    const expected = expectedAccuracy(rating, record.passageDifficulty);
    const result = updateRating(rating, accuracy(record), expected);
    const original = record.ratingMigrationOriginal || Object.fromEntries(originalFields.filter(key => Object.hasOwn(record,key)).map(key => [key,record[key]]));
    updated.set(record, { ...record,
      internalRatingBefore:rating, internalRatingAfter:result.newRating,
      displayRatingBefore:displayRating(rating), displayRatingAfter:displayRating(result.newRating),
      expectedAccuracy:expected, ratingMultiplier:1, ratingDelta:result.newRating-rating,
      ratingRuleVersion:LONG_RATING_VERSION, ratingMigrationOriginal:original,
    });
    rating = result.newRating;
  }
  rating = applyResets(Infinity, rating);
  return { ...state, internalRating:rating, longHistory:history.map(record => updated.get(record)),
    longRatingMigration:{version:LONG_RATING_VERSION, originalInternalRating:state.longRatingMigration?.originalInternalRating ?? state.internalRating, records:history.length},
  };
}
