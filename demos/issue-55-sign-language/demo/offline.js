// Offline use. Saving downloads the demo's files into a new copy, which replaces the
// old one only once every file has arrived. Once saved, sw.js serves the copy.
// "Check for updates" compares the server's files with the saved ones. Needs https
// (or localhost).
{
  const FILES = ['index.xhtml', 'style.css', 'player.js', 'offline.js', 'sync.vtt', 'signing.mp4'];
  // The same names as in sw.js. Each copy is kept apart by this folder's URL.
  const ROOT = new URL('.', location.href).href;
  const META = `offline ${ROOT}`;
  const SNAPSHOT = new URL('offline-snapshot', ROOT).href;
  const NETWORK = { 'X-Offline-Network': '1' };   // to the network, past the saved copy

  const section = document.getElementById('offline');
  const status = document.getElementById('offline-status');
  const storage = document.getElementById('offline-storage');
  const progress = document.getElementById('offline-progress');
  const progressLabel = section.querySelector('label[for="offline-progress"]');
  const buttons = Object.fromEntries(
    [...section.querySelectorAll('button[data-action]')].map((b) => [b.dataset.action, b]));
  const confirmation = document.getElementById('offline-confirmation');

  let snapshot = null;     // the saved copy: { cache, savedAt, bytes, files }
  let saving = null;       // the AbortController of a save in progress
  let updateFound = false;

  const report = (message) => { status.textContent = message; };
  const size = (bytes) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} kB`;
  const url = (href) => new URL(href, ROOT).href;

  async function readSnapshot() {
    return (await (await caches.open(META)).match(SNAPSHOT))?.json() ?? null;
  }

  // Show the controls for the state we're in.
  function render() {
    const busy = Boolean(saving);
    buttons.save.hidden = busy || (snapshot && !updateFound);
    buttons.save.textContent = snapshot ? 'Download the update' : 'Save for offline use';
    buttons.cancel.hidden = !busy;
    buttons.check.hidden = busy || !snapshot;
    buttons.remove.hidden = busy || !snapshot;
    progress.hidden = progressLabel.hidden = !busy;
  }

  // How much the site uses, how much may be free, and whether the browser may clear it.
  async function showStorage() {
    try {
      const { usage, quota } = await navigator.storage.estimate();
      const persisted = await navigator.storage.persisted?.();
      storage.textContent = `This website uses about ${size(usage)}; up to ${size(quota - usage)} may be available.`
        + (persisted ? '' : ' Your browser may remove the offline copy to free storage.');
    } catch {
      storage.textContent = '';
    }
  }

  // Each file's size and validators, from the server.
  async function probe(signal) {
    return Promise.all(FILES.map(async (href) => {
      const response = await fetch(url(href), { method: 'HEAD', headers: NETWORK, cache: 'no-store', signal });
      if (!response.ok) throw new Error(`${href} isn't available (${response.status}).`);
      return {
        href,
        bytes: Number(response.headers.get('Content-Length')) || null,
        etag: response.headers.get('ETag'),
        lastModified: response.headers.get('Last-Modified'),
      };
    }));
  }

  async function save() {
    saving = new AbortController();
    const { signal } = saving;
    const cache = `offline ${ROOT} ${Date.now()}`;
    render();
    try {
      try { await navigator.storage.persist?.(); } catch { /* the browser decides */ }
      await navigator.serviceWorker.register('sw.js');
      report('Saving… Keep this page open.');
      progress.max = FILES.length;
      progress.value = 0;
      const copy = await caches.open(cache);
      const files = [];
      for (const href of FILES) {
        const response = await fetch(url(href), { headers: NETWORK, cache: 'no-store', signal });
        if (response.status !== 200 || response.type !== 'basic') {
          throw new Error(`${href} didn't download (${response.status}).`);
        }
        const body = await response.blob();
        await copy.put(url(href), new Response(body, { headers: response.headers }));
        files.push({ href, bytes: body.size, etag: response.headers.get('ETag'),
          lastModified: response.headers.get('Last-Modified') });
        progress.value = files.length;
      }
      // Every file is here: make this the working copy, then drop the old one.
      const old = snapshot?.cache;
      snapshot = { cache, savedAt: new Date().toISOString(), bytes: files.reduce((n, f) => n + f.bytes, 0), files };
      await (await caches.open(META)).put(SNAPSHOT, new Response(JSON.stringify(snapshot)));
      if (old) await caches.delete(old);
      report(old ? 'Updated. Reload the page to see the new version.'
        : `Saved (${size(snapshot.bytes)}). This page now works without a connection.`);
      updateFound = false;
    } catch (error) {
      await caches.delete(cache);
      report(error.name === 'AbortError' ? 'Download canceled. Nothing was changed.'
        : `Couldn't save it: ${error.message}`);
    } finally {
      saving = null;
      render();
      showStorage();
    }
  }

  // Compare the server's files with the saved ones.
  async function check() {
    report('Checking for updates…');
    try {
      const current = await probe();
      const changed = current.filter((file) => {
        const saved = snapshot.files.find((f) => f.href === file.href);
        if (!saved) return true;
        if (file.etag && saved.etag) return file.etag !== saved.etag;
        if (file.lastModified && saved.lastModified) return file.lastModified !== saved.lastModified;
        return true;   // nothing to compare by, so assume it may have changed
      });
      updateFound = changed.length > 0;
      report(updateFound
        ? `An update is available (${changed.length === 1 ? '1 file has' : `${changed.length} files have`} changed).`
        : 'The offline copy is up to date.');
    } catch {
      report("Couldn't check for updates. The server can't be reached.");
    }
    render();
  }

  async function remove() {
    await caches.delete(snapshot.cache);
    await caches.delete(META);
    const registration = await navigator.serviceWorker.getRegistration(ROOT);
    if (registration) await registration.unregister();
    snapshot = null;
    updateFound = false;
    confirmation.hidden = true;
    render();
    report('Offline copy removed.');
    buttons.save.focus();
    showDownloadSize();
    showStorage();
  }

  async function showDownloadSize() {
    try {
      const files = await probe();
      const known = files.every((f) => f.bytes);
      report(`Download size: ${known ? '' : 'at least '}${size(files.reduce((n, f) => n + (f.bytes || 0), 0))}.`);
    } catch {
      report('');
    }
  }

  async function start() {
    section.hidden = false;
    snapshot = await readSnapshot();
    render();
    if (snapshot) {
      // Keep the service worker that serves the copy, in case it's gone.
      navigator.serviceWorker.register('sw.js').catch(() => {});
      report(`Saved for offline use on ${new Date(snapshot.savedAt).toLocaleDateString()} (${size(snapshot.bytes)}).`);
    } else {
      showDownloadSize();
    }
    showStorage();
  }

  buttons.save.addEventListener('click', save);
  buttons.cancel.addEventListener('click', () => saving?.abort());
  buttons.check.addEventListener('click', check);
  buttons.remove.addEventListener('click', () => {
    confirmation.hidden = false;
    confirmation.querySelector('[data-answer="no"]').focus();
  });
  confirmation.querySelector('[data-answer="no"]').addEventListener('click', () => {
    confirmation.hidden = true;
    buttons.remove.focus();
  });
  confirmation.querySelector('[data-answer="yes"]').addEventListener('click', remove);

  if ('serviceWorker' in navigator && 'caches' in window && isSecureContext) {
    start().catch(() => { section.hidden = true; });   // e.g. the browser blocks storage
  }
}
