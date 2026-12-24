// Google sends the person back to this page, see src/lib/colab.ts. It saves the notebook in their Drive and goes on to Colab.
(async function () {
  var got = new URLSearchParams(location.hash.slice(1)), state = got.get('state') || '', token = got.get('access_token')
  // The permission must not stay in the address or the history.
  history.replaceState(null, '', location.pathname)
  function stop(why) { document.getElementById('title').textContent = 'This did not work'; document.getElementById('text').textContent = why + ' You can close this window. “Save file” in akademiq also works: upload that file in Colab.' }
  try {
    if (!/^[\w-]{8,}$/.test(state)) return stop('This page is only used on the way to Colab.')
    var store = await caches.open('akademiq-colab'), key = '/colab-file/' + state, file
    for (var i = 0; i < 20 && !(file = await store.match(key)); i++) await new Promise(function (r) { setTimeout(r, 250) })
    if (!file) return stop('The notebook was not found. Please press “Open in Colab” again.')
    await store.delete(key)
    if (!token) return stop('Google did not give permission to save the notebook.')
    if (!/drive\.file/.test(got.get('scope') || '')) return stop('Colab only opens files from Google Drive, so the box for Drive has to be ticked at Google.')
    var mark = 'akademiq' + state, body = new Blob(['--' + mark + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: decodeURIComponent(file.headers.get('X-Name')), mimeType: 'application/vnd.google.colaboratory' }) + '\r\n--' + mark + '\r\nContent-Type: application/json\r\n\r\n', await file.blob(), '\r\n--' + mark + '--'])
    var res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'multipart/related; boundary=' + mark }, body: body })
    if (!res.ok) return stop(res.status === 403 ? 'Google Drive did not take the notebook. It may be full.' : 'Google Drive did not take the notebook (' + res.status + ').')
    // With several Google accounts in one browser, Colab has to open the same one.
    var user = got.get('authuser')
    location.replace('https://colab.research.google.com/drive/' + encodeURIComponent((await res.json()).id) + (/^\d+$/.test(user || '') ? '?authuser=' + user : ''))
  } catch (e) { stop('Google Drive could not be reached.') }
})()
