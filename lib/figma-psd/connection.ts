// Opt-in browser record. The non-exportable key and ciphertext belong to this profile and origin,
// not the HTML file. This protects against accidental plaintext sharing, not same-origin scripts.
type Connection = { version?: 1; key: CryptoKey; data: ArrayBuffer; iv: Uint8Array<ArrayBuffer> };
async function record(change?: Connection | null): Promise<Connection | undefined> {
  if (!globalThis.indexedDB || (change !== null && !globalThis.crypto?.subtle)) throw new Error('此浏览器无法记住授权，请改为仅本次使用。');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('figma-psd-local-v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('access');
    open.onsuccess = () => resolve(open.result);
    open.onblocked = () => reject(new Error('本地授权被其他页面占用。'));
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<Connection | undefined>((resolve, reject) => {
      const tx = db.transaction('access', change === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('access');
      const get = change === undefined ? store.get('figma') : undefined;
      if (change === null) store.delete('figma');
      else if (change) store.put(change, 'figma');
      tx.oncomplete = () => resolve(get?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function recallConnection() {
  const saved = await record();
  return saved ? new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, saved.key, saved.data)) : '';
}
export async function saveConnection(token: string) {
  if (!token) { await record(null); return; }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
  await record({ version: 1, key, data, iv });
}

// Serialize writes for this workbench only. A slow encryption must never overwrite a
// newer edit or resurrect a forgotten token. Skip changes superseded before they start.
export function connectionWriter(write = saveConnection) {
  let pending = Promise.resolve();
  let revision = 0;
  return (token: string) => {
    const id = ++revision;
    const operation = pending.then(async () => {
      if (id === revision) await write(token.trim());
    });
    pending = operation.catch(() => {});
    return operation.then(() => id === revision, error => {
      if (id === revision) throw error;
      return false;
    });
  };
}
