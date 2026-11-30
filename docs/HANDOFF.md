# HANDOFF — 作業引き継ぎ

Claude Code / Codex のどちらも、作業開始時にこのファイルを読み、終了時に更新する。新しい記録を上に追加し、古い記録は簡潔に保つ（目安 100 行以内）。

## 作業中（同時編集防止）
| 担当AI | ブランチ | 編集予定ファイル | 開始日 |
|---|---|---|---|
| （なし） | | | |

## 未解決の問題
- L0・L1・L6〜L9 の設問和訳は Sonnet で作成（抜き取りで意味の逆転 1 件を修正済み、全件の精査は未実施）。
- L2〜L5 の差し替えで同じ ID の題は内容が変わった。履歴の和訳タブは常にサーバーの最新和訳を読むため、旧版で解いた履歴では英文と和訳が食い違う。オーナー判断で履歴は全消去する方針のため対応しない。
- L4・L5 は Opus の抜き取り再検証（10題）で 6 題に軽微な修正あり。残り 90 題にも同程度の軽微な問題が残る可能性（全件検証は未実施）。
- `api/generate-quick.js` / `api/generate-long.js` は 410 で無効化済み（README の方針どおり）。削除するかは未決定。
- E2E はLong採点（20+10=30、要約11→10、和訳の並び）とQuick Rating・読書時間・旧履歴互換性・リセットを検証する。`scripts/check-bank-browser.mjs` は旧来のAPI再試行などの追加確認用（Edge 前提）。

