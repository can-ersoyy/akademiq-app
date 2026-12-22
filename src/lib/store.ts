/*
 * The downloaded models. Every one lies in places of its own, apart from the courses: files of the "bit" models in a
 * folder named after the model, the others in caches of their library. Nothing else is ever touched here.
 */
const FOLDER = 'bitgpu-cache'
async function folder(): Promise<FileSystemDirectoryHandle | null> { try { return await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER) } catch { return null } }
const names = async () => (typeof caches === 'undefined' ? [] : (await caches.keys()).filter(c => c.startsWith('webllm/')))

export async function hasFiles(id: string): Promise<boolean> {
  if (await (await folder())?.getDirectoryHandle(id).catch(() => null)) return true
  if (typeof caches !== 'undefined' && await caches.has(`${FOLDER}/${id}`)) return true
  for (const c of await names()) if ((await (await caches.open(c)).keys()).some(r => r.url.includes(id))) return true
  return false
}
export async function dropFiles(ids: string[]): Promise<void> {
  const f = await folder()
  // "akademiq" was the shared folder of the first drawing test.
  for (const id of [...ids, 'akademiq']) { await f?.removeEntry(id, { recursive: true }).catch(() => {}); if (typeof caches !== 'undefined') await caches.delete(`${FOLDER}/${id}`) }
  for (const c of await names()) { const cache = await caches.open(c); for (const r of await cache.keys()) if (ids.some(id => r.url.includes(id))) await cache.delete(r) }
}
