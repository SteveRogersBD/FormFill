import type { SavedJob } from './savedJobs';

export const SAVED_JOB_DESCRIPTION_LIMIT = 35_000;
export const APPLY_WATCH_TTL_MS = 20_000;
const JOB_PATH = /^\/jobs\/info\/([^/?#]+)\/?$/;

export function isJobrightHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'jobright.ai' || host === 'www.jobright.ai';
}

export function jobrightJobId(url: string): string {
  try {
    const parsed = new URL(url);
    if (!isJobrightHost(parsed.hostname)) return '';
    const match = parsed.pathname.match(JOB_PATH);
    return match ? decodeURIComponent(match[1]) : '';
  } catch {
    return '';
  }
}

export function isJobrightJobUrl(url: string): boolean {
  return Boolean(jobrightJobId(url));
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const blockTags = new Set(['br', 'p', 'div', 'section', 'article', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'tr']);

// Keep headings, paragraphs and bullet rows on separate lines so the AI reads
// the posting the way the applicant sees it.
export function htmlToJobText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines: string[] = [];
  let buffer = '';
  const flush = (prefix = '') => {
    const text = cleanText(buffer);
    if (text) lines.push(`${prefix}${text}`);
    buffer = '';
  };
  const walk = (node: Node, prefix: string) => {
    if (node.nodeType === 3) { buffer += node.textContent ?? ''; return; }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === 'br') { flush(prefix); return; }
    if (!blockTags.has(tag)) {
      for (const child of element.childNodes) walk(child, prefix);
      return;
    }
    flush(prefix);
    const childPrefix = tag === 'li' ? '- ' : '';
    const nested = [...element.children].some((child) => blockTags.has(child.tagName.toLowerCase()));
    if (!nested) { buffer += element.textContent ?? ''; flush(childPrefix); return; }
    for (const child of element.childNodes) walk(child, childPrefix);
    flush(childPrefix);
  };
  for (const child of doc.body.childNodes) walk(child, '');
  flush();
  return lines.join('\n');
}

interface JsonObject {
  [key: string]: unknown;
}

function asObject(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
}

function asText(value: unknown): string {
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'number') return String(value);
  return '';
}

function jobPostingFromDocument(doc: Document): JsonObject | undefined {
  const queue: unknown[] = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((script) => {
    try { return [JSON.parse(script.textContent ?? '')]; } catch { return []; }
  });
  while (queue.length) {
    const item = queue.shift();
    if (Array.isArray(item)) { queue.push(...item); continue; }
    const object = asObject(item);
    if (!object) continue;
    if ([object['@type']].flat().includes('JobPosting')) return object;
    if (object['@graph']) queue.push(object['@graph']);
  }
  return undefined;
}

function postingLocation(value: unknown): string {
  const locations = (Array.isArray(value) ? value : [value]).flatMap((item) => {
    const address = asObject(asObject(item)?.address);
    if (!address) return [];
    const line = [asText(address.addressLocality), asText(address.addressRegion), asText(address.addressCountry)].filter(Boolean).join(', ');
    return line ? [line] : [];
  });
  return [...new Set(locations)].join(' / ');
}

function employmentTypeText(value: unknown): string {
  return (Array.isArray(value) ? value : [value]).map(asText).filter(Boolean).map((item) => {
    const words = item.toLowerCase().replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }).join(', ');
}

const CURRENCY_SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', CAD: 'CA$', AUD: 'A$', INR: '₹' };
const PAY_PERIODS: Record<string, string> = { HOUR: 'hr', DAY: 'day', WEEK: 'wk', MONTH: 'mo', YEAR: 'yr' };

function salaryText(value: unknown): string {
  const salary = asObject(value);
  if (!salary) return '';
  const amount = asObject(salary.value) ?? {};
  const currency = asText(salary.currency).toUpperCase();
  const symbol = CURRENCY_SYMBOLS[currency] ?? (currency ? `${currency} ` : '');
  const format = (item: unknown) => {
    const number = typeof item === 'number' ? item.toLocaleString('en-US', { maximumFractionDigits: 2 }) : asText(item);
    return number ? `${symbol}${number}` : '';
  };
  const low = format(amount.minValue ?? amount.value);
  const high = format(amount.maxValue ?? amount.value);
  if (!low && !high) return '';
  const range = low && high && low !== high ? `${low}–${high}` : low || high;
  const period = PAY_PERIODS[asText(amount.unitText).toUpperCase()];
  return period ? `${range}/${period}` : range;
}

