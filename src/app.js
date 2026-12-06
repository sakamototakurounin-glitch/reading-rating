import { defaultState, loadState, resetState, saveState } from '../lib/storage.js';
import { displayRating, expectedAccuracy, passageRating, updateRatingWithCalibration } from '../lib/rating.js';
import { RATING } from '../lib/config.js';
import { quickReadingLimitSeconds, updateQuickRating } from '../lib/quick.js';
import { QUESTION_LIMITS, longReadingLimitSeconds } from '../lib/assessment.js';
import { loadLongTranslation, isBankTranslationId } from '../lib/translation.js';
import { loadVocabulary, syncVocabulary, vocabularyTsv } from '../lib/vocabulary-list.js';
import { buildTrend } from '../lib/rating-trend.js';
import { LONG_SCORING, scoreLong, longScoreMax, longChoiceMax } from '../lib/long-scoring.js';
import { addPassagesToHistory } from '../lib/passage-history.js';
import { createLongGenerationContext, createQuickGenerationContext } from '../lib/generation.js';
import { loadBank, chooseLongLevel, takeBankItems, adaptQuick, adaptLong, isCorrectAnswer } from '../lib/question-bank.js';
import { normalizeSummaryGrade } from '../lib/summary-scoring.js';
import { answerInputHtml, mountAnswerInput } from './answer-input.js';
import { isJapaneseMeaning, normalizeUnknownWord, normalizeUnknownWords, historyRecordId } from '../lib/history-format.js';
import { putSession, deleteSession, clearSessions, hydrateHistory, persistLongRatingMigration } from '../lib/history-db.js';
import { LONG_RATING_VERSION, recalculateLongHistory } from '../lib/rating-history.js';
import { needsConciseMeaning, repairConciseMeanings } from '../lib/vocabulary-meaning.js';
import { passageWordTokens, vocabularyFromJoins } from '../lib/expression-selection.js';

