(() => {
  const parameters = new URLSearchParams(location.search);
  const channel = parameters.get('channel');
  const parentOrigin = parameters.get('parent');
  if (!/^[a-f0-9-]{36}$/.test(channel ?? '') || !(/^chrome-extension:\/\/[a-p]{32}$/.test(parentOrigin ?? '') || parentOrigin === 'http://localhost:5180')) return;
  const status = document.getElementById('status');
  const emit = (kind, data = {}) => window.parent.postMessage({ type: 'APPLYAI_DOCX', channel, kind, ...data }, parentOrigin);
  let editor; let pending; let initialized = false;
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== parentOrigin || event.data?.type !== 'APPLYAI_DOCX' || event.data.channel !== channel) return;
    if (event.data.kind === 'init') {
      if (initialized) return;
      initialized = true;
      try {
        document.getElementById('mount').innerHTML = '<div id="editor"></div>';
        editor = new DocsAPI.DocEditor('editor', { ...event.data.config, events: {
          onDocumentReady: () => { status.hidden = true; emit('loaded'); },
          onDocumentStateChange: (change) => { if (change.data) emit('changed'); },
          onDownloadAs: (result) => {
            if (!pending) {
              // Support ONLYOFFICE's own File > Download controls too.
              const url = new URL(result.data.url, location.origin);
              if (url.origin !== location.origin || !/^\/(?:[\w.-]+\/)?cache\/files\//.test(url.pathname)) return;
              const link = document.createElement('a'); link.href = url.href;
              link.download = 'Resume.' + (result.data.fileType === 'pdf' ? 'pdf' : 'docx'); link.click();
              return;
            }
            emit('exported', { requestId: pending, url: result.data.url, editorKey: event.data.config.document.key }); pending = null;
          },
          onError: (result) => { status.textContent = 'The document editor reported an error. Reopen this draft to retry.'; status.hidden = false; emit('error', { code: result.data?.errorCode }); },
        } });
      } catch { status.textContent = 'The document editor could not start. Reopen this draft to retry.'; emit('error'); }
    } else if (event.data.kind === 'export' && editor && !pending) {
      pending = event.data.requestId;
      try { editor.downloadAs('docx'); } catch { emit('error', { requestId: pending }); pending = null; }
    }
  });
  emit('hello');
})();
