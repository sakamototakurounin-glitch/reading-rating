import { historyRecordId } from './history-format.js';
import { LONG_RATING_VERSION } from './rating-history.js';
import { saveState } from './storage.js';

const DB_NAME = 'reading-rating-history-v1';
const STORES = ['longSessions', 'quickSessions', 'passageStock'];

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      STORES.forEach((name) => {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath: 'id' });
      });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(() => null);
}

export async function putSession(mode, record) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const tx = db.transaction(mode === 'long' ? 'longSessions' : 'quickSessions', 'readwrite');
    tx.objectStore(mode === 'long' ? 'longSessions' : 'quickSessions').put(record);
    tx.oncomplete = () => { db.close(); resolve(true); };
    tx.onerror = () => { db.close(); resolve(false); };
  });
}

export async function getSessions(mode, { strict = false } = {}) {
  const db = await openDb();
  if (!db) {
    if (strict && typeof indexedDB !== 'undefined') throw new Error('端末内の履歴を開けませんでした。再試行してください。');
    return [];
  }
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(mode === 'long' ? 'longSessions' : 'quickSessions', 'readonly');
      const request = tx.objectStore(mode === 'long' ? 'longSessions' : 'quickSessions').getAll();
      request.onsuccess = () => resolve((request.result || []).sort((a, b) => String(b.date).localeCompare(String(a.date))));
      request.onerror = () => strict ? reject(new Error('端末内の履歴を読み込めませんでした。再試行してください。')) : resolve([]);
      tx.onabort = () => { db.close(); if(strict)reject(new Error('履歴の読み込みが中断されました。再試行してください。'));else resolve([]); };
      tx.oncomplete = () => db.close();
    } catch {
      db.close(); if(strict)reject(new Error('端末内の履歴を読み込めませんでした。再試行してください。'));else resolve([]);
    }
  });
}

export async function deleteSession(mode, id) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const store = mode === 'long' ? 'longSessions' : 'quickSessions';
    const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(id);
    tx.oncomplete = () => { db.close(); resolve(true); }; tx.onerror = () => { db.close(); resolve(false); };
  });
}

export async function clearSessions() {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const tx = db.transaction(['longSessions', 'quickSessions', 'passageStock'], 'readwrite');
    ['longSessions', 'quickSessions', 'passageStock'].forEach((name) => tx.objectStore(name).clear());
    tx.oncomplete = () => { db.close(); resolve(true); }; tx.onerror = () => { db.close(); resolve(false); };
  });
}

export function mergeSessionHistory(mode, local = [], stored = []) {
  const byId=new Map();
  for(const records of [local,stored])records.forEach((record,index)=>{
    const id=historyRecordId(mode,record,index);
    const previous = byId.get(id);
    if(previous?.ratingRuleVersion === LONG_RATING_VERSION && record.ratingRuleVersion !== LONG_RATING_VERSION)return;
    byId.set(id,record.id?record:{...record,id});
  });
  return [...byId.values()].sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}

export async function hydrateHistory(state, { strict = false } = {}) {
  const [savedLong,savedQuick] = await Promise.all([getSessions('long',{strict}),getSessions('quick',{strict})]);
  const longHistory=mergeSessionHistory('long',state.longHistory,savedLong);
  const quickHistory=mergeSessionHistory('quick',state.quickHistory,savedQuick);
  // New Rating records can already exist in IndexedDB alongside local-only legacy records.
  for(const [mode,merged,saved] of [['long',longHistory,savedLong],['quick',quickHistory,savedQuick]]){
    const byId=new Map(saved.map(record=>[record.id,record]));
    await Promise.all(merged.filter(record=>!byId.has(record.id) || (mode==='long' && record.ratingRuleVersion === LONG_RATING_VERSION && byId.get(record.id).ratingRuleVersion !== LONG_RATING_VERSION)).map(record=>putSession(mode,record)));
  }
  return { ...state,longHistory,quickHistory };
}

// LocalStorage is written first; all IndexedDB Rating updates then commit in one transaction.
// On failure we roll localStorage back and leave IndexedDB unchanged. Original Rating fields
// are retained inside each migrated record, so no full passage copies are needed for backup.
export async function persistLongRatingMigration(previous, next) {
  if (previous === next) { saveState(next); return; }
  const db = await openDb();
  if (!db && typeof indexedDB !== 'undefined') throw new Error('履歴の更新先を開けませんでした。再試行してください。');
  try { saveState(next); } catch { db?.close(); throw new Error('保存容量が不足しているか、端末の保存が許可されていません。元データは変更していません。'); }
  if (!db) return;
  const succeeded = await new Promise(resolve => {
    let tx;
    try {
      tx = db.transaction('longSessions','readwrite');
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = tx.onabort = () => { db.close(); resolve(false); };
      for(const record of next.longHistory)tx.objectStore('longSessions').put(record);
    } catch {
      if(tx){try{tx.abort();}catch{db.close();resolve(false);}}
      else{db.close();resolve(false);}
    }
  });
  if (!succeeded) {
    try { saveState(previous); } catch { /* The versioned local copy remains recoverable if rollback storage also fails. */ }
    throw new Error('履歴の保存に失敗しました。再試行してください。');
  }
}
