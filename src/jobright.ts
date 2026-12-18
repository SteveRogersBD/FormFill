import { SAVED_JOB_DESCRIPTION_LIMIT, type SavedJob } from './savedJobs';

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
