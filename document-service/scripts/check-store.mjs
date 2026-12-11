// Checks the document service store without changing user data.
// It proves the Supabase REST and Storage connection, then removes its own
// temporary object. Run it on the host or inside the container:
//   node document-service/scripts/check-store.mjs
import { randomUUID } from 'node:crypto';
import { authUser, BUCKET, getObject, putObject, removeObjects, select } from '../supabase.mjs';

const results = [];
function report(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}

const topic = randomUUID();
try {
  report('Supabase REST reachable', Array.isArray(await select('document_versions', { select: 'id', limit: 1 })));
} catch (reason) {
  report('Supabase REST reachable', false, reason.message);
}

try {
  await select('office_sessions', { select: 'id', limit: 1 });
  report('office_sessions table ready', true);
} catch (reason) {
  report('office_sessions table ready', false, `${reason.message} Apply backend/migrations/012_office_sessions.sql.`);
}

const path = `check/${topic}/probe.docx`;
try {
  await putObject(path, Buffer.from('probe'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const bytes = await getObject(path);
  report(`Storage bucket "${BUCKET}" usable`, bytes.toString() === 'probe');
} catch (reason) {
  report(`Storage bucket "${BUCKET}" usable`, false, reason.message);
} finally {
  await removeObjects([path]).catch(() => {});
}

try {
  await authUser('not-a-real-token');
  report('Rejects an invalid access token', false, 'It accepted the token.');
} catch (reason) {
  report('Rejects an invalid access token', reason.status === 401, `status ${reason.status}`);
}

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} check(s) failed.` : `All ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
