"use client";
// src/components/track/trackQueue.ts — trk-02
// The offline delivery queue: the whole delivery POST body (answers, compressed photos, the signed PDF), keyed by
// token, in IndexedDB (photos don't fit in localStorage). Written before the first send, deleted on success (incl.
// `already: true`) or on a real 4xx. If IndexedDB is unavailable (some private modes) it falls back to memory, so
// retries still work while the page stays open.
const DB_NAME = "xpanda-track";
const STORE = "deliveries";
const memory = new Map<string, QueuedDelivery>();

export interface QueuedDelivery {
  token: string;
  body: Record<string, unknown>;
  savedAt: string;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "token" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        if (!db) return reject(new Error("no idb"));
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      })
  );
}

export async function putQueued(q: QueuedDelivery): Promise<void> {
  memory.set(q.token, q);
  try {
    await run("readwrite", (s) => s.put(q));
  } catch {
    /* memory copy still holds it */
  }
}

export async function getQueued(token: string): Promise<QueuedDelivery | null> {
  try {
    const v = (await run<QueuedDelivery>("readonly", (s) => s.get(token) as IDBRequest<QueuedDelivery>)) ?? null;
    return v ?? memory.get(token) ?? null;
  } catch {
    return memory.get(token) ?? null;
  }
}

export async function deleteQueued(token: string): Promise<void> {
  memory.delete(token);
  try {
    await run("readwrite", (s) => s.delete(token));
  } catch {
    /* ignore */
  }
}
