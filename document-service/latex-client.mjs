import { request } from 'node:http';

const socketPath = '/run/latex/compiler.sock';

export function latexReady() {
  return new Promise((resolve) => {
    const req = request({ socketPath, path: '/health', signal: AbortSignal.timeout(1000) }, (res) => {
      res.resume();
      resolve(res.statusCode === 204);
    });
    req.on('error', () => resolve(false));
    req.end();
  });
}

export function compileLatex(source) {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      path: '/compile',
      method: 'POST',
      headers: { 'Content-Length': Buffer.byteLength(source) },
      signal: AbortSignal.timeout(15000),
    }, async (res) => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        if (res.statusCode !== 200) {
          throw Object.assign(new Error(body.toString('utf8')), { status: res.statusCode });
        }
        resolve(body);
      } catch (reason) {
        reject(reason);
      }
    });
    req.on('error', (reason) => {
      const timeout = reason.code === 'ABORT_ERR';
      const message = timeout
        ? 'LaTeX took too long to compile. Try Recompile.'
        : 'The LaTeX compiler is unavailable. Check that the document service and LaTeX worker are running, then try Recompile.';
      reject(Object.assign(new Error(message), { status: timeout ? 504 : 503 }));
    });
    req.end(source, 'utf8');
  });
}
