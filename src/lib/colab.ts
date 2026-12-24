import { newId } from '../pen/ink'

/*
 * Opens a notebook in Google Colab, in the account of the person. Colab only opens files that are in Google Drive, so
 * the way is: sign in at Google, public/colab.js puts a copy into the Drive of the person, and goes on to Colab.
 * akademiq may only see files that it made there itself. The permission goes to that page alone and is never stored or sent to our server.
 */
/** The public id of akademiq at Google. Without it the file is saved, and the person uploads it in Colab. */
const CLIENT: string = import.meta.env?.VITE_GOOGLE_CLIENT_ID ?? ''
export const direct = !!CLIENT
export const COLAB = 'https://colab.research.google.com/'

export const signInUrl = (client: string, origin: string, state: string) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: client, redirect_uri: `${origin}/colab`, response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', state })
/** Has to be called right from a click, or the browser blocks the window. false: it was blocked. */
export async function openInColab(name: string, notebook: string): Promise<boolean> {
  const state = `${newId()}${newId()}`
  const win = window.open(signInUrl(CLIENT, location.origin, state), '_blank')
  if (!win) return false
  // The page that comes back from Google waits for it. Older ones were given up.
  const store = await caches.open('akademiq-colab')
  for (const k of await store.keys()) if (Date.now() - Number((await store.match(k))?.headers.get('X-At')) > 3_600_000) await store.delete(k)
  await store.put(`/colab-file/${state}`, new Response(notebook, { headers: { 'X-At': String(Date.now()), 'X-Name': encodeURIComponent(name) } }))
  return true
}