const app = document.querySelector('#app');
let store = loadState();
let session = null;
let appReady = false;
let activeQuestionTimerCancel = () => {};
const fmtTime = (seconds) => { const value=Math.max(0,Math.ceil(seconds)); return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`; };
const escapeHtml = (value='') => value.replace(/[&<>'"]/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
const nowSeconds = () => performance.now() / 1000;

async function initializeApp() {
  appReady=false; document.querySelector('.profile-button').disabled=true;
  renderLoading('履歴を確認中','保存済みのRatingを確認しています。');
  try {
    const hydrated=await hydrateHistory(loadState(),{strict:true});
    const migrated=recalculateLongHistory(hydrated);
    await persistLongRatingMigration(hydrated,migrated);
    store=migrated; syncVocabulary(store); appReady=true; document.querySelector('.profile-button').disabled=false; renderHome();
  } catch(error) {
    app.innerHTML=`<section class="generation-error" role="alert"><h1>履歴の更新を完了できませんでした</h1><p>${escapeHtml(error.message)}</p><p>点数・本文・回答は保持されています。</p><button class="primary-button dark" data-retry-history>再試行する</button></section>`;
    app.querySelector('[data-retry-history]').onclick=initializeApp;
  }
}

function renderHome() {
  if(session?.timer)clearInterval(session.timer);
  session=null;
  activeQuestionTimerCancel(); activeQuestionTimerCancel=()=>{};
  document.body.classList.remove('question-active');
  document.title = 'Reading Rating ver 2.9';
  if (store.internalRating === null || store.internalRating === undefined) { renderRatingSetup(); return; }
  app.innerHTML = `<section class="compact-home"><div class="home-heading"><p class="eyebrow">VER 2.9</p><h1>Choose a mode</h1></div><div class="compact-mode-grid" aria-label="トレーニングモード"><article class="compact-mode quick-mode"><div><p class="mode-tag">速読</p><h2>Quick</h2><p class="mode-spec">短い英文 3本・9問 ／ テンポと正確さ</p></div><button class="primary-button dark" data-start="quick">始める <span>→</span></button></article><article class="compact-mode long-mode"><div><p class="mode-tag">精読</p><h2>Long</h2><p class="mode-spec">長文 1本・5問＋日本語要約 ／ 深い理解</p></div><button class="primary-button dark" data-start="long">始める <span>→</span></button></article></div></section>`;
  app.querySelector('[data-start="quick"]').onclick = startQuick;
  app.querySelector('[data-start="long"]').onclick = startLong;
  if(store.pendingLong){app.insertAdjacentHTML('beforeend','<section class="review-card"><p>採点保留の要約があります。Ratingは未更新です。</p><button class="primary-button" data-resume-grade>採点を再開する</button></section>');app.querySelector('[data-resume-grade]').onclick=resumePendingLong;}
}

function renderRatingSetup(reset=false) {
  const options=RATING.initialOptions,min=options[0],max=options[options.length-1],start=options[Math.floor(options.length/2)];
  const guide=(v)=>v<RATING.anchors.pre1-12.5?'英検2級前後':v<RATING.anchors.pre1+12.5?'英検準1級前後':v<RATING.anchors.eiken1+12.5?'英検1級前後':'英検1級以上';
  app.innerHTML=`<section class="rating-setup"><div><p class="eyebrow">${reset?'LONG RATING':'FIRST SETUP'}</p><h1>${reset?'Long Ratingを選び直す':'最初のRatingを選択'}</h1><p>${reset?'履歴とQuick Ratingは変わりません。':'現在の読解力に近い数値を選んでください。'}</p></div><div class="rating-slider"><output data-rating-value>${start}</output><p data-rating-guide>${guide(start)}</p><input type="range" min="${min}" max="${max}" step="1" value="${start}" data-initial-rating aria-label="最初のRating"><div class="rating-scale"><span>${min}</span><span>${max}</span></div><button type="button" class="primary-button dark" data-confirm-rating>${reset?'このRatingで再開':'このRatingで始める'} <span>→</span></button>${reset?'<button type="button" class="text-button" data-cancel-rating>キャンセル</button>':''}</div></section>`;
  const input=app.querySelector('[data-initial-rating]');
  input.oninput=()=>{app.querySelector('[data-rating-value]').textContent=input.value;app.querySelector('[data-rating-guide]').textContent=guide(Number(input.value));};
  if(reset)app.querySelector('[data-cancel-rating]').onclick=renderProfile;
  app.querySelector('[data-confirm-rating]').onclick=()=>{const value=Number(input.value);store.internalRating=value;if(reset)store.longRatingResets=[...(store.longRatingResets||[]),{date:new Date().toISOString(),rating:value}];else store.quickRating=value;saveState(store);renderHome();};
}

async function requestContent(endpoint, payload, fallback, validate=(value)=>value) {
  try { const response = await fetch(endpoint, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) }); if (!response.ok) throw new Error(); return validate(await response.json()); }
  catch { return validate(fallback); }
}

async function startQuick() {
  activeQuestionTimerCancel(); activeQuestionTimerCancel=()=>{}; document.body.classList.remove('question-active');
  const context=createQuickGenerationContext(); session={mode:'quick',...context,phase:'generating',passages:null};
  renderLoading('Quick setを準備中', '問題バンクから3つの本文を読み込んでいます。');
  try {
  const bank=await loadBank('quick');
  if(session?.sessionId!==context.sessionId)return;
  const selection=takeBankItems(bank,store.bankProgress?.quick,3);
  const passages=selection.items.map(p=>adaptQuick(p));
  store.bankProgress={...store.bankProgress,quick:selection.progress};
  store.passageHistory=addPassagesToHistory(store.passageHistory,passages,'quick'); saveState(store);
  const ratingBefore=store.quickRating;
  const readingLimits=passages.map(p=>quickReadingLimitSeconds(p.wordCount||p.passage.trim().split(/\s+/).length,ratingBefore));
  const quickVocab=passages.map(p=>({content:{passage:p.passage},selectedTokenIndices:new Set(),joinedGaps:new Set(),unknownWords:new Map(),expressionsResolved:false}));
  session = { mode:'quick', ...context, passages, passageIndex:0, answers:[], readingTimes:[], readingLimits, ratingBefore, quickVocab, phase:'ready' };
  renderReadingReady();
  } catch {
    if(session?.sessionId!==context.sessionId)return;
    session=null;
    app.innerHTML=`<section class="generation-error" role="alert"><p class="eyebrow">BANK LOAD ERROR</p><h1>問題の読み込みに失敗しました。</h1><p>通信状況を確認して、再試行してください。</p><div><button class="primary-button dark" data-retry-quick>再試行する ↻</button><button class="text-button" data-home>ホームへ戻る</button></div></section>`;
    app.querySelector('[data-retry-quick]').onclick=startQuick; app.querySelector('[data-home]').onclick=renderHome;
  }
}

function renderReadingReady() {
  session.phase='ready';
  const currentSession=session;
  const label=session.mode==='quick'?`QUICK ${session.passageIndex+1} / 3`:'LONG';
  app.innerHTML=`<section class="reading-ready"><p class="eyebrow">${label}</p><h1>準備ができました</h1><p>開始すると本文が表示され、時間の計測が始まります。</p><button class="primary-button dark" data-begin-reading>開始する <span>→</span></button><button class="text-button" data-home>← ホーム</button></section>`;
  app.querySelector('[data-begin-reading]').onclick=()=>{if(session!==currentSession||session.phase!=='ready')return;session.phase='reading';session.startedAt=nowSeconds();session.mode==='quick'?renderQuickReading():renderLongReading();};
  app.querySelector('[data-home]').onclick=()=>{session=null;renderHome();};
}

function renderQuickReading() {
  const item = session.passages[session.passageIndex]; session.limit=session.readingLimits[session.passageIndex]; session.startedAt = nowSeconds();
  app.innerHTML = `<section class="session-head"><button class="text-button" data-home>← 終了</button><div class="progress-label">QUICK ${session.passageIndex + 1} / 3</div><div class="timer-pill"><span>TIME</span><b id="timer">${fmtTime(session.limit)}</b></div></section><article class="quick-reading"><p class="eyebrow">${escapeHtml(item.topic)}<span class="tap-guide quick-tap-guide"><span></span> 未知語をタップ</span></p><div class="passage-scroll"><div class="passage-text quick-copy">${quickPassageHtml(item.passage)}</div></div><div class="sticky-action"><button class="primary-button dark" data-finish>問題へ <span>→</span></button></div></article>`;
  const timer = app.querySelector('#timer');
  const tick = setInterval(() => { const left = Math.max(0, session.limit - (nowSeconds() - session.startedAt)); timer.textContent = fmtTime(left); if (left <= 0) finishQuickReading(); }, 250);
  const vocab=session.quickVocab[session.passageIndex];
  mountVocabularyTaps(vocab);
  session.timer = tick; app.querySelector('[data-finish]').onclick = finishQuickReading; app.querySelector('[data-home]').onclick = () => { clearInterval(tick); renderHome(); };
}

function finishQuickReading() {
  clearInterval(session.timer); if (session.phase !== 'reading') return; session.phase = 'questions';
  session.readingTimes.push(Math.min(session.limit, Math.max(1, nowSeconds() - session.startedAt))); session.questionIndex=0; renderQuickQuestions();
}

function renderQuickQuestions() {
  const item=session.passages[session.passageIndex]; const question=item.questions[session.questionIndex];
  const finalQuestion=session.passageIndex===2&&session.questionIndex===2;
  renderTimedQuestion({mode:'quick',question,index:session.questionIndex,total:3,duration:QUESTION_LIMITS.quick,label:`QUICK ${session.passageIndex+1}/3`,confirmLabel:finalQuestion?'採点する':'次へ',onRecorded:(answer)=>session.answers.push(answer),onNext:()=>{session.questionIndex+=1;if(session.questionIndex<3)renderQuickQuestions();else{session.passageIndex+=1;session.passageIndex<3?renderReadingReady():renderQuickResult();}}});
}

function renderTimedQuestion({mode,question,index,total,duration,label,confirmLabel='次へ',onRecorded,onNext}) {
  activeQuestionTimerCancel();
  document.body.classList.add('question-active');
  const inputName=`${mode}-answer`; let selectedIndex=null; let settled=false; let remainingTime=duration*1000; let timerId=null; let startTimestamp=null; let deadlineTimestamp=null;
  app.innerHTML=`<div class="question-toolbar fixed-question-timer"><span>${label} · Question ${index+1} / ${total}</span><div class="question-timer" aria-live="polite"><span>残り</span><strong id="question-timer">${fmtTime(duration)}</strong></div></div><section class="focus-question"><form><div class="question-scroll"><fieldset class="question-card single-question"><legend>${escapeHtml(question.prompt)}</legend><div class="choice-list">${choiceHtml(question,inputName)}</div></fieldset></div><div class="question-action"><button class="primary-button dark" type="button" data-confirm disabled>${confirmLabel} <span>→</span></button></div></form></section>`;
  const form=app.querySelector('form'); const timerElement=app.querySelector('#question-timer'); const warningAt=mode==='quick'?10:15;
  const cancelTimer=()=>{if(timerId!==null){clearInterval(timerId);timerId=null;}}; activeQuestionTimerCancel=cancelTimer;
  const tick=()=>{if(settled||deadlineTimestamp===null)return;remainingTime=Math.max(0,deadlineTimestamp-Date.now());timerElement.textContent=fmtTime(remainingTime/1000);timerElement.closest('.question-toolbar').classList.toggle('warning',remainingTime<=warningAt*1000);if(remainingTime<=0)settle(selectedIndex,true);};
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(settled)return;startTimestamp=Date.now();deadlineTimestamp=startTimestamp+duration*1000;remainingTime=duration*1000;timerElement.textContent=fmtTime(duration);timerId=setInterval(tick,200);tick();}));
  function settle(selected,timedOut=false) {
    if(settled)return; settled=true; cancelTimer(); activeQuestionTimerCancel=()=>{}; if(timedOut)timerElement.textContent='0:00';
    document.body.classList.remove('question-active'); onRecorded({selected,answer:question.answer,selectedId:selected===null?null:question.choiceIds?.[selected],answerId:question.correctChoiceId,timedOut}); onNext();
  }
  const confirm=app.querySelector('[data-confirm]');
  form.querySelectorAll(`input[name="${inputName}"]`).forEach((input)=>input.addEventListener('change',()=>{selectedIndex=Number(input.value);confirm.disabled=false;}));
  confirm.onclick=()=>settle(selectedIndex,false);
}

function translationHtml(translation='') { return String(translation).split(/\n\s*\n/).map((paragraph)=>`<p>${escapeHtml(paragraph)}</p>`).join(''); }

function renderQuickResult() {
  if(session.committed)return; session.committed=true;
  const correct = session.answers.filter(isCorrectAnswer).length;
  const ratingUpdate=updateQuickRating(session.ratingBefore,correct);
  const record = { id:session.sessionId, date:new Date().toISOString(), passages:session.passages, answers:session.answers, questions:session.passages.flatMap((p)=>p.questions), correctAnswers:correct, totalQuestions:9, accuracy:correct/9, readingTimes:session.readingTimes, readingLimits:session.readingLimits, ratingVersion:'quick-rating-v1', internalRatingBefore:session.ratingBefore, internalRatingAfter:ratingUpdate.newRating, displayRatingBefore:displayRating(session.ratingBefore), displayRatingAfter:displayRating(ratingUpdate.newRating), ratingDelta:ratingUpdate.delta, unknownWords:[] };
  store.quickHistory.unshift(record); store.quickRating=ratingUpdate.newRating; saveState(store);
  void putSession('quick', record);
  renderResult('QUICK COMPLETE', `${correct}<small>/9</small>`, '正確さを保ちながら、テンポを育てる。', [['Quick Rating',`${record.displayRatingBefore} → ${record.displayRatingAfter}`],['Rating変化',`${ratingUpdate.delta>0?'+':''}${ratingUpdate.delta}`],['Accuracy',`${Math.round(correct/9*100)}%`]],reviewHtml(session.passages,session.answers));
  mountQuickVocabulary(record,session.quickVocab||[]);
}

function vocabCardHtml(entries,loading=false) {
  const rows=loading?'<li class="empty-row">単語の意味を取得中…</li>':entries.length?entries.map(({word,generalMeaning,exampleSentence})=>`<li><b>${escapeHtml(word)}</b><span><em>基本義：</em>${escapeHtml(generalMeaning)}<strong class="vocab-example">${escapeHtml(exampleSentence||'例文を取得できませんでした。')}</strong></span></li>`).join(''):'<li class="empty-row">今回は記録した単語はありません。</li>';
  const disabled=loading||!entries.length?'disabled':'';
  return `<section class="vocab-card"><div><p class="eyebrow">UNKNOWN WORDS</p><h2>今回の未知語</h2></div><ul>${rows}</ul><div class="vocab-actions"><button class="primary-button" data-copy-3 ${disabled}>3列でコピー <span>⧉</span></button><button class="primary-button" data-copy-2 ${disabled}>従来2列でコピー <span>⧉</span></button></div></section>`;
}
function mountVocabCopy(record) {
  const copyRows=(selector,formatter)=>{const button=app.querySelector(selector);if(button&&!button.disabled)button.onclick=async()=>{await navigator.clipboard.writeText(record.unknownWords.map(formatter).join('\n'));button.textContent='コピーしました ✓';};};
  copyRows('[data-copy-3]',(v)=>`${v.word}\t${v.generalMeaning}\t${v.exampleSentence||''}`); copyRows('[data-copy-2]',(v)=>`${v.word}\t${v.generalMeaning}`);
}
// Quick は3本の本文それぞれで未知語を選ぶ。本文ごとに表現の判定と意味の取得を行い、重複を除いてまとめる。
async function mountQuickVocabulary(record,targets) {
  const selected=targets.filter(t=>t.selectedTokenIndices.size);
  const place=(html)=>{const old=app.querySelector('.vocab-card');if(old)old.outerHTML=html;else app.querySelector('.result-actions')?.insertAdjacentHTML('beforebegin',html);};
  if(!selected.length){place(vocabCardHtml([]));return;}
  place(vocabCardHtml([],true));
  const merged=new Map();
  for(const target of selected){
    let entries;
    try{entries=await resolveUnknownWords(target);}
    catch{target.expressionsResolved=true;try{entries=await resolveUnknownWords(target);}catch{entries=[...target.unknownWords.keys()].map(word=>normalizeUnknownWord({word,generalMeaning:'意味を取得できませんでした'}));}}
    for(const entry of entries)if(!merged.has(entry.word))merged.set(entry.word,entry);
  }
  record.unknownWords=normalizeUnknownWords([...merged.values()]);
  try{saveState(store);}catch{}
  void putSession('quick',record);
  if(!app.querySelector('.vocab-card'))return;
  place(vocabCardHtml(record.unknownWords));mountVocabCopy(record);
  mountConciseVocabulary(record,'quick',record.unknownWords);
}

async function startLong() {
  if(store.pendingLong&&!window.confirm('採点保留の要約を破棄して、新しくLongを始めますか？')){resumePendingLong();return;}
  if(store.pendingLong){delete store.pendingLong;saveState(store);}
  activeQuestionTimerCancel(); activeQuestionTimerCancel=()=>{}; document.body.classList.remove('question-active'); session=null;
  const difficulty=chooseLongLevel(store.internalRating); const context=createLongGenerationContext();
  session={mode:'long',...context,difficulty,content:null,phase:'loading'}; renderLoading('Long passageを準備中','問題バンクから文章を読み込んでいます。');
  try {
    const bank=await loadBank('long',difficulty);
    if(session?.sessionId!==context.sessionId)return;
    const selection=takeBankItems(bank,store.bankProgress?.long?.[difficulty],1);
    const content=adaptLong(selection.items[0]);
    content.translation=await loadLongTranslation(content.bankId);
    if(session?.sessionId!==context.sessionId)return;
    store.bankProgress={...store.bankProgress,long:{...store.bankProgress?.long,[difficulty]:selection.progress}};
    store.passageHistory=addPassagesToHistory(store.passageHistory,[content],difficulty); saveState(store);
    session={...session,content,unknownWords:new Map(),selectedTokenIndices:new Set(),joinedGaps:new Set(),phase:'ready',readingLimit:longReadingLimitSeconds(content.passage)}; renderReadingReady();
  } catch {
    if(session?.sessionId===context.sessionId)renderLongGenerationError();
  }
}

function renderLongGenerationError() {
  session=null;
  app.innerHTML=`<section class="generation-error" role="alert"><p class="eyebrow">BANK LOAD ERROR</p><h1>問題の読み込みに失敗しました。</h1><p>通信状況を確認して、もう一度お試しください。</p><div><button class="primary-button dark" data-retry-long>再試行する <span>↻</span></button><button class="text-button" data-home>ホームへ戻る</button></div></section>`;
  app.querySelector('[data-retry-long]').onclick=startLong; app.querySelector('[data-home]').onclick=renderHome;
}

function renderLongReading() {
  const { content } = session;
  let tokenIndex=0;
  const paragraphs = content.passage.split(/\n\s*\n/).map((p,i) => `<p data-paragraph="${i}">${tokenizeParagraph(p,()=>tokenIndex++)}</p>`).join('');
  app.innerHTML = `<section class="long-reader-shell"><header class="long-reader-bar"><div><button class="text-button" data-home>← 終了</button><span class="passage-level">Level ${session.difficulty}</span></div><div class="timer-pill"><span>残り時間</span><b id="timer">${fmtTime(session.readingLimit)}</b></div></header><article class="long-passage-scroll"><header class="article-header compact-article-header"><p class="eyebrow">${escapeHtml(content.topic)}</p><h1>${escapeHtml(content.title)}</h1><p class="tap-guide"><span></span> 未知語をタップ</p><p class="reading-warning" hidden>残り1分です。まもなく問題へ移ります。</p></header><div class="long-copy">${paragraphs}</div></article><footer class="long-reader-action"><button class="primary-button dark" data-finish>読了・問題へ <span>→</span></button></footer></section>`;
  const updateTimer=()=>{const left=Math.max(0,session.readingLimit-(nowSeconds()-session.startedAt));app.querySelector('#timer').textContent=fmtTime(left);app.querySelector('.reading-warning').hidden=left>60;if(left<=0)finishLongReading(true);}; updateTimer(); session.timer=setInterval(updateTimer,250);
  mountVocabularyTaps(session); app.querySelector('[data-finish]').onclick=finishLongReading; app.querySelector('[data-home]').onclick=()=>{clearInterval(session.timer);renderHome();};
}

function quickPassageHtml(passage) { let tokenIndex=0; return passage.split(/\n\s*\n/).map((p)=>`<p>${tokenizeParagraph(p,()=>tokenIndex++)}</p>`).join('\n'); }
function tokenizeParagraph(text,nextIndex) {
  let cursor=0,previous=null;const pieces=[];
  for(const token of passageWordTokens(text)){
    const index=nextIndex(),between=text.slice(cursor,token.start);
    // 空白だけで隣り合う語の隙間は、熟語としてくっつけるためのタップ対象にする。
    pieces.push(previous!==null&&/^\s+$/.test(between)?`<span class="word-gap" data-gap="${previous}">${escapeHtml(between)}</span>`:escapeHtml(between),`<button type="button" class="word-token" data-word="${escapeHtml(token.word)}" data-token-index="${index}" aria-pressed="false">${escapeHtml(token.text)}</button>`);cursor=token.end;previous=index;
  }
  pieces.push(escapeHtml(text.slice(cursor)));return pieces.join('');
}
function mountVocabularyTaps(target) {
  target.joinedGaps||=new Set();
  app.querySelectorAll('.word-token').forEach((button)=>button.onclick=()=>toggleUnknown(button,target));
  app.querySelectorAll('.word-gap').forEach((gap)=>gap.onclick=()=>toggleGap(gap,target));
  renderVocabularyView(target);
}
// 熟語に含まれない選択語は同じ語の全出現を着色。熟語内の出現は選択した出現だけ着色。
function renderVocabularyView(target) {
  const selected=target.selectedTokenIndices,joins=target.joinedGaps,inPhrase=(i)=>joins.has(i)||joins.has(i-1);
  const buttons=[...app.querySelectorAll('.word-token')].map((el)=>({el,index:Number(el.dataset.tokenIndex),word:el.dataset.word}));
  const singles=new Set(buttons.filter(({index})=>selected.has(index)&&!inPhrase(index)).map(({word})=>word));
  const marked=new Set();
  for(const {el,index,word} of buttons){
    const on=inPhrase(index)?selected.has(index):singles.has(word);
    if(on)marked.add(index);
    el.classList.toggle('unknown',on);el.classList.toggle('join-l',joins.has(index-1));el.classList.toggle('join-r',joins.has(index));el.setAttribute('aria-pressed',String(on));
  }
  app.querySelectorAll('.word-gap').forEach((gap)=>{
    const left=Number(gap.dataset.gap),joined=joins.has(left);
    gap.classList.toggle('joined',joined);gap.classList.toggle('gap-active',!joined&&(marked.has(left)||marked.has(left+1)));
  });
}
function syncUnknownWords(target) {
  const previous=target.unknownWords;
  target.unknownWords=new Map(vocabularyFromJoins(target.content.passage,[...target.selectedTokenIndices],[...target.joinedGaps]).map(word=>{
    const known=previous.get(word)||target.content.vocabulary?.[word];
    const rawMeaning=typeof known==='string'?known:known?.generalMeaning||known?.basicMeaning||known?.contextMeaning;
    return [word,normalizeUnknownWord({...(typeof known==='string'?{generalMeaning:known}:known),word,pending:!known||!isJapaneseMeaning(rawMeaning)})];
  }));
  renderVocabularyView(target);
}
function toggleUnknown(button,target=session) {
  const index=Number(button.dataset.tokenIndex),selected=target.selectedTokenIndices,joins=target.joinedGaps||=new Set(),inPhrase=(i)=>joins.has(i)||joins.has(i-1);
  if(inPhrase(index)){selected.delete(index);joins.delete(index);joins.delete(index-1);}
  else if(button.classList.contains('unknown')){
    app.querySelectorAll(`.word-token[data-word="${CSS.escape(button.dataset.word)}"]`).forEach((el)=>{const i=Number(el.dataset.tokenIndex);if(!inPhrase(i))selected.delete(i);});
  }else selected.add(index);
  syncUnknownWords(target);
}
function toggleGap(gap,target=session) {
  const left=Number(gap.dataset.gap),joins=target.joinedGaps||=new Set();
  if(joins.has(left))joins.delete(left);
  else if(gap.classList.contains('gap-active')){joins.add(left);target.selectedTokenIndices.add(left);target.selectedTokenIndices.add(left+1);}
  else return;
  syncUnknownWords(target);
}
function finishLongReading(timedOut=false) { if(session.phase!=='reading')return; clearInterval(session.timer); session.readingTime=Math.min(session.readingLimit,Math.max(1,nowSeconds()-session.startedAt)); session.readingTimedOut=timedOut; session.phase='questions'; session.questionIndex=0; session.longAnswers=[]; renderLongQuestions(); }

function renderLongQuestions() {
  if(session.questionIndex>=session.content.questions.length){renderLongSummary();return;}
  const question=session.content.questions[session.questionIndex];
  renderTimedQuestion({mode:'long',question,index:session.questionIndex,total:5,duration:QUESTION_LIMITS.long,label:'LONG · 選択問題',confirmLabel:session.questionIndex===4?'要約へ':'次へ',onRecorded:(answer)=>session.longAnswers.push(answer),onNext:()=>{session.questionIndex+=1;renderLongQuestions();}});
}

function renderLongSummary() {
  session.phase='summary';
  app.innerHTML=`<section class="summary-page"><div class="step-line"><span>LONG · 日本語要約</span><span>10 points</span></div><div class="summary-prompt"><h1>日本語要約</h1><p>中心的な主張と重要な論点をまとめてください。</p></div><form>${answerInputHtml()}<p class="form-notice" hidden>40文字以上入力してください。</p><div class="sticky-action"><button class="primary-button dark" type="submit">採点する <span>→</span></button></div></form></section>`;
  session.summaryInput=mountAnswerInput(app);
  app.querySelector('form').onsubmit=submitLong;
}

async function submitLong(event) {
  event.preventDefault(); const current=session;
  if(!current||current.submitting||current.committed)return;
  const summary=current.phase==='summary'?current.summaryInput.getValue():current.summaryDraft;
  if(!summary||summary.length<40){app.querySelector('.form-notice').hidden=false;return;}
  current.summaryDraft=summary; current.submitting=true; current.phase='grading';
  try {
  store.pendingLong={sessionId:current.sessionId,generationId:current.generationId,mode:'long',content:current.content,difficulty:current.difficulty,longAnswers:current.longAnswers,readingTime:current.readingTime,readingLimit:current.readingLimit,summaryDraft:summary,unknownWords:[...current.unknownWords],...(current.selectedTokenIndices?{selectedTokenIndices:[...current.selectedTokenIndices],joinedGaps:[...(current.joinedGaps||[])],expressionsResolved:Boolean(current.expressionsResolved)}:{}),phase:'grading-pending'};
  saveState(store);
  const mcCorrect=current.longAnswers.filter(isCorrectAnswer).length;
  renderLoading('採点中','理解の正確さと要約の質を確認しています。');
  const unknownWords=await resolveUnknownWords(current);
  if(session!==current)return;
  Object.assign(store.pendingLong,{unknownWords:[...current.unknownWords],expressionsResolved:Boolean(current.expressionsResolved)});saveState(store);
  const response=await fetch('/api/grade-summary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({passage:current.content.passage,summary,sessionId:current.sessionId})});
  if(!response.ok)throw new Error('Summary grading unavailable');
  const gradeResponse=await response.json();
  normalizeSummaryGrade(gradeResponse);
  if(session!==current)return;
  const prior=store.longHistory.find(r=>r.id===current.sessionId);if(prior){current.committed=true;renderLongResult(prior);return;}
  const grade=normalizeSummaryGrade(gradeResponse); const {summaryScore,multipleChoiceScore,totalScore,actualAccuracy:actual}=scoreLong(mcCorrect,grade.rawScore); const expected=expectedAccuracy(store.internalRating,session.difficulty); const oldRating=store.internalRating; const ratingUpdate=updateRatingWithCalibration(oldRating,actual,expected,store.longHistory.length);
  const record={id:current.sessionId,date:new Date().toISOString(),title:session.content.title,originalPassage:session.content.passage,japaneseTranslation:session.content.translation,internalRatingBefore:oldRating,internalRatingAfter:ratingUpdate.newRating,displayRatingBefore:displayRating(oldRating),displayRatingAfter:displayRating(ratingUpdate.newRating),ratingMultiplier:ratingUpdate.multiplier,passageDifficulty:session.difficulty,passageRating:passageRating(session.difficulty),expectedAccuracy:expected,actualAccuracy:actual,totalScore,multipleChoiceScore,summaryScore,summaryDisplayScore:summaryScore,summaryElementScore:grade.elementScore,summaryImpressionScore:grade.impressionScore,rawSummaryScore:grade.rawScore,summaryElements:grade.elements,readingTime:session.readingTime,unknownWords:normalizeUnknownWords(unknownWords),passage:session.content,questions:session.content.questions,answers:session.longAnswers,summary,goodPoints:grade.goodPoints,missingPoints:grade.missingPoints,improvements:grade.improvements,feedback:grade.feedback,modelAnswer:grade.modelSummary||session.content.sampleSummary,sampleSummary:session.content.sampleSummary};
  Object.assign(record,{scoringVersion:LONG_SCORING.version,scoreMax:LONG_SCORING.scoreMax,multipleChoiceMax:LONG_SCORING.multipleChoiceMax,pointsPerQuestion:LONG_SCORING.pointsPerQuestion});
  record.ratingRuleVersion=LONG_RATING_VERSION;
  const nextStore={...store,internalRating:ratingUpdate.newRating,longHistory:[record,...store.longHistory]};delete nextStore.pendingLong;
  saveState(nextStore);store=nextStore;current.committed=true;void putSession('long', record);renderLongResult(record);
  } catch {
    if(session===current){current.submitting=false;current.phase='grading-pending';renderGradingPending();}
  }
}

function resumePendingLong() {
  if(!store.pendingLong)return;
  session={...store.pendingLong,unknownWords:new Map(store.pendingLong.unknownWords),...(store.pendingLong.selectedTokenIndices?{selectedTokenIndices:new Set(store.pendingLong.selectedTokenIndices),joinedGaps:new Set(store.pendingLong.joinedGaps||[])}:{}),submitting:false};renderGradingPending();
}

function renderGradingPending() {
  app.innerHTML='<section class="generation-error" role="alert"><h1>要約の採点は保留中です</h1><p>Rating・履歴はまだ更新していません。通信状況を確認して再試行してください。</p><button class="primary-button dark" data-retry-grade>採点を再試行する</button><button class="text-button" data-edit-summary>要約を修正する</button><button class="text-button" data-home>ホームへ戻る</button></section>';
  app.querySelector('[data-retry-grade]').onclick=submitLong;
  if(session?.expressionLookupFailed){app.querySelector('h1').textContent='熟語の確認に失敗しました';app.querySelector('p').textContent='選択した語は保持しています。Rating・履歴はまだ更新していません。再試行してください。';app.querySelector('[data-retry-grade]').textContent='熟語の確認・採点を再試行する';}
  app.querySelector('[data-edit-summary]').onclick=()=>{const draft=session.summaryDraft;renderLongSummary();session.summaryInput.setValue(draft);};
  app.querySelector('[data-home]').onclick=renderHome;
}

async function resolveUnknownWords(current=session) {
  if(current.selectedTokenIndices&&!current.expressionsResolved){
    const words=vocabularyFromJoins(current.content.passage,[...current.selectedTokenIndices],[...(current.joinedGaps||[])]);
    const previous=current.unknownWords;
    current.unknownWords=new Map(words.map(word=>[word,previous.get(word)||{pending:true}]));current.expressionsResolved=true;
  }
  const pending=[...current.unknownWords].filter(([,details])=>details?.pending||needsConciseMeaning(details)).map(([word])=>word);
  if(pending.length){
    const fallback=pending.map((word)=>({word,generalMeaning:'意味を取得できませんでした',exampleSentence:`The word ${word} is used naturally in this example.`}));
    const entries=[];
    for(let start=0;start<pending.length;start+=40){const words=pending.slice(start,start+40);entries.push(...await requestContent('/api/lookup-words',{passage:current.content.passage,words},fallback.filter(entry=>words.includes(entry.word)),(value)=>Array.isArray(value)?value:fallback.filter(entry=>words.includes(entry.word))));}
    entries.forEach(({word,...details})=>{if(current.unknownWords.has(word.toLowerCase()))current.unknownWords.set(word.toLowerCase(),details);});
  }
  return normalizeUnknownWords([...current.unknownWords].map(([word,details])=>({word,...details})));
}

function renderLongResult(record) {
  record.unknownWords=(record.unknownWords||[]).map(entry=>({...entry,...normalizeUnknownWord(entry)}));
  const vocabRows=record.unknownWords.length?record.unknownWords.map(({word,generalMeaning,exampleSentence})=>`<li><b>${escapeHtml(word)}</b><span><em>基本義：</em>${escapeHtml(generalMeaning)}<strong class="vocab-example">${escapeHtml(exampleSentence||'例文を取得できませんでした。')}</strong></span></li>`).join(''):'<li class="empty-row">今回は記録した単語はありません。</li>';
  app.innerHTML=`<section class="result-page"><div class="result-hero"><p class="eyebrow">LONG COMPLETE</p><div class="rating-shift"><span>${record.displayRatingBefore}</span><i>→</i><strong>${record.displayRatingAfter}</strong></div><h1>Long Rating</h1><p>${record.internalRatingAfter>=100?'表示は100。内部Ratingは引き続き精密に更新されています。':'今回の理解度を反映しました。'}</p></div><div class="result-grid"><div class="result-stat featured"><span>Total score</span><strong>${record.totalScore}<small>/${longScoreMax(record)}</small></strong></div><div class="result-stat"><span>選択問題</span><strong>${record.multipleChoiceScore}<small>/${longChoiceMax(record)}</small></strong></div><div class="result-stat"><span>日本語要約</span><strong>${record.summaryScore}<small>/10</small></strong></div><div class="result-stat"><span>Reading time</span><strong>${fmtTime(record.readingTime)}</strong></div></div><section class="feedback-card summary-feedback"><p class="eyebrow">SUMMARY FEEDBACK</p><div><h2>自分の回答</h2><p>${escapeHtml(record.summary)}</p></div><div class="summary-score"><strong>${record.summaryScore}<small>/10</small></strong><p><b>良かった点：</b>${escapeHtml(record.goodPoints)}</p><p><b>不足したポイント：</b>${escapeHtml(record.missingPoints)}</p><p><b>改善ポイント：</b>${escapeHtml(record.improvements)}</p></div><details><summary>模範解答を見る</summary><p>${escapeHtml(record.modelAnswer)}</p></details></section><details class="review-card"><summary>選択問題・本文を復習</summary>${reviewHtml([record.passage],record.answers||[])}</details><section class="vocab-card"><div><p class="eyebrow">UNKNOWN WORDS</p><h2>今回の未知語</h2></div><ul>${vocabRows}</ul><div class="vocab-actions"><button class="primary-button" data-copy-3 ${record.unknownWords.length?'':'disabled'}>3列でコピー <span>⧉</span></button><button class="primary-button" data-copy-2 ${record.unknownWords.length?'':'disabled'}>従来2列でコピー <span>⧉</span></button></div></section><div class="result-actions"><button class="primary-button dark" data-home>ホームへ <span>→</span></button></div></section>`;
  app.querySelector('[data-home]').onclick=renderHome; mountReviewToggles();
  const copyRows=async(selector,formatter)=>{const button=app.querySelector(selector);if(!button.disabled)button.onclick=async()=>{await navigator.clipboard.writeText(record.unknownWords.map(formatter).join('\n'));button.textContent='コピーしました ✓';};};
  // Legacy contextMeaning is retained internally for older snapshots; Vocabstar output uses the concrete generalMeaning.
  // Previous format: `${v.word}\t${v.contextMeaning}\t${v.exampleSentence||''}`
  copyRows('[data-copy-3]',(v)=>`${v.word}\t${v.generalMeaning}\t${v.exampleSentence||''}`); copyRows('[data-copy-2]',(v)=>`${v.word}\t${v.generalMeaning}`);
  mountConciseVocabulary(record,'long',record.unknownWords);
}

const meaningRepairJobs=new WeakMap();
function mountConciseVocabulary(record,mode,entries){
  if(!entries.some(needsConciseMeaning))return;
  const card=app.querySelector('.vocab-card');if(!card)return;
  const list=card.querySelector('ul'),buttons=[...card.querySelectorAll('button')];
  const status=document.createElement('p');status.setAttribute('role','status');status.style.gridColumn='1 / -1';card.insertBefore(status,list);
  const retry=document.createElement('button');retry.type='button';retry.className='text-button';retry.textContent='短い訳語を再取得';retry.style.gridColumn='1 / -1';retry.hidden=true;card.append(retry);
  const draw=()=>{list.innerHTML=entries.map(entry=>`<li><b>${escapeHtml(entry.word)}</b><span><em>基本義：</em>${needsConciseMeaning(entry)?'訳語を取得中…':escapeHtml(entry.generalMeaning)}<strong class="vocab-example">${escapeHtml(entry.exampleSentence||'')}</strong></span></li>`).join('');};
  const run=async()=>{
    buttons.forEach(button=>button.disabled=true);retry.hidden=true;status.textContent='すべての単語を短い訳語に更新しています…';draw();
    let job=meaningRepairJobs.get(record);
    if(!job){job=repairConciseMeanings(entries,record.originalPassage||record.passage?.passage||'');meaningRepairJobs.set(record,job);}
    const updated=await job;if(meaningRepairJobs.get(record)===job)meaningRepairJobs.delete(record);
    const originals=record.unknownWords||[];
    entries.splice(0,entries.length,...updated.entries.map((entry,index)=>({...originals[index],...entry})));record.unknownWords=entries;
    const history=mode==='long'?store.longHistory:store.quickHistory;
    let localSaveFailed=false;
    if(history.includes(record)){record.id=record.id||historyRecordId(mode,record,history.indexOf(record));try{saveState(store);}catch{localSaveFailed=true;}void putSession(mode,record);}
    if(!card.isConnected)return;
    draw();const complete=updated.unresolved.length===0;
    status.textContent=complete?(localSaveFailed?'短い訳語に更新しました。端末の保存容量も確認してください。':'短い訳語に更新しました。'):'一部の訳語を取得できませんでした。再取得してください。';
    if(!complete)list.querySelectorAll('li').forEach((row,index)=>{if(needsConciseMeaning(entries[index]))row.querySelector('span').innerHTML=`<em>基本義：</em>訳語を取得できませんでした<strong class="vocab-example">${escapeHtml(entries[index].exampleSentence||'')}</strong>`;});
    buttons.forEach(button=>button.disabled=!complete);retry.hidden=complete;
  };
  retry.onclick=()=>{void run();};void run();
}

let reviewTranslationIds=new Map();
function reviewHtml(passages,answers=[]) {
  reviewTranslationIds=new Map(passages.map((passage,index)=>[`passage-${index}`,passage.bankId||passage.id]).filter(([,id])=>isBankTranslationId(id)));
  let answerOffset=0;
  return `<div class="review-content">${passages.map((passage,passageIndex)=>{const key=`passage-${passageIndex}`;const questions=passage.questions.map((question,index)=>{const response=answers[answerOffset+index];const selected=response?.selected;const correct=selected===question.answer;const ownAnswer=selected===null||selected===undefined?'未回答':`${String.fromCharCode(65+selected)}. ${escapeHtml(question.choices[selected])}`;return `<article class="answer-review ${correct?'correct':'incorrect'}"><div class="answer-review-head"><h3>Question ${index+1}</h3><strong>${correct?'正解':'不正解'}</strong></div><p>${escapeHtml(question.prompt)}</p><dl><div><dt>自分の回答</dt><dd>${ownAnswer}</dd></div><div><dt>正解</dt><dd>${String.fromCharCode(65+question.answer)}. ${escapeHtml(question.choices[question.answer])}</dd></div></dl>${question.promptJa?`<details><summary>和訳を見る</summary><p>${escapeHtml(question.promptJa)}</p><ol class="choice-ja" type="A">${question.choicesJa.map(text=>`<li>${escapeHtml(text)}</li>`).join('')}</ol></details>`:`<details><summary>解説を見る</summary><p>${escapeHtml(question.explanation)}</p><p><b>根拠：</b>${escapeHtml(question.evidence)}</p></details>`}</article>`;}).join('');answerOffset+=passage.questions.length;return `<details><summary>${escapeHtml(passage.title||passage.topic)}：回答と本文</summary>${questions}<section class="passage-review"><div class="review-toggle" role="group" aria-label="本文表示"><button type="button" class="active" data-review-view="original" data-review-key="${key}">原文</button><button type="button" data-review-view="translation" data-review-key="${key}">和訳</button></div><div data-review-panel="original" data-review-key="${key}"><h3>Original</h3>${translationHtml(passage.passage)}</div><div data-review-panel="translation" data-review-key="${key}" hidden><h3>日本語訳</h3>${translationHtml(passage.translation)}</div></section></details>`;}).join('')}</div>`;
}

function mountReviewToggles() {
  for(const [key,id] of reviewTranslationIds){
    const panel=app.querySelector(`[data-review-key="${key}"][data-review-panel="translation"]`);
    if(panel)panel.dataset.bankTranslation=id;
  }
  app.querySelectorAll('[data-review-view]').forEach((button)=>button.onclick=async()=>{
    const key=button.dataset.reviewKey;
    app.querySelectorAll(`[data-review-key="${key}"][data-review-view]`).forEach((item)=>item.classList.toggle('active',item===button));
    app.querySelectorAll(`[data-review-key="${key}"][data-review-panel]`).forEach((panel)=>{panel.hidden=panel.dataset.reviewPanel!==button.dataset.reviewView;});
    const panel=app.querySelector(`[data-review-key="${key}"][data-bank-translation]`);
    if(button.dataset.reviewView!=='translation'||!panel||panel.dataset.loaded==='true'||panel.dataset.loading==='true')return;
    panel.dataset.loading='true';panel.innerHTML='<h3>日本語訳</h3><p role="status">全文和訳を読み込み中…</p>';
    try {
      const translation=await loadLongTranslation(panel.dataset.bankTranslation);
      if(!panel.isConnected)return;
      panel.innerHTML=`<h3>日本語訳</h3>${translationHtml(translation)}`;panel.dataset.loaded='true';
    }catch(error){if(panel.isConnected)panel.innerHTML=`<h3>日本語訳</h3><p role="alert">${escapeHtml(error.message)}</p>`;}
    finally{panel.dataset.loading='false';}
  });
}

function questionsHtml(questions,prefix) { return questions.map((q,i)=>`<fieldset class="question-card"><legend><span>${String(i+1).padStart(2,'0')}</span>${escapeHtml(q.prompt)}</legend><div class="choice-list">${q.choices.map((choice,j)=>`<label><input type="radio" name="${prefix}-${i}" value="${j}"><span class="choice-marker">${String.fromCharCode(65+j)}</span><span>${escapeHtml(choice)}</span></label>`).join('')}</div></fieldset>`).join(''); }
function choiceHtml(question,name) { return question.choices.map((choice,index)=>`<label><input type="radio" name="${name}" value="${index}"><span class="choice-marker">${String.fromCharCode(65+index)}</span><span>${escapeHtml(choice)}</span></label>`).join(''); }
function validateAnswered(form,count) { const answered=new Set([...new FormData(form).keys()].filter((key)=>key!=='summary')).size; if(answered<count){form.querySelector('.form-notice')?.remove();form.insertAdjacentHTML('afterbegin','<p class="form-notice">すべての問題に回答してください。</p>');return false;}return true; }
function renderResult(kicker,score,subcopy,stats,extra='') { app.innerHTML=`<section class="result-page compact-result"><div class="result-hero quick-result"><p class="eyebrow">${kicker}</p><div class="result-score">${score}</div><p>${subcopy}</p></div><div class="result-grid">${stats.map(([label,value],i)=>`<div class="result-stat ${i===0?'featured':''}"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>${extra?`<details class="review-card"><summary>回答・和訳・本文を復習</summary>${extra}</details>`:''}<div class="result-actions"><button class="primary-button" data-again>もう一度 <span>↻</span></button><button class="primary-button dark" data-home>ホーム <span>→</span></button></div></section>`;app.querySelector('[data-again]').onclick=startQuick;app.querySelector('[data-home]').onclick=renderHome;mountReviewToggles(); }
function renderLoading(title,detail) { app.innerHTML=`<section class="loading-view"><div class="loader-ring"></div><p class="eyebrow">PLEASE WAIT</p><h1 class="section-title">${title}</h1><p>${detail}</p></section>`; }

function renderProfile() {
  activeQuestionTimerCancel(); activeQuestionTimerCancel=()=>{};
  const quick=store.quickHistory; const long=store.longHistory;
  app.innerHTML=`<section class="profile-page"><div class="profile-ratings" aria-label="モード別Rating"><div class="profile-rating" data-rating-mode="quick"><p>Quick Rating</p><strong>${displayRating(store.quickRating)}</strong></div><div class="profile-rating" data-rating-mode="long"><p>Long Rating</p><strong>${displayRating(store.internalRating)}</strong>${long.length<RATING.calibrationSessions?`<small>初回調整 ${long.length}/${RATING.calibrationSessions}</small>`:''}</div></div><button class="primary-button trend-button" data-trend>レーティングの推移 <span>→</span></button><button class="primary-button trend-button" data-vocab-list>未知語リスト <span>→</span></button><div class="profile-links"><button class="primary-button" data-history="quick" data-mode="quick">Quick 履歴 <span>→</span></button><button class="primary-button" data-history="long" data-mode="long">Long 履歴 <span>→</span></button></div><details class="settings-panel"><summary>設定</summary><div class="settings-content"><div><strong>Long Ratingをリセット</strong><p>履歴は残したまま、Long Ratingだけを選び直します。Quick Ratingは変わりません。</p></div><button type="button" class="danger-button" data-reset-long>Long Ratingをリセット</button><div><strong>最初から始める</strong><p>履歴とRatingを削除し、初期Ratingの選択に戻ります。</p></div><button type="button" class="danger-button" data-reset>最初から</button><div class="reset-confirm" hidden><p>すべての学習データを削除します。元に戻せません。</p><button type="button" data-cancel-reset>キャンセル</button><button type="button" class="danger-button" data-confirm-reset>削除して最初から</button></div></div></details><button class="text-button profile-home" data-home>← ホーム</button></section>`;
  app.querySelectorAll('[data-history]').forEach((button)=>button.onclick=()=>renderHistory(button.dataset.history)); app.querySelector('[data-trend]').onclick=renderTrend; app.querySelector('[data-vocab-list]').onclick=renderVocabList; app.querySelector('[data-home]').onclick=renderHome;
  app.querySelector('[data-reset-long]').onclick=()=>renderRatingSetup(true);const confirm=app.querySelector('.reset-confirm'); app.querySelector('[data-reset]').onclick=()=>{confirm.hidden=false;}; app.querySelector('[data-cancel-reset]').onclick=()=>{confirm.hidden=true;}; app.querySelector('[data-confirm-reset]').onclick=()=>{resetState(); void clearSessions(); localStorage.removeItem('reading-rating-input-mode');store={...defaultState,longHistory:[],quickHistory:[],longRatingResets:[]};renderRatingSetup();};
}

function renderVocabList() {
  const list=loadVocabulary();
  const body=list.length?`<ul class="vocab-compact">${list.map((v)=>`<li><b>${escapeHtml(v.word)}</b><span>${escapeHtml(v.generalMeaning)}</span></li>`).join('')}</ul>`:'<p class="empty-row">まだ記録した単語はありません。</p>';
  app.innerHTML=`<section class="history-page compact-history vocab-list-page"><header><p class="eyebrow">VOCABULARY</p><h1>未知語リスト</h1><p>${list.length}語（Quick・Long共通、重複なし）</p></header>${list.length?'<button class="primary-button" data-copy-vocab-list>Vocabstar用にコピー</button>':''}${body}<button class="text-button" data-profile>← プロフィール</button></section>`;
  app.querySelector('[data-copy-vocab-list]')?.addEventListener('click',async(event)=>{const button=event.currentTarget;await navigator.clipboard.writeText(vocabularyTsv(list));button.textContent='コピーしました ✓';});
  app.querySelector('[data-profile]').onclick=renderProfile;
}

function historyRatingText(record) {
  return Number.isFinite(record.displayRatingBefore)&&Number.isFinite(record.displayRatingAfter)
    ? `Rating ${record.displayRatingBefore} → ${record.displayRatingAfter}` : 'Rating記録なし';
}

const TREND_AXIS_KEY='reading-rating-trend-axis';
function trendAxis(){try{return localStorage.getItem(TREND_AXIS_KEY)==='count'?'count':'date';}catch{return 'date';}}
function renderTrend(axis) {
  if(axis!=='date'&&axis!=='count')axis=trendAxis();
  activeQuestionTimerCancel(); activeQuestionTimerCancel=()=>{};
  try{localStorage.setItem(TREND_AXIS_KEY,axis);}catch{}
  const trend=buildTrend(store.quickHistory,store.longHistory,store.longRatingResets);
  const W=340,H=230,L=34,R=14,T=14,B=30,x0=L,x1=W-R,y0=H-B,y1=T;
  const fmt=(t)=>{const d=new Date(t);return `${d.getMonth()+1}/${d.getDate()}`;};
  let chart='';
  if(trend.empty){chart='<p class="empty-row">まだ記録がありません。セッションを終えると、ここにRatingの推移が表示されます。</p>';}
  else{
    // 横軸：日付（実際の日時の間隔）か回数（各モードの何回目か）
    const byCount=axis==='count',lo=byCount?0:trend.tMin,hi=byCount?trend.nMax:trend.tMax,span=hi-lo;
    const sx=(p)=>{const v=byCount?p.n:p.t;return span?x0+(v-lo)/span*(x1-x0):(x0+x1)/2;},sy=(v)=>y0-(v-trend.yMin)/(trend.yMax-trend.yMin)*(y0-y1);
    const grid=[trend.yMin,(trend.yMin+trend.yMax)/2,trend.yMax].map((v)=>`<line x1="${x0}" x2="${x1}" y1="${sy(v)}" y2="${sy(v)}" class="trend-grid"/><text x="${x0-6}" y="${sy(v)+4}" text-anchor="end" class="trend-label">${Math.round(v)}</text>`).join('');
    const xLabels=byCount?['開始',`${trend.nMax}回`]:[fmt(trend.tMin),fmt(trend.tMax)];
    const line=(mode)=>{const pts=trend.series[mode];if(!pts.length)return '';const segs=[];pts.forEach((p)=>{if(p.brk||!segs.length)segs.push([]);segs[segs.length-1].push(`${sx(p).toFixed(1)},${sy(p.rating).toFixed(1)}`);});
      const dots=pts.map((p)=>mode==='quick'?`<circle cx="${sx(p).toFixed(1)}" cy="${sy(p.rating).toFixed(1)}" r="4.5" class="trend-dot"/>`:`<rect x="${(sx(p)-4).toFixed(1)}" y="${(sy(p.rating)-4).toFixed(1)}" width="8" height="8" class="trend-dot"/>`).join('');
      return `<g class="trend-${mode}">${segs.filter((seg)=>seg.length>1).map((seg)=>`<polyline points="${seg.join(' ')}" class="trend-line"/>`).join('')}${dots}</g>`;};
    const last=(mode)=>{const pts=trend.series[mode];return pts.length?pts[pts.length-1].rating:'—';};
    const count=(mode)=>Math.max(0,trend.series[mode].length-1);
    chart=`<div class="review-toggle trend-axis" role="group" aria-label="横軸"><button type="button" data-trend-axis="date" class="${byCount?'':'active'}" aria-pressed="${!byCount}">日付</button><button type="button" data-trend-axis="count" class="${byCount?'active':''}" aria-pressed="${byCount}">回数</button></div>
      <div class="trend-legend"><span class="trend-key trend-quick"><i></i>Quick <b>${last('quick')}</b><small>${count('quick')}回</small></span><span class="trend-key trend-long"><i></i>Long <b>${last('long')}</b><small>${count('long')}回</small></span></div>
      <svg class="trend-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ratingの推移（横軸：${byCount?'回数':'日付'}）。Quick ${last('quick')}、Long ${last('long')}">${grid}<text x="${x0}" y="${H-8}" class="trend-label">${xLabels[0]}</text><text x="${x1}" y="${H-8}" text-anchor="end" class="trend-label">${xLabels[1]}</text>${line('quick')}${line('long')}</svg>`;
  }
  app.innerHTML=`<section class="history-page compact-history trend-page"><header><p class="eyebrow">RATING TREND</p><h1>レーティングの推移</h1><p>セッションごとのRatingの変化です（表示値）。</p></header>${chart}<button class="text-button" data-profile>← プロフィール</button></section>`;
  app.querySelector('[data-profile]').onclick=renderProfile;
  app.querySelectorAll('[data-trend-axis]').forEach((button)=>button.onclick=()=>renderTrend(button.dataset.trendAxis));
}
function renderHistory(filter='all') {
  const items=[]; if(filter!=='quick')store.longHistory.forEach((r,i)=>items.push({mode:'long',record:r,index:i})); if(filter!=='long')store.quickHistory.forEach((r,i)=>items.push({mode:'quick',record:r,index:i}));
  const rows=items.map(({mode,record,index})=>`<tr><td><button class="history-row" data-history-detail="${mode}" data-history-index="${index}"><span>${new Date(record.date).toLocaleDateString('ja-JP')}</span><span>${mode==='long'?`Long · Level ${record.passageDifficulty} · ${record.totalScore}/${longScoreMax(record)}`:`Quick · ${record.correctAnswers}/9`} · ${historyRatingText(record)}</span></button></td><td><button type="button" class="text-button history-delete" data-history-delete="${mode}" data-history-index="${index}">削除</button></td></tr>`).join('')||'<tr><td colspan="2" class="empty-row">履歴はまだありません。</td></tr>';
  app.innerHTML=`<section class="history-page compact-history" data-mode="${filter}"><header><p class="eyebrow">${filter.toUpperCase()} HISTORY</p><h1>${filter==='long'?'Long':'Quick'} 履歴</h1><p>行をタップすると、その時点の本文・回答・未知語を確認できます。</p></header><div class="table-wrap"><table><thead><tr><th>Session</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><button class="text-button" data-profile>← プロフィール</button></section>`;
  app.querySelector('[data-profile]').onclick=renderProfile;
  app.querySelectorAll('[data-history-detail]').forEach((button)=>button.onclick=()=>renderHistoryDetail(button.dataset.historyDetail,Number(button.dataset.historyIndex)));
  app.querySelectorAll('[data-history-delete]').forEach((button)=>button.onclick=()=>{if(!window.confirm('この履歴を削除しますか？'))return; const list=button.dataset.historyDelete==='long'?store.longHistory:store.quickHistory; const [removed]=list.splice(Number(button.dataset.historyIndex),1); saveState(store); if(removed)void deleteSession(button.dataset.historyDelete,removed.id||historyRecordId(button.dataset.historyDelete,removed,Number(button.dataset.historyIndex))); renderHistory(filter);});
}

function renderHistoryDetail(mode,index) {
  const list=mode==='long'?store.longHistory:store.quickHistory; const record=list[index]; if(!record){renderHistory(mode);return;}
  const unknown=normalizeUnknownWords(record.unknownWords||[]); const unknownHtml=unknown.length?`<section class="vocab-card"><p class="eyebrow">UNKNOWN WORDS</p><h2>未知語</h2><ul>${unknown.map((v)=>`<li><b>${escapeHtml(v.word)}</b><span><em>基本義：</em>${escapeHtml(v.generalMeaning)}<strong class="vocab-example">${escapeHtml(v.exampleSentence||'')}</strong></span></li>`).join('')}</ul><button class="primary-button" data-copy-history>Vocabstar用にコピー</button></section>`:'<p class="empty-row">未知語の記録はありません。</p>';
  const title=mode==='long'?(record.title||record.passage?.title||'Long session'):'Quick session'; const review=mode==='long'?reviewHtml([record.passage||{questions:record.questions||[],passage:record.originalPassage||'',translation:record.japaneseTranslation||'',title}],record.answers||[]):reviewHtml(record.passages||[],record.answers||[]);
  app.innerHTML=`<section class="history-detail-page"><button class="text-button" data-history-back>← 履歴へ戻る</button><p class="eyebrow">${mode.toUpperCase()} SESSION</p><h1>${escapeHtml(title)}</h1><p>${new Date(record.date).toLocaleString('ja-JP')}</p><div class="result-grid"><div class="result-stat"><span>Score</span><strong>${mode==='long'?`${record.totalScore}/${longScoreMax(record)}`:`${record.correctAnswers}/9`}</strong></div><div class="result-stat"><span>${mode==='long'?'Long':'Quick'} Rating</span><strong>${historyRatingText(record)}</strong></div></div>${mode==='long'?`<section class="feedback-card"><h2>自分の要約</h2><p>${escapeHtml(record.summary||'')}</p><p><b>要約スコア：</b>${record.summaryDisplayScore??record.summaryScore??'—'}/10</p><p><b>模範要約：</b>${escapeHtml(record.modelAnswer||record.sampleSummary||'')}</p></section>`:''}<details class="review-card" open><summary>回答・解説・本文</summary>${review}</details>${unknownHtml}<button class="danger-button" data-history-remove>このセッションを削除</button></section>`;
  app.querySelector('[data-history-back]').onclick=()=>renderHistory(mode); app.querySelector('[data-history-remove]').onclick=()=>{if(window.confirm('この履歴を削除しますか？')){list.splice(index,1);saveState(store);void deleteSession(mode,record.id||historyRecordId(mode,record,index));renderHistory(mode);}}; mountReviewToggles();
  app.querySelector('[data-copy-history]')?.addEventListener('click',async(event)=>{const button=event.currentTarget;await navigator.clipboard.writeText(unknown.map((v)=>`${v.word}\t${v.generalMeaning}\t${v.exampleSentence||''}`).join('\n'));button.textContent='コピーしました ✓';});
  mountConciseVocabulary(record,mode,unknown);
}

document.querySelector('.profile-button').onclick=()=>{if(!appReady)return;if(session?.timer)clearInterval(session.timer);session=null;document.body.classList.remove('question-active');renderProfile();}; document.querySelector('.brand').onclick=(event)=>{event.preventDefault();if(appReady)renderHome();}; void initializeApp();
