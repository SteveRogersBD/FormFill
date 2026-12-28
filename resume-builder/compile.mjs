import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const MAX_PDF_BYTES = 5 * 1024 * 1024;

export class ResumeBuildError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = 'ResumeBuildError';
    this.status = status;
  }
}

export function isTectonic(compiler) {
  return basename(String(compiler)).toLowerCase().includes('tectonic');
}

async function compilerWorks(compiler) {
  try {
    await run(compiler, ['--version'], { timeout: 5000, maxBuffer: 64 * 1024 });
    return true;
  } catch {
    return false;
  }
}

export async function findCompiler(env = process.env) {
  const configured = (env.LATEX_BIN ?? '').trim();
  const candidates = configured ? [configured] : ['pdflatex', 'tectonic'];
  for (const candidate of candidates) {
    if (await compilerWorks(candidate)) return candidate;
  }
  return null;
}
