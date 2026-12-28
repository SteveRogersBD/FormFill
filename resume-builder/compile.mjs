import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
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

function compilerArgs(compiler, directory, sourcePath) {
  if (isTectonic(compiler)) return ['--outdir', directory, sourcePath];
  return [
    '-no-shell-escape',
    '-no-mktex=tex',
    '-no-mktex=tfm',
    '-no-mktex=pk',
    '-interaction=nonstopmode',
    '-halt-on-error',
    '-file-line-error',
    'resume.tex',
  ];
}

function compileMessage(reason) {
  const output = [reason.stdout, reason.stderr].filter(Boolean).join('\n');
  const line = output
    .split('\n')
    .map((item) => item.trim())
    .find((item) => /^(?:\.\/)?resume\.tex:\d+:|^!|^error:/.test(item));
  return line?.slice(0, 280) || 'LaTeX could not build the PDF. Check the resume text.';
}

export async function compilePdf(source, options = {}) {
  const compiler = options.compiler ?? (await findCompiler(options.env));
  if (!compiler) {
    throw new ResumeBuildError(
      'No LaTeX compiler is installed. Set LATEX_BIN to pdflatex or tectonic.',
      503,
    );
  }
  const timeout = options.timeoutMs ?? Number(process.env.LATEX_TIMEOUT_MS || 30000);
  const directory = await mkdtemp(join(tmpdir(), 'applyai-resume-'));
  try {
    const sourcePath = join(directory, 'resume.tex');
    await writeFile(sourcePath, source, 'utf8');
    try {
      await run(compiler, compilerArgs(compiler, directory, sourcePath), {
        cwd: directory,
        env: { ...process.env, openin_any: 'p', openout_any: 'p' },
        timeout,
        killSignal: 'SIGKILL',
        maxBuffer: 128 * 1024,
      });
    } catch (reason) {
      if (reason.code === 'ENOENT') {
        throw new ResumeBuildError(
          'The LaTeX compiler is not installed. Set LATEX_BIN to pdflatex or tectonic.',
          503,
        );
      }
      if (reason.killed || reason.signal) {
        throw new ResumeBuildError(
          'LaTeX compilation took too long. Shorten the resume or retry.',
          422,
        );
      }
      throw new ResumeBuildError(compileMessage(reason), 422);
    }
    const output = join(directory, 'resume.pdf');
    let file;
    try {
      file = await stat(output);
    } catch {
      throw new ResumeBuildError(
        'LaTeX produced no PDF. Check the resume text and template.',
        422,
      );
    }
    if (file.size > MAX_PDF_BYTES) {
      throw new ResumeBuildError('The compiled PDF exceeds 5 MB.', 413);
    }
    const pdf = await readFile(output);
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new ResumeBuildError('LaTeX did not return a PDF.', 422);
    }
    return pdf;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
