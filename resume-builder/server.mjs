import { createApp } from './app.mjs';

const port = Number(process.env.PORT || 8092);
const host = (process.env.HOST || '127.0.0.1').trim();

const server = createApp().listen(port, host, () => {
  console.log(JSON.stringify({ event: 'resume_builder_started', host, port }));
});

function shutdown(signal) {
  console.log(JSON.stringify({ event: 'resume_builder_stopping', signal }));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