## 作業記録
### 2026-11-30 Codex — Long変動上限±1.5・過去Rating再計算（`codex/long-rating-cap-15`）
- 仕様変更：`RATING.deltaMax` のみ2.5→1.5。期待率・更新係数7.5・計算式は不変。Quickの固定増減・元の得点・教材・APIは変更しない。
- 起動時にlocalStorageとIndexedDBを統合し、最古の内部開始RatingからLong履歴を時系列再計算。現在Rating・履歴・推移に反映する。旧25点／現30点の得点尺度は保持、削除済み履歴は復元しない。
- 元のRating情報を各履歴 `ratingMigrationOriginal` と状態 `longRatingMigration` に保持。新規・移行済み履歴のバージョンは `long-cap-1.5-v1`。再読み込みで二重適用しない。
- 移行完了まで学習を開始させず、読み込み・精度不足・保存エラーは明示して再試行。DBは単一トランザクション、失敗時はlocalStorageをロールバックする。
- 検証：単体114件・ビルド・ローカルEdgeスマホ/PC E2E48件成功。両ストレージ統合、旧25点、二重適用、容量不足・DB読み書き失敗と再試行、プロフィール・履歴・推移、既存Quick・和訳・未知語を確認。本番APIや実ユーザーの履歴には接続していない。
- 次の作業：PRレビューと明示的なマージ／公開指示待ち。公開後、各端末で同じブラウザーからサイトを開くと履歴を自動移行する。今回はmain直接push・マージ・本番デプロイを行わない。
### 2026-11-10 Claude Code — Rating推移の横軸を日付／回数で切り替え（`claude/trend-axis`）
- 仕様変更：推移グラフに「日付／回数」の切り替えを追加。回数は各モードでの何回目か（0 = 最初のセッション前）を等間隔に並べる。選択は端末に保存（localStorage `reading-rating-trend-axis`、失敗時は日付）。
- 変更：`lib/rating-trend.js`（各点に回数 n、`nMax`）、`src/app.js`（renderTrend）、`styles.css`。テスト追加。npm test 105件・E2E 34件成功（1回だけ原因不明の失敗が出たが、その後6回連続で成功し再現せず）。
### 2026-11-06 Claude Code — Quick に和訳と未知語マークを追加（`claude/quick-ja-vocab`）
- データ：Quick 167本の本文和訳を `data/translations/quick/` に追加、`quick.json` の各設問に `prompt_ja`・`options[].text_ja` を追加（英文・正解・解説は変更なし）。翻訳は Sonnet、意味の誤りの確認と修正（15か所）は Opus。
- 仕様変更：Quick の結果画面も解説の代わりに「和訳を見る」と本文の「和訳」タブを表示。見出しは「回答・和訳・本文を復習」。
- 仕様変更：Quick の読書画面で単語をタップして未知語を記録（Long と同じ仕組みを本文ごとに使用）。結果画面で意味を取得し「今回の未知語」として表示・保存・Vocabstar 用コピー。履歴詳細にも表示。
- テスト：tests/quick-translation.test.js、e2e/quick-vocab.spec.js を追加。npm test 104件・E2E 34件成功、390px で確認。
### 2026-10-21 Claude Code — プロフィールのセッション数を削除し、Rating推移ボタンに置換（`claude/rating-trend`）
- 仕様変更：プロフィール画面の Quick／Long／Total のセッション数タイルを削除。代わりに「レーティングの推移」ボタンを追加。押すと Quick（丸・ライム）と Long（四角・濃緑）の表示 Rating の推移を折れ線グラフ（SVG）で表示。履歴の保存形式は変更なし（`displayRatingBefore/After` と `date` を読み取るだけ）。記録のない旧履歴は無視。
- 追加：`lib/rating-trend.js`（データ作り）、`tests/rating-trend.test.js`、E2E 1件。変更：`src/app.js`（renderProfile・renderTrend）、`styles.css`。npm test 101件・E2E 32件成功、390px で横スクロールなし。
- 履歴一覧（Quick／Long 履歴）の見出し「Session」は変更していない。
### 2026-10-20 Claude Code — Quick／Long の見分けやすいデザインと並び順の統一（`claude/mode-design`）
- 仕様変更：モードの色を統一（Quick＝ライム `--quick`、Long＝濃緑 `--long`）。ホームのカードに「速読／精読」ラベルと1行の内容説明を追加。開始ボタンは従来どおり両方同じデザイン（既存テストのルールを維持）。
- 仕様変更：プロフィールの Rating・セッション数・履歴ボタンをホームと同じ「Quick → Long」の順に統一。履歴ボタン・履歴ページ見出しにモード色の帯を追加。
- 変更：`src/app.js`（renderHome・renderProfile・renderHistory）、`styles.css`。npm test 97件・E2E 30件成功、390px で横スクロールなし。
### 2026-10-21 Codex — Long/Quick Ratingを同じ大きさで左右表示（`codex/equal-rating-layout`）
- プロフィール上部を共通スタイルの2列カードに変更。左Long・右Quick、数字・ラベル・カード寸法を揃え、スマホでも横並びを維持。セッション数は下段3列に整理。
- Rating計算・採点・保存・API・教材は変更なし。`src/app.js` はプロフィール表示部分のみ変更。
- 検証：単体97件・ビルド・ローカルスマホ/PC E2E30件成功。375/390/430/768/1280pxで左右の幅・高さ・文字サイズ一致、3桁表示の収まり、横スクロールなしを確認。スマホ/PC画像も目視確認。
- 公開：ユーザーからマージ指示あり。専用PR経由でマージし、Vercel完了と公開静的ファイルを確認する（main直接pushなし）。
### 2026-10-21 Codex — Quick Rating化・実測WPMを廃止（`codex/quick-rating`）
- 仕様変更：QuickはLongと独立したRating。同じ初期スライダー値から開始し、旧端末のみ導入時のLong Ratingを引き継ぐ。9/8/7/6/5問正解で+2/+1/0/−1/−2、0〜4問は−3、下限0。セット終了時に1回更新する。
- 各本文の読書制限は `ceil(語数*60/(max(10,Quick Rating)*3))` 秒。旧時間の平均調整・45〜300秒上限は廃止。選択問題60秒/120秒、Long採点・読書制限・教材は不変。
- Long/Quickの実測WPMの計算・表示・新規記録を廃止。旧WPMフィールドは削除せず非表示にし、旧QuickにRatingを遡及付与しない。
- 互換性検証で見つかった履歴復元の欠落を修正：IndexedDBに新規履歴がある場合も、localStorageだけにある旧履歴をIDで統合・保存する。
- 検証：単体96件、ローカルChromiumのスマホ/PC E2E28件、ビルド成功。Rating 0/10/40/60/80、時間切れ、独立更新、再読み込み、旧Long/Quick履歴、375/390/430px、初期設定とリセットを確認。APIはモック、本番への接続なし。
- 次の作業：PRレビュー・ユーザーの明示的なマージ指示待ち。mainへの直接push・本番デプロイは実施しない。
### 2026-10-20 Claude Code — 初期Rating選択をスライドバーに変更（`claude/rating-slider`）
- 仕様変更：初回の Rating 選択を 9 個のボタンからスライドバー（0〜80、1刻み、初期値40）＋「このRatingで始める」ボタンに変更。数値と英検の目安（2級／準1級／1級前後）を表示。範囲は `RATING.initialOptions` の最小・最大を流用。
- 変更：`src/app.js`（renderRatingSetup）、`styles.css`、`e2e/smoke.spec.js`（スライドバーのテスト追加）。npm test 89件・E2E 12件成功。
### 2026-10-20 Claude Code — Long 全レベルで解説を設問和訳に統一（`claude/long-ja-all`）
- L0・L1・L6〜L9（110題）の解説を削除し、設問・選択肢の和訳を追加。正解 score を 4 に統一。英文・設問・正解は変更なし。
- 仕様変更：Long は全レベルで結果画面が「和訳を見る」表示に（Quick は従来の解説のまま）。
- npm test 89件・E2E 10件成功、390px で Level 7 の結果画面を確認。
### 2026-10-20 Claude Code — Long Level 4・5 を再生成版に差し替え（`claude/long-l4-l5`）
- `level-4.json`・`level-5.json`（各50題）を作成ガイドに基づく再生成版に差し替え（解説なし・設問和訳つき・正解 score 4）。L4・L5 の本文和訳 100 件も更新。
- 仕様変更：L4・L5 の結果画面も「和訳を見る」表示になった。
- 検証：作成 Opus → 検証 Sonnet → 正解漏れ（慎重表現の偏り）修正 → Opus 抜き取り再検証 10 題。npm test 89件・E2E 10件成功、390px で Level 5 の結果画面を確認。
### 2026-10-20 Codex — Long配点メタデータを4点へ統一（`codex/unify-long-points`）
- Claudeの更新済みmain（49a7ed8）を確認。Long300題、本文和訳300件、新L2/L3の設問和訳450問を確認。
- 仕様：実際の採点は従来から4点。今回、旧1050問の正解 `score:3` を4へ統一し、全1500問で一致させた。本文・設問・選択肢・和訳・正解IDは不変。端末履歴も変更しない。
- 取り込み：旧3点を4点へ正規化し、300題JSON/ZIPにも対応。不正な配点・正解IDは拒否。
- 検証：単体テスト89件、全文和訳300件、ビルド、Chromiumのスマホ/PC E2E10件成功。E2Eはローカルのみ、採点APIはモック。設問・選択肢の和訳がシャッフル後も一致することを確認。
### 2026-10-20 Claude Code — Long Level 2・3 を新90題に差し替え（`claude/long-l2-l3`）
- `data/banks/long/level-2.json`（40題）・`level-3.json`（50題）を差し替え。解説（rationale）を削除し、設問・選択肢の和訳を追加。
- `data/translations/long/L2-*.json`・`L3-*.json` を自然な意訳に更新（90件）。manifest を300題に更新。
- 仕様変更：結果画面の各設問で、和訳がある問題は「解説を見る」の代わりに「和訳を見る」（設問文と選択肢A〜Dの和訳）を表示。
- テスト：題数の期待値を300題に更新し、正解 score は 3 または 4 を許容。npm test 86件・E2E 6件成功、390px で Level 3 の結果画面を確認済み。
### 2026-10-19 Claude Code — 開発環境整備（`claude/dev-setup`）
- 追加：AGENTS.md（共通ルール）、CLAUDE.md（AGENTS.md を取り込む）、docs/、Playwright（`npm run test:e2e`、e2e/smoke.spec.js）
- アプリ本体のコード・データの変更はなし。
- 仕様変更：なし
