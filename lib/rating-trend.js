// Rating推移のデータ作り。履歴の保存形式は変えず、読み取るだけ。
const valid = (r) => r && Number.isFinite(r.displayRatingBefore) && Number.isFinite(r.displayRatingAfter) && Number.isFinite(Date.parse(r.date));

// 各モードの点列（古い順）。先頭に「最初のセッション前のRating」を置く。
export function modeSeries(history = [], resets = []) {
  const resetTimes = (resets || []).map((r) => Date.parse(r?.date)).filter(Number.isFinite);
  const records = history.filter(valid).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  if (!records.length) return [];
  const first = records[0];
  // n はそのモードでの回数（0 = 最初のセッション前）
  return [{ t: Date.parse(first.date), n: 0, rating: first.displayRatingBefore, start: true },
    ...records.map((r, i) => {
      const point = { t: Date.parse(r.date), n: i + 1, rating: r.displayRatingAfter };
      // Long Ratingのリセットをまたぐ区間は線をつながない
      const prev = i > 0 ? Date.parse(records[i - 1].date) : -Infinity;
      if (resetTimes.some((t) => t > prev && t <= point.t)) point.brk = true;
      return point;
    })];
}

export function buildTrend(quickHistory, longHistory, longResets = []) {
  const series = { quick: modeSeries(quickHistory), long: modeSeries(longHistory, longResets) };
  const all = [...series.quick, ...series.long];
  if (!all.length) return { empty: true, series };
  const ratings = all.map((p) => p.rating), times = all.map((p) => p.t);
  let lo = Math.max(0, Math.floor((Math.min(...ratings) - 5) / 10) * 10);
  let hi = Math.min(100, Math.ceil((Math.max(...ratings) + 5) / 10) * 10);
  if (hi - lo < 20) { hi = Math.min(100, lo + 20); lo = Math.max(0, hi - 20); }
  return { empty: false, series, tMin: Math.min(...times), tMax: Math.max(...times), nMax: Math.max(...all.map((p) => p.n)), yMin: lo, yMax: hi };
}
