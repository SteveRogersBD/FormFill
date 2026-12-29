import express from 'express';

import { ResumeBuildError, compilePdf, findCompiler } from './compile.mjs';
import { renderLatex } from './render.mjs';
import { ResumeValidationError } from './schema.mjs';

export function createApp({
  compile = compilePdf,
  compilerCheck = findCompiler,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '500kb' }));

  app.get('/health', async (_req, res) => {
    const compiler = await compilerCheck();
    const ok = Boolean(compiler);
    res.status(ok ? 200 : 503).json({
      ok,
      service: 'resume-builder',
      compiler,
    });
  });

  app.post('/build', async (req, res, next) => {
    try {
      const source = renderLatex(req.body);
      const pdf = await compile(source);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdf.length),
        'Cache-Control': 'no-store',
      });
      res.send(pdf);
    } catch (error) {
      next(error);
    }
  });

  app.post('/render', (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json({ latex: renderLatex(req.body) });
    } catch (error) {
      next(error);
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    let status = error.status ?? 500;
    let message = error.message;
    if (error.type === 'entity.too.large') {
      status = 413;
      message = 'The resume request is too large.';
    } else if (error.type === 'entity.parse.failed') {
      status = 400;
      message = 'Send a valid JSON resume.';
    } else if (!(error instanceof ResumeValidationError) && !(error instanceof ResumeBuildError) && !error.status) {
      message = 'The resume builder could not complete this request.';
    }
    res.status(status).json({ error: message });
  });

  return app;
}
