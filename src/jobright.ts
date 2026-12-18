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
