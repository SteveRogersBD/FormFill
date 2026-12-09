import { request } from 'node:http';

export function compileLatex(source) {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath: '/run/latex/compiler.sock',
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
    req.on('error', () => reject(Object.assign(new Error('The LaTeX compiler is unavailable. Try Recompile in a moment.'), { status: 503 })));
    req.end(source, 'utf8');
  });
}
