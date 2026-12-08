// Drafts on this device, so a closed Safari tab or a page left mid-edit can be restored. Best effort: storage that is missing,
// full or blocked (private browsing) never stops editing, so every failure resolves quietly.
export type Draft = {key: string; docId: string; path: string; name: string; etag: string; savedAt: number; bytes: ArrayBuffer};
const DB_NAME = 'docwork-drafts', STORE = 'drafts';
let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, {keyPath: 'key'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  opening.catch(() => {opening = null;});
  return opening;
}
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    // Resolve on commit, not on the request, so a write is on disk before the caller deletes anything else.
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? request.error);
  });
}
export const putDraft = (draft: Draft) => run('readwrite', store => store.put(draft)).then(() => true, () => false);
export const getDraft = (key: string) => run<Draft | undefined>('readonly', store => store.get(key)).catch(() => undefined);
export const deleteDraft = (key: string) => run('readwrite', store => store.delete(key)).then(() => undefined, () => undefined);
export const listDrafts = () => run<Draft[]>('readonly', store => store.getAll()).catch(() => [] as Draft[]);
export const clearDrafts = () => run('readwrite', store => store.clear()).then(() => undefined, () => undefined);
