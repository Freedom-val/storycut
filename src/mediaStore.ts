/**
 * 本地导入素材的二进制存储。
 * 元数据（名称、时长、缩略图）随项目存 localStorage；视频 / 音频本体太大，
 * 单独存 IndexedDB，这样刷新或重开项目后仍然可以真实播放。
 */
const DB_NAME = "storycut.prototype.media";
const DB_VERSION = 1;
const STORE = "files";

const urls = new Map<string, string>();
const inflight = new Map<string, Promise<string | undefined>>();
const missing = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

const changed = () => {
  version += 1;
  for (const listener of listeners) listener();
};
/** 供 useSyncExternalStore 订阅可播地址的变化。 */
export const subscribeMedia = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
/** 每次可播地址缓存变化的版本号（useSyncExternalStore 快照）。 */
export const mediaVersion = () => version;
/** 已就绪的可播地址；文件不在（未导入或已清理）时返回 undefined。 */
export const mediaUrl = (assetId: string) => urls.get(assetId);

const attach = (assetId: string, blob: Blob) => {
  const previous = urls.get(assetId);
  if (previous) URL.revokeObjectURL(previous);
  const url = URL.createObjectURL(blob);
  urls.set(assetId, url);
  missing.delete(assetId);
  changed();
  return url;
};

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

/**
 * 导入时写入：先在内存里建立可播地址（立刻能播），再尽力持久化到 IndexedDB。
 * 返回是否真的落库；持久化失败不影响本次会话播放，但刷新后需要重新导入。
 */
export async function putMedia(assetId: string, blob: Blob): Promise<boolean> {
  attach(assetId, blob);
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(blob, assetId);
    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };
    tx.onerror = () => {
      db.close();
      resolve(false);
    };
    tx.onabort = () => {
      db.close();
      resolve(false);
    };
  });
}

/** 按需水合：从 IndexedDB 取出文件并建立可播地址；确实缺失时记住，不再重复查询。 */
export function ensureMediaUrl(
  assetId: string,
): Promise<string | undefined> {
  const cached = urls.get(assetId);
  if (cached) return Promise.resolve(cached);
  if (missing.has(assetId)) return Promise.resolve(undefined);
  const running = inflight.get(assetId);
  if (running) return running;
  return getStoredMedia(assetId).then((blob) => {
    if (!blob) {
      missing.add(assetId);
      return undefined;
    }
    return attach(assetId, blob);
  });
}

/** 读取素材的原始文件本体（无记录返回 undefined），供魔棒框选等像素级用途。 */
export async function getStoredMedia(
  assetId: string,
): Promise<Blob | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<Blob | undefined>((resolve) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(assetId);
    request.onsuccess = () =>
      resolve(request.result instanceof Blob ? request.result : undefined);
    request.onerror = () => resolve(undefined);
    tx.oncomplete = () => db.close();
  });
}

/** 删除素材时一并清理二进制与可播地址。 */
export async function dropMedia(assetId: string): Promise<void> {
  const url = urls.get(assetId);
  if (url) {
    URL.revokeObjectURL(url);
    urls.delete(assetId);
    changed();
  }
  missing.delete(assetId);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(assetId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      resolve();
    };
    tx.onabort = () => {
      db.close();
      resolve();
    };
  });
}
/** 备份用：列出库中全部媒体本体（仅本地导入的素材会有记录）。 */
export async function listStoredMedia(): Promise<
  Array<{ assetId: string; blob: Blob }>
> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const out: Array<{ assetId: string; blob: Blob }> = [];
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        db.close();
        resolve(out);
        return;
      }
      if (cursor.value instanceof Blob)
        out.push({ assetId: String(cursor.key), blob: cursor.value });
      cursor.continue();
    };
    request.onerror = () => {
      db.close();
      resolve(out);
    };
  });
}
