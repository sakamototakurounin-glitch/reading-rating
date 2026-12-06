import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const KEY='reading-rating-state-v1';
const bank=JSON.parse(readFileSync(fileURLToPath(new URL('../data/banks/quick.json',import.meta.url)),'utf8')).passages;

async function setup(page){
  const calls=[];
  await page.route('**/api/lookup-words',async route=>{const body=route.request().postDataJSON();calls.push('lookup');
    await route.fulfill({contentType:'application/json',body:JSON.stringify(body.words.map(word=>({word,generalMeaning:'意味',meaningFormat:'short-ja-v2',exampleSentence:`Example with ${word}.`})))});});
  await page.route('**/api/classify-expressions',route=>{calls.push('classify');return route.fulfill({status:503,body:'{}'});});
  await page.route('**/api/**',route=>/lookup-words|classify-expressions/.test(route.request().url())?route.fallback():route.fulfill({status:503,body:'{}'}));
  await page.addInitScript(({key,ids})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({internalRating:40,quickRating:40,quickHistory:[],longHistory:[],passageHistory:[],bankProgress:{quick:{remaining:ids}}}));},{key:KEY,ids:bank.slice(0,3).map(p=>p.id)});
  await page.goto('/');await page.locator('[data-start="quick"]').click();await page.locator('[data-begin-reading]').click();
  return calls;
}

test('同じ語は全出現に色が付き、どれを押しても全部外れる',async({page})=>{
  await setup(page);
  const word=await page.evaluate(()=>{const c={};document.querySelectorAll('.word-token').forEach(b=>c[b.dataset.word]=(c[b.dataset.word]||0)+1);return Object.keys(c).find(w=>c[w]>=2&&w.length>3);});
  const same=page.locator(`.word-token[data-word="${word}"]`);const n=await same.count();
  await same.first().click();
  for(let i=0;i<n;i++){await expect(same.nth(i)).toHaveClass(/unknown/);await expect(same.nth(i)).toHaveAttribute('aria-pressed','true');}
  await same.nth(n-1).click();
  for(let i=0;i<n;i++)await expect(same.nth(i)).not.toHaveClass(/unknown/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});

test('隙間をタップして熟語を作り、AI判定なしで結果に1つの熟語が出る',async({page})=>{
  const calls=await setup(page);
  const pair=await page.evaluate(()=>{const c={};document.querySelectorAll('.word-token').forEach(b=>c[b.dataset.word]=(c[b.dataset.word]||0)+1);
    for(const g of document.querySelectorAll('.word-gap')){const l=g.previousElementSibling,r=g.nextElementSibling;if(l?.matches('.word-token')&&r?.matches('.word-token')&&c[l.dataset.word]===1&&c[r.dataset.word]===1&&l.dataset.word!==r.dataset.word)return {gap:g.dataset.gap,phrase:`${l.dataset.word} ${r.dataset.word}`};}});
  const gap=page.locator(`.word-gap[data-gap="${pair.gap}"]`);
  const left=page.locator(`.word-token[data-token-index="${pair.gap}"]`),right=page.locator(`.word-token[data-token-index="${Number(pair.gap)+1}"]`);
  await gap.click({force:true});await expect(gap).not.toHaveClass(/joined/); // 未選択同士は反応しない
  await left.click();await expect(gap).toHaveClass(/gap-active/);await expect(gap).toHaveCSS('background-color','rgba(0, 0, 0, 0)'); // 隙間は最初非表示
  await gap.click({force:true});
  await expect(gap).toHaveClass(/joined/);await expect(right).toHaveClass(/unknown/);await expect(left).toHaveClass(/join-r/);await expect(right).toHaveClass(/join-l/);await expect(left).toHaveCSS('border-top-right-radius','0px'); // 結合側の角を落として継ぎ目なし
  await page.locator('[data-finish]').click();
  for(let n=0;n<9;n++){await page.locator('.choice-list label').first().click();await page.locator('[data-confirm]').click();if(n%3===2&&n<8)await page.locator('[data-begin-reading]').click().then(()=>page.locator('[data-finish]').click());}
  await expect(page.locator('.result-page')).toBeVisible();
  const items=page.locator('.vocab-card li');await expect(items).toHaveCount(1);await expect(items.first()).toContainText(pair.phrase);
  expect(calls).not.toContain('classify');
});
