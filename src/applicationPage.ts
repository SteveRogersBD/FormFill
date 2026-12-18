import type { DetectedField } from './fields';
import { applySavedJob, isSavedJobAuthoritative, resolveSavedJob } from './savedJobs';

export type ApplicationPlatform = 'greenhouse' | 'standard';

export interface ApplicationScan {
  fields: DetectedField[];
  title: string;
  url: string;
  platform: ApplicationPlatform;
  company: string;
  role: string;
  applicationFrameOrigins?: string[];
  description?: string;
  jobUrl?: string;
  contextWarning?: string;
  tabId?: number;
  captures?: { frameId: number; text: string; fields: (DetectedField & { context: string; contextId?: string })[] }[];
}

function greenhousePostingUrl(applicationUrl: string): URL | undefined {
  const url = new URL(applicationUrl);
  if (!isGreenhouseHost(url.hostname) || url.pathname.replace(/\/$/, '') !== '/embed/job_app') return undefined;
  const board = url.searchParams.get('for') ?? '';
  const job = url.searchParams.get('token') ?? '';
  if (!/^[a-z\d_-]+$/i.test(board) || !/^\d+$/.test(job)) return undefined;
  return new URL(`/${board}/jobs/${job}`, url.origin);
}

export async function completeJobContext(scan: ApplicationScan, uid?: string, tabId = scan.tabId): Promise<ApplicationScan> {
  const saved = uid
    ? await resolveSavedJob(uid, { url: scan.url, company: scan.company, role: scan.role || scan.title }, tabId).catch(() => undefined)
    : undefined;
  // The JobRight posting is the source of truth for its jobs: an explicit
  // choice, the employer tab opened by Apply, a URL match, or a company and
  // role match. Role-only, company-only, and recent matches only fill missing
  // text, so a page's own or linked description still wins for other sources.
  if (saved && isSavedJobAuthoritative(saved.match)) return applySavedJob(scan, saved.job);
  if (scan.description?.trim()) return scan;
  const missing = { ...scan, contextWarning: 'The full job description was not found. Profile-based answers can proceed; company-specific details are limited.' };
  const fallback = (result: ApplicationScan) => (saved ? applySavedJob(result, saved.job) : result);
  const url = scan.jobUrl ? new URL(scan.jobUrl, scan.url) : greenhousePostingUrl(scan.url);
  if (!url) return fallback(missing);
  // Site access is already granted for the application. Never follow a link to
  // an unrelated origin or include user cookies in the extension request.
  if (url.origin !== new URL(scan.url).origin || !/^https?:$/.test(url.protocol)) return fallback(missing);
  try {
    const response = await fetch(url.href, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return fallback(missing);
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    let description = doc.querySelector('.ashby-job-posting-description, .job__description, #content .content, [data-job-description], .posting-description, [itemprop="description"]')?.textContent?.trim() ?? '';
    if (!description) {
      const queue: unknown[] = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((script) => { try { return [JSON.parse(script.textContent ?? '')]; } catch { return []; } });
      while (queue.length) {
        const item = queue.shift();
        if (Array.isArray(item)) { queue.push(...item); continue; }
        if (!item || typeof item !== 'object') continue;
        const object = item as Record<string, unknown>;
        if ([object['@type']].flat().includes('JobPosting') && typeof object.description === 'string') {
          description = new DOMParser().parseFromString(object.description, 'text/html').body.textContent?.trim() ?? '';
          break;
        }
        if (object['@graph']) queue.push(object['@graph']);
      }
    }
    return description ? { ...scan, description, contextWarning: undefined } : fallback(missing);
  } catch { return fallback(missing); }
}

export async function scanFrame(tabId: number, frameId: number, capture = false, scout: boolean | 'missing' = true): Promise<ApplicationScan> {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_SCAN_FIELDS', capture, scout }, { frameId }) as ApplicationScan;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_SCAN_FIELDS', capture, scout }, { frameId }) as ApplicationScan;
  }
}

type ScanAttempt = { scan: ApplicationScan } | { permissionOrigin: string };

async function injectApplicationFrames(tabId: number): Promise<number[]> {
  const injections = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
  return [...new Set(injections.map((injection) => injection.frameId))];
}

