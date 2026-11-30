import { paneProfile } from './terminal';
import type { Pane } from './terminal';

export type HistorySession = Pick<Pane, 'id' | 'profile' | 'projectName' | 'projectPath' | 'cwd'> & { updatedAt: number; profileName?: string };
export type IndexedCommand = { id?: number; paneId: string; text: string; at: number };
type HistoryChunk = { paneId: string; text: string };

let database: Promise<IDBDatabase> | undefined;

function openHistory(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('terminal-2077.history', 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (request.transaction && !db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'id' });
          db.createObjectStore('chunks', { autoIncrement: true }).createIndex('paneId', 'paneId');
        }
        db.createObjectStore('commands', { keyPath: 'id', autoIncrement: true }).createIndex('paneId', 'paneId');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completion(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('History transaction canceled.'));
  });
}

export async function recordOutput(pane: Pane, text: string): Promise<void> {
  if (!text) return;
  const db = await openHistory();
  const transaction = db.transaction(['sessions', 'chunks'], 'readwrite');
  const { id, profile, projectName, projectPath, cwd } = pane;
  transaction.objectStore('sessions').put({ id, profile, projectName, projectPath, cwd, updatedAt: Date.now(), profileName: paneProfile(pane).name } satisfies HistorySession);
  transaction.objectStore('chunks').add({ paneId: pane.id, text } satisfies HistoryChunk);
  await completion(transaction);
}

export async function recordCommand(paneId: string, text: string): Promise<void> {
  if (!text.trim() || text.length > 12000) return;
  const db = await openHistory();
  const transaction = db.transaction('commands', 'readwrite');
  transaction.objectStore('commands').add({ paneId, text, at: Date.now() } satisfies IndexedCommand);
  await completion(transaction);
}

export async function readCommands(id: string, query: string): Promise<IndexedCommand[]> {
  const db = await openHistory();
  const values: IndexedCommand[] = await result(db.transaction('commands').objectStore('commands').index('paneId').getAll(id));
  const term = query.trim().toLowerCase();
  return values.reverse().filter((item) => item.text.toLowerCase().includes(term));
}

export async function listHistory(): Promise<HistorySession[]> {
  const db = await openHistory();
  const sessions: HistorySession[] = await result(db.transaction('sessions').objectStore('sessions').getAll());
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function readHistory(id: string, query: string): Promise<string> {
  const db = await openHistory();
  const chunks: HistoryChunk[] = await result(db.transaction('chunks').objectStore('chunks').index('paneId').getAll(id));
  const text = chunks.map((chunk) => chunk.text).join('')
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  const match = query.trim().toLowerCase();
  if (!match) return text.slice(-160_000);
  return text.split('\n').filter((line) => line.toLowerCase().includes(match)).join('\n').slice(-160_000);
}

export async function deleteHistory(id: string): Promise<void> {
  const db = await openHistory();
  const transaction = db.transaction(['sessions', 'chunks', 'commands'], 'readwrite');
  transaction.objectStore('sessions').delete(id);
  for (const store of ['chunks', 'commands']) {
    const entries = transaction.objectStore(store);
    const request = entries.index('paneId').openKeyCursor(IDBKeyRange.only(id));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      entries.delete(cursor.primaryKey);
      cursor.continue();
    };
  }
  await completion(transaction);
}