const SIDEBAR_NOISE = /^(?:boost your interview chances|h1b sponsorship|h1b sponsor likely|funding|leadership team|recent news|apply with autofill|optimize my resume|draft message to connect|join now|apply now|apply on employer site)$/i;

function mainContentRoot(doc: Document): Element {
  return doc.querySelector('[id^="overview-"], [class*="jobIntroduction"]') ?? doc.body;
}

function domDescription(doc: Document): string {
  const root = mainContentRoot(doc);
  const lines: string[] = [];
  const intro = root.querySelector('[class*="jobIntroduction"]');
  if (intro) {
    const summary = [...intro.querySelectorAll('div')].find((element) => element.querySelector('strong')
      && !element.querySelector('div, section, h1, h2, ul, ol'))?.textContent;
    if (summary) lines.push(cleanText(summary));
  }
  for (const section of root.querySelectorAll('section')) {
    const heading = cleanText(section.querySelector('h2, h3')?.textContent ?? '');
    if (!heading || SIDEBAR_NOISE.test(heading)) continue;
    const rows = [...section.querySelectorAll('[class*="listText"], li, p')]
      .filter((element, _index, all) => !all.some((other) => other !== element && element.contains(other)));
    const sectionLines = rows.map((row) => {
      const text = cleanText(row.textContent ?? '');
      if (!text || SIDEBAR_NOISE.test(text)) return '';
      return row.matches('li, [class*="listText"]') ? `- ${text}` : text;
    }).filter(Boolean);
    if (sectionLines.length) lines.push(heading, ...sectionLines);
  }
  return lines.join('\n');
}

function domJobDetails(doc: Document) {
  const root = mainContentRoot(doc);
  return {
    role: cleanText(root.querySelector('h1')?.textContent ?? ''),
    company: cleanText(root.querySelector('[class*="company-name"], [class*="companyName"]')?.textContent ?? ''),
    location: cleanText(root.querySelector('[class*="primary-location"], [class*="job-location"]')?.textContent ?? ''),
    description: domDescription(doc),
  };
}

export function parseJobrightDocument(doc: Document, url: string, now = Date.now()): SavedJob | null {
  const id = jobrightJobId(url);
  if (!id) return null;
  const posting = jobPostingFromDocument(doc) ?? {};
  const fallback = domJobDetails(doc);
  const role = asText(posting.title) || fallback.role;
  const company = asText(asObject(posting.hiringOrganization)?.name) || fallback.company;
  const location = postingLocation(posting.jobLocation) || fallback.location;
  const employmentType = employmentTypeText(posting.employmentType);
  const pay = salaryText(posting.baseSalary);
  const industry = asText(posting.industry);
  const body = (typeof posting.description === 'string' ? htmlToJobText(posting.description) : '') || fallback.description;
  if (!role && !company && !body) return null;
  const header = [
    location && `Location: ${location}`,
    employmentType && `Employment type: ${employmentType}`,
    pay && `Pay: ${pay}`,
    industry && `Industry: ${industry}`,
  ].filter(Boolean).join('\n');
  return {
    id,
    url,
    source: 'jobright',
    company,
    role,
    location,
    employmentType,
    pay,
    description: body ? [header, body].filter(Boolean).join('\n\n').slice(0, SAVED_JOB_DESCRIPTION_LIMIT) : '',
    savedAt: now,
  };
}

const APPLY_LABELS = new Set(['apply now', 'apply on employer site', 'apply', 'apply for this job', 'apply to this job', 'apply now on employer site']);
const AUTOFILL_APPLY_LABEL = 'apply with autofill';
const APPLY_BUTTON_CLASS = /apply[-_]?button/i;

// Signed-in JobRight pages label the main apply button "Apply with Autofill".
// The sidebar promotion uses the same words, so match the main button by its id
// or apply-button class token instead of the label alone.
function isMainAutofillApplyButton(element: Element): boolean {
  return element.id === 'apply-now-button-id'
    || [...element.classList].some((name) => APPLY_BUTTON_CLASS.test(name));
}