export async function scanActivePage(tabId: number, capture = true, scout: boolean | 'missing' = true): Promise<ScanAttempt> {
  const topScan = await scanFrame(tabId, 0, capture, scout);
  for (const origin of topScan.applicationFrameOrigins ?? []) {
    if (!await chrome.permissions.contains({ origins: [hostPermissionPattern(origin)] })) return { permissionOrigin: origin };
  }

  const frameIds = await injectApplicationFrames(tabId);
  const otherScans = await Promise.all(frameIds.filter((frameId) => frameId !== 0).map(async (frameId) => ({
    frameId,
    scan: await chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_SCAN_FIELDS', capture, scout }, { frameId }) as ApplicationScan,
  })));
  const frameScans = [{ frameId: 0, scan: topScan }, ...otherScans];
  const primary = frameScans.find((frame) => frame.frameId === 0)?.scan ?? topScan;
  const applicationFrame = frameScans.find((frame) => frame.frameId !== 0 && frame.scan.fields.length > 0);
  const fields = frameScans.flatMap(({ frameId, scan }) => scan.fields.map((field) => ({
    ...field,
    id: `frame-${frameId}-${field.id}`,
    frameId,
    frameFieldId: field.id,
  })));
  return {
    scan: {
      ...primary,
      fields,
      captures: frameScans.flatMap(({ frameId, scan }) => (scan.captures ?? []).map((capture) => ({ ...capture, frameId }))),
      platform: applicationFrame?.scan.platform ?? primary.platform,
      company: applicationFrame?.scan.company || primary.company,
      role: applicationFrame?.scan.role || primary.role,
      description: applicationFrame?.scan.description || primary.description,
      jobUrl: applicationFrame?.scan.jobUrl || primary.jobUrl,
      tabId,
    },
  };
}

export async function readApplicationJob(tabId: number, url: string, uid?: string): Promise<{ company: string; role: string; description: string }> {
  const changed = 'The job page changed. Reopen the editor on the intended application.';
  if ((await chrome.tabs.get(tabId)).url !== url) throw new Error(changed);
  const readFrame = async (frameId: number) => await chrome.tabs.sendMessage(tabId, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId }) as ApplicationScan;
  const main = await readFrame(0).catch(async () => {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] });
    return readFrame(0);
  });
  if (main.url !== url) throw new Error(changed);
  let job = await completeJobContext(main, uid, tabId);
  if (!job.description?.trim()) {
    // Use job details from frames Chrome already allows us to read.
    const frames = await injectApplicationFrames(tabId).catch(() => []);
    const results = await Promise.allSettled(frames.filter((id) => id !== 0).map(async (id) => completeJobContext(await readFrame(id), uid, tabId)));
    const match = results.find((result) => result.status === 'fulfilled' && result.value.description?.trim());
    if (match?.status === 'fulfilled') job = match.value;
  }
  if ((await chrome.tabs.get(tabId)).url !== url) throw new Error(changed);
  return { company: job.company || main.company, role: job.role || main.role, description: job.description ?? '' };
}

export function isGreenhouseHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'boards.greenhouse.io'
    || host.endsWith('.boards.greenhouse.io')
    || host === 'job-boards.greenhouse.io'
    || host.endsWith('.job-boards.greenhouse.io');
}

export function hostPermissionPattern(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS pages can be scanned.');
  return `${url.protocol}//${url.hostname}/*`;
}

export function inferApplicationContext(hostname: string, title: string, heading = '') {
  const greenhouse = isGreenhouseHost(hostname);
  const cleanTitle = title.trim().replace(/\s*[|–—-]\s*greenhouse\s*$/i, '');
  const jobTitle = cleanTitle.match(/^(?:job application|application|apply)(?: for)?\s+(.+?)\s+at\s+(.+)$/i);

  return {
    platform: greenhouse ? 'greenhouse' as const : 'standard' as const,
    company: greenhouse ? jobTitle?.[2]?.trim() ?? '' : '',
    role: jobTitle?.[1]?.trim() || heading.trim() || cleanTitle,
  };
}
