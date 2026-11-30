import { test, expect } from '@playwright/test';

const KEY='reading-rating-state-v1';
const VERSION='long-cap-1.5-v1';
const records=['a','b','c'].map((id,index)=>({
  id,date:`2026-01-0${index+1}T00:00:00Z`,title:`Retained case ${id}`,
  internalRatingBefore:40+index*2.5,internalRatingAfter:42.5+index*2.5,
  displayRatingBefore:Math.round(40+index*2.5),displayRatingAfter:Math.round(42.5+index*2.5),
  passageDifficulty:9,totalScore:index===0?25:30,scoreMax:index===0?25:30,
  originalPassage:'Original English passage.',summary:'元の日本語要約',summaryScore:10,
  unknownWords:[{word:'original',generalMeaning:'元の',exampleSentence:'An original example.'}],expectedAccuracy:.5,ratingMultiplier:5,WPM:99,
}));
const quick={id:'quick-original',date:'2026-01-04T00:00:00Z',correctAnswers:9,internalRatingBefore:60,internalRatingAfter:62,displayRatingBefore:60,displayRatingAfter:62};

async function seed(page,source='mixed'){
  await page.route('**/api/**',route=>route.fulfill({status:503,body:'{}'}));
  await page.goto('/');await expect(page.locator('[data-initial-rating]')).toBeVisible();
  await page.evaluate(async({key,records,quick,source})=>{
    const {putSession}=await import('/lib/history-db.js');
    const local=source==='idb-only'?[]:source==='mixed'?[records[2]]:[...records].reverse();
    const db=source==='local-only'?[]:source==='mixed'?records.slice(0,2):records;
    for(const record of db)if(!await putSession('long',record))throw Error('Seed failed');
    if(!await putSession('quick',quick))throw Error('Quick seed failed');
    localStorage.setItem(key,JSON.stringify({internalRating:47.5,quickRating:62,longHistory:local,quickHistory:[quick],passageHistory:[],pendingLong:{phase:'grading-pending',summaryDraft:'保留中の回答'}}));
  },{key:KEY,records,quick,source});
}

async function snapshot(page){return page.evaluate(key=>JSON.parse(localStorage.getItem(key)),KEY);}

async function verifyMigration(page){
  await expect(page.locator('.compact-home')).toBeVisible();
  const state=await snapshot(page);
  expect(state.internalRating).toBe(44.5);expect(state.quickRating).toBe(62);expect(state.quickHistory).toEqual([quick]);
  expect(state.pendingLong.summaryDraft).toBe('保留中の回答');
  const ordered=[...state.longHistory].reverse();
  expect(ordered.map(r=>[r.internalRatingBefore,r.internalRatingAfter])).toEqual([[40,41.5],[41.5,43],[43,44.5]]);
  for(const [index,r] of ordered.entries()){
    expect(r.ratingRuleVersion).toBe(VERSION);expect(r.ratingDelta).toBe(1.5);
    expect(r.ratingMigrationOriginal.internalRatingAfter).toBe(records[index].internalRatingAfter);
    expect(r.totalScore).toBe(records[index].totalScore);expect(r.scoreMax).toBe(records[index].scoreMax);
    expect(r.originalPassage).toBe(records[index].originalPassage);expect(r.summary).toBe(records[index].summary);
    expect(r.unknownWords).toEqual(records[index].unknownWords);expect(r.WPM).toBe(99);
  }
  const db=await page.evaluate(async()=>{const {getSessions}=await import('/lib/history-db.js');return getSessions('long');});
  expect(db).toEqual(state.longHistory);
  return state;
}

for(const source of ['mixed','idb-only','local-only'])test(`Long history migration from ${source} replays once and updates profile/history/trend`,async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await seed(page,source);await page.reload();const migrated=await verifyMigration(page);
  await page.locator('.profile-button').click();
  await expect(page.locator('[data-rating-mode="long"] strong')).toHaveText('45');
  await expect(page.locator('[data-rating-mode="quick"] strong')).toHaveText('62');
  await page.locator('[data-trend]').click();await expect(page.locator('.trend-long .trend-dot')).toHaveCount(4);
  await page.locator('[data-profile]').click();await page.locator('[data-history="long"]').click();
  await expect(page.locator('[data-history-detail]').first()).toContainText('Rating 43 → 45');
  await page.locator('[data-history-detail]').first().click();await expect(page.locator('.history-detail-page')).toContainText('Rating 43 → 45');
  await page.reload();await expect(page.locator('.compact-home')).toBeVisible();
  const reloaded=await snapshot(page);
  expect(reloaded.internalRating).toBe(migrated.internalRating);expect(reloaded.longRatingMigration).toEqual(migrated.longRatingMigration);
  const ratingFields=state=>state.longHistory.map(r=>({id:r.id,before:r.internalRatingBefore,after:r.internalRatingAfter,expected:r.expectedAccuracy,backup:r.ratingMigrationOriginal}));
  expect(ratingFields(reloaded)).toEqual(ratingFields(migrated));
  expect(errors).toEqual([]);
});

for(const failure of ['local-quota','db-write','db-read'])test(`Long migration safely retries after ${failure} without partial Rating changes`,async({page})=>{
  await seed(page);const previous=await snapshot(page);
  await page.addInitScript(({key,version,failure})=>{
    window.failRatingMigration=true;
    if(failure==='local-quota'){
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){if(window.failRatingMigration&&k===key&&JSON.parse(v).longRatingMigration?.version===version)throw new DOMException('test quota','QuotaExceededError');return original.call(this,k,v);};
    }else if(failure==='db-write'){
      const original=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(record){if(window.failRatingMigration&&this.name==='longSessions'&&record.id==='b'&&record.ratingRuleVersion===version)throw new DOMException('test abort','DataError');return original.call(this,record);};
    }else{
      const original=IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll=function(...args){if(window.failRatingMigration&&this.name==='longSessions')throw new DOMException('test read failure','InvalidStateError');return original.apply(this,args);};
    }
  },{key:KEY,version:VERSION,failure});
  await page.reload();await expect(page.locator('[data-retry-history]')).toBeVisible();
  expect((await snapshot(page)).internalRating).toBe(previous.internalRating);
  expect((await snapshot(page)).longHistory.map(r=>r.ratingRuleVersion)).not.toContain(VERSION);
  await page.evaluate(()=>{window.failRatingMigration=false;});
  const saved=await page.evaluate(async()=>{const {getSessions}=await import('/lib/history-db.js');return getSessions('long');});
  expect(saved.every(r=>r.ratingRuleVersion!==VERSION)).toBe(true);
  await page.locator('[data-retry-history]').click();await verifyMigration(page);
});

test('insufficient historical start precision stays untouched with an explicit retryable error',async({page})=>{
  await seed(page,'local-only');
  await page.evaluate(key=>{const state=JSON.parse(localStorage.getItem(key));delete state.longHistory[2].internalRatingBefore;localStorage.setItem(key,JSON.stringify(state));},KEY);
  const previous=await snapshot(page);await page.reload();
  await expect(page.locator('[data-retry-history]')).toBeVisible();await expect(page.locator('[role="alert"]')).toContainText('内部開始Rating');
  expect(await snapshot(page)).toEqual(previous);
});