function isVisibleElement(element: Element): boolean {
  if (element.closest('[hidden], [aria-hidden="true"]')) return false;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

function isDisabledElement(element: Element): boolean {
  return element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true'
    || ((element instanceof HTMLButtonElement || element instanceof HTMLInputElement) && element.disabled);
}

// JobRight labels its own apply control "APPLY NOW", "Apply on Employer Site",
// or "Apply with Autofill" (signed in). Skip its "Apply With Autofill"
// promotion and any form submit control.
export function findApplyButton(doc: Document): HTMLElement | undefined {
  return [...doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')].find((element) => {
    const text = cleanText(element.textContent ?? '').toLowerCase();
    const mainAutofill = text === AUTOFILL_APPLY_LABEL && isMainAutofillApplyButton(element);
    if (!mainAutofill && (!APPLY_LABELS.has(text) || /autofill/.test(text))) return false;
    if (element instanceof HTMLButtonElement && element.type === 'submit' && (element.form || element.getAttribute('type') === 'submit')) return false;
    if (element.getAttribute('type')?.toLowerCase() === 'submit') return false;
    return !isDisabledElement(element) && isVisibleElement(element);
  });
}

export function readJobrightJob(doc: Document, url: string): { job: SavedJob | null; applyAvailable: boolean } {
  if (!isJobrightJobUrl(url)) return { job: null, applyAvailable: false };
  return { job: parseJobrightDocument(doc, url), applyAvailable: Boolean(findApplyButton(doc)) };
}

export const JOBRIGHT_CAPTURE_SOURCE = 'applyai-jobright-capture';

// Runs in the page's main world before the Apply button is clicked. A click
// from the content script has no user activation, so popups can be blocked;
// this records the destination and lets the panel open the new tab itself.
// Signed-in JobRight opens a blank popup, then writes the employer URL to its
// location, so the returned stand-in must accept those writes.
export function captureJobrightDestination(channel: string, durationMs: number, source: string = JOBRIGHT_CAPTURE_SOURCE): void {
  const scope = window as typeof window & { __applyAiJobrightCapture?: { channel: string; cleanup: () => void } };
  scope.__applyAiJobrightCapture?.cleanup();
  const send = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return;
    try {
      const target = new URL(value, location.href);
      if (!/^https?:$/.test(target.protocol) || target.origin === location.origin) return;
      window.postMessage({ source, channel, url: target.href }, location.origin);
    } catch { /* Not a web address. */ }
  };
  const originalOpen = window.open;
  window.open = function (url?: string | URL) {
    const openedUrl = url === undefined ? '' : String(url);
    send(openedUrl);
    let current = openedUrl || 'about:blank';
    const go = (value: unknown) => {
      const next = value === undefined || value === null ? '' : String(value);
      current = next;
      send(next);
    };
    const popupLocation = {
      get href() { return current; },
      set href(value: string) { go(value); },
      assign(value: string | URL) { go(value); },
      replace(value: string | URL) { go(value); },
      toString() { return current; },
    };
    const popup: Record<string, unknown> = {
      closed: false,
      focus() {},
      blur() {},
      close() { popup.closed = true; },
      postMessage() {},
    };
    Object.defineProperty(popup, 'location', {
      get: () => popupLocation,
      set: (value: unknown) => go(value),
    });
    return popup as unknown as Window;
  } as unknown as typeof window.open;
  const onClick = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link) return;
    try {
      const url = new URL(link.getAttribute('href') ?? '', location.href);
      if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
      send(url.href);
      event.preventDefault();
      event.stopImmediatePropagation();
    } catch { /* Ignore malformed links. */ }
  };
  let timer = 0;
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    timer = 0;
    window.open = originalOpen;
    document.removeEventListener('click', onClick, true);
    window.removeEventListener('message', onMessage);
    if (scope.__applyAiJobrightCapture === record) delete scope.__applyAiJobrightCapture;
  };
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data as { source?: string; channel?: string; stop?: boolean } | null;
    if (data?.source === source && data.channel === channel && data.stop === true) cleanup();
  };
  const record = { channel, cleanup };
  document.addEventListener('click', onClick, true);
  window.addEventListener('message', onMessage);
  timer = window.setTimeout(cleanup, durationMs);
  scope.__applyAiJobrightCapture = record;
}
