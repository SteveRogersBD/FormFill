import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const run = promisify(execFile);
const maxPdfBytes = 5 * 1024 * 1024;

export async function compile(source) {
  const directory = await mkdtemp('/tmp/resume-');
  try {
    await writeFile(join(directory, 'resume.tex'), source, 'utf8');
    await run('pdflatex', [
      '-no-shell-escape', '-no-mktex=tex', '-no-mktex=tfm', '-no-mktex=pk',
      '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', 'resume.tex',
    ], {
      cwd: directory,
      env: { PATH: '/usr/bin:/bin', HOME: directory, TMPDIR: directory, openin_any: 'p', openout_any: 'p' },
      timeout: 10000,
      killSignal: 'SIGKILL',
      maxBuffer: 128 * 1024,
    });
    const output = join(directory, 'resume.pdf');
    const file = await stat(output);
    if (file.size > maxPdfBytes) throw new Error('The compiled PDF exceeds 5 MB.');
    return await readFile(output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Only the authenticated document service can reach this socket. The worker
// receives source text and has no credentials or network connection.
const socket = '/run/latex/compiler.sock';
await rm(socket, { force: true });
let active = 0;
createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(204).end();
    return;
  }
  if (req.method !== 'POST' || req.url !== '/compile') {
    res.writeHead(404).end();
    return;
  }
  if (active >= 2) {
    res.writeHead(429).end('The LaTeX compiler is busy. Try Recompile in a moment.');
    return;
  }

  active++;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 400_000) {
        res.writeHead(413).end('The LaTeX source is too long.');
        return;
      }
      chunks.push(chunk);
    }
    const pdf = await compile(Buffer.concat(chunks).toString('utf8'));
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length });
    res.end(pdf);
  } catch (reason) {
    const detail = [reason.stdout, reason.stderr].filter(Boolean).join('\n').split('\n')
      .map((line) => line.trim()).find((line) => /^(?:\.\/)?resume\.tex:\d+:|^!/.test(line));
    const message = reason.killed
      ? 'Compilation exceeded the time or output limit.'
      : detail?.slice(0, 280) || 'LaTeX produced no PDF. Check the document and required packages.';
    res.writeHead(422, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
  } finally {
    active--;
  }
}).listen(socket);
