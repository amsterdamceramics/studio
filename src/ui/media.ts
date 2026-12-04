/**
 * Each sketch's photo or video, kept in this browser's IndexedDB: localStorage is far too small for pictures.
 * Nothing here leaves the browser, and exported sketch files never carry it.
 */
export interface SketchMedia {
  file: File
  /** The video's loop, in seconds. */
  trim?: { start: number; end: number }
}

const DB = 'ac-studio-media'
const STORE = 'sketches'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const req = work(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }).finally(() => db.close()) as Promise<T>
}

export const putMedia = (id: string, media: SketchMedia) => run('readwrite', (s) => s.put({ blob: media.file, name: media.file.name, type: media.file.type, lastModified: media.file.lastModified, trim: media.trim }, id))

export const dropMedia = (id: string) => run('readwrite', (s) => s.delete(id))

export async function getMedia(id: string): Promise<SketchMedia | null> {
  const row = (await run('readonly', (s) => s.get(id))) as { blob: Blob; name: string; type: string; lastModified: number; trim?: SketchMedia['trim'] } | undefined
  if (!row) return null
  return { file: new File([row.blob], row.name, { type: row.type, lastModified: row.lastModified }), trim: row.trim }
}

/** Tells one picked file from another without reading it. */
export const mediaKey = (file: File | undefined | null) => (file ? `${file.name}|${file.size}|${file.lastModified}` : null)
