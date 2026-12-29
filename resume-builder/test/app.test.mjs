import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import { createApp } from '../app.mjs';
import { ResumeBuildError } from '../compile.mjs';
import { SAMPLE } from './sample.mjs';

async function withServer(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('health reports the builder service and its compiler', async () => {
  const app = createApp({ compilerCheck: async () => 'tectonic' });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      service: 'resume-builder',
      compiler: 'tectonic',
    });
  });
});

test('health reports not ready when no LaTeX compiler exists', async () => {
  const app = createApp({ compilerCheck: async () => null });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      ok: false,
      service: 'resume-builder',
      compiler: null,
    });
  });
});

test('POST /build renders the shared schema and returns PDF bytes', async () => {
  let rendered = '';
  const app = createApp({
    compile: async (source) => {
      rendered = source;
      return Buffer.from('%PDF-1.4\nfake builder pdf');
    },
  });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(SAMPLE),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/pdf/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  });
  assert.ok(rendered.includes('\\section*{Education}'));
  assert.ok(rendered.includes('\\href{https://github.com/SteveRogersBD/TruHack2026}{Code}'));
  assert.ok(!rendered.includes('%%RESUME_SECTIONS%%'));
});

test('POST /render returns the fixed-template LaTeX source', async () => {
  const app = createApp({
    compile: async () => {
      throw new Error('render must not compile');
    },
  });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(SAMPLE),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { latex } = await response.json();
    assert.ok(latex.includes('\\textbf{Aniruddha Biswas Atanu}'));
    assert.ok(latex.includes('\\section*{Professional Experience}'));
    assert.ok(!latex.includes('%%RESUME_SECTIONS%%'));
  });
});

test('POST /build rejects invalid resume data without compiling', async () => {
  let called = false;
  const app = createApp({
    compile: async () => {
      called = true;
      return Buffer.from('%PDF-1.4');
    },
  });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sections: [] }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /no section rows/);
  });
  assert.equal(called, false);
});

test('POST /build returns compile errors as JSON', async () => {
  const app = createApp({
    compile: async () => {
      throw new ResumeBuildError('LaTeX produced no PDF.', 422);
    },
  });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(SAMPLE),
    });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'LaTeX produced no PDF.' });
  });
});

test('malformed JSON and unknown routes return JSON errors', async () => {
  await withServer(createApp(), async (base) => {
    const malformed = await fetch(`${base}/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    });
    assert.equal(malformed.status, 400);
    assert.match((await malformed.json()).error, /valid JSON/);

    const missing = await fetch(`${base}/missing`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'Not found.' });
  });
});
