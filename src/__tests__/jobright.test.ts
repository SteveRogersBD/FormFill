// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://jobright.ai/jobs/info/6b2457f6155d4348d2e2e3fb"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/jobright-job.html?raw';
import {
  captureJobrightDestination,
  findApplyButton,
  htmlToJobText,
  isJobrightJobUrl,
  jobrightJobId,
  parseJobrightDocument,
  readJobrightJob,
  SAVED_JOB_DESCRIPTION_LIMIT,
} from '../jobright';

const jobUrl = 'https://jobright.ai/jobs/info/6b2457f6155d4348d2e2e3fb';

function parseFixture(html = fixture) {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('JobRight URL detection', () => {
  it('accepts JobRight job pages only', () => {
    expect(isJobrightJobUrl(jobUrl)).toBe(true);
    expect(isJobrightJobUrl('https://www.jobright.ai/jobs/info/abc-123/?utm_source=mail#top')).toBe(true);
    expect(jobrightJobId('https://jobright.ai/jobs/info/abc-123?utm=1')).toBe('abc-123');
    expect(isJobrightJobUrl('https://jobright.ai/jobs/list')).toBe(false);
    expect(isJobrightJobUrl('https://jobright.ai/jobs/info/')).toBe(false);
    expect(isJobrightJobUrl('https://example.com/jobs/info/abc-123')).toBe(false);
    expect(isJobrightJobUrl('chrome://extensions')).toBe(false);
  });
});

describe('JobRight parser', () => {
  it('reads the saved job fields and full description from the JobPosting JSON-LD', () => {
    const job = parseJobrightDocument(parseFixture(), `${jobUrl}?utm=1`, 1234);
    expect(job).toMatchObject({
      id: '6b2457f6155d4348d2e2e3fb',
      url: `${jobUrl}?utm=1`,
      source: 'jobright',
      company: 'Prophet',
      location: 'New York, NY, US',
      employmentType: 'Intern',
      pay: '$1,610/wk',
      savedAt: 1234,
    });
    expect(job?.role).toBe('Software Engineer Intern — AI Foundry & Digital Growth');
    expect(job?.description).toContain('Location: New York, NY, US');
    expect(job?.description).toContain('Employment type: Intern');
    expect(job?.description).toContain('Pay: $1,610/wk');
    expect(job?.description).toContain('Responsibilities');
    expect(job?.description).toMatch(/- Building and Shipping: Contribute production code/);
    expect(job?.description).toContain('Skills');
    expect(job?.description).toContain('Company Overview');
    expect(job?.description).not.toContain('<');
  });

  it('falls back to page markup without JSON-LD and skips sidebar noise', () => {
    const doc = parseFixture();
    doc.querySelectorAll('script').forEach((script) => script.remove());
    const job = parseJobrightDocument(doc, jobUrl, 99);
    expect(job).toMatchObject({ company: 'Prophet', role: 'Software Engineer Intern — AI Foundry & Digital Growth', location: 'New York, NY', employmentType: '', pay: '', savedAt: 99 });
    expect(job?.description).toContain('Responsibilities');
    expect(job?.description).toMatch(/- Building and Shipping:/);
    expect(job?.description).toContain('Currently pursuing a degree');
    expect(job?.description).not.toContain('Boost Your Interview Chances');
    expect(job?.description).not.toContain('H1B Sponsorship');
    expect(job?.description).not.toContain('Apply With Autofill');
  });

  it('caps the description at 35,000 characters and ignores malformed JSON-LD', () => {
    const longDescription = `<p>${'responsibility '.repeat(4000)}</p>`;
    const doc = parseFixture(`<!doctype html><html><head>
      <script type="application/ld+json">{not json</script>
      <script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', hiringOrganization: { name: 'Example' }, description: longDescription })}</script>
      </head><body><h1>Engineer</h1></body></html>`);
    const job = parseJobrightDocument(doc, jobUrl);
    expect(job?.description.length).toBeLessThanOrEqual(SAVED_JOB_DESCRIPTION_LIMIT);
    expect(job?.description.length).toBe(SAVED_JOB_DESCRIPTION_LIMIT);
  });

  it('returns null for a page that is not a JobRight job URL', () => {
    expect(parseJobrightDocument(parseFixture(), 'https://jobright.ai/jobs/list')).toBeNull();
    expect(readJobrightJob(parseFixture(), 'https://example.com/jobs/info/abc')).toEqual({ job: null, applyAvailable: false });
  });
});

describe('htmlToJobText', () => {
  it('keeps paragraphs, bullets, and line breaks on separate lines', () => {
    expect(htmlToJobText('<p>Intro</p><ul><li>One</li><li>Two</li></ul><p>Line<br>Break</p>')).toBe('Intro\n- One\n- Two\nLine\nBreak');
  });
});

describe('JobRight apply button', () => {
  it('finds the JobRight APPLY NOW and Apply on Employer Site controls', () => {
    const doc = parseFixture();
    expect(findApplyButton(doc)?.textContent?.trim()).toBe('APPLY NOW');
    const employer = parseFixture('<!doctype html><html><body><button type="button">Apply on Employer Site</button></body></html>');
    expect(findApplyButton(employer)?.textContent).toBe('Apply on Employer Site');
  });

  it('finds the signed-in Apply with Autofill button and ignores the Autofill promotion', () => {
    const doc = parseFixture(`<!doctype html><html><body>
      <div class="index_jobDetailHeaderContent__lEUKj">
        <div class="index_rightContent__Os4UT">
          <button data-external-action="allow" id="apply-now-button-id" type="button" class="ant-btn css-1cle034 css-var-Rqjb6 ant-btn-round ant-btn-primary index_applyButton__k3XwL"><span>Apply with Autofill</span><svg width="16" height="16" aria-label="arr-right"><use href="/icons/sprite.7e217c7b9832.svg#jump"></use></svg></button>
        </div>
      </div>
      <aside class="index_visitor-jobs-sider__FRSHX">
        <div class="index_auto-fill-section__IkcPU">
          <div class="index_auto-fill-section-action__kZJGG"><button type="button" class="ant-btn css-1cle034 css-var-Rqjb6 ant-btn-primary ant-btn-block index_auto-fill-section-action-button__vMk7J"><span>Apply With Autofill</span></button></div>
        </div>
      </aside>
    </body></html>`);
    const button = findApplyButton(doc);
    expect(button?.id).toBe('apply-now-button-id');
    expect(button?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Apply with Autofill');
    expect(readJobrightJob(doc, jobUrl).applyAvailable).toBe(true);
    const disabled = parseFixture('<!doctype html><html><body><button id="apply-now-button-id" type="button" disabled>Apply with Autofill</button></body></html>');
    expect(findApplyButton(disabled)).toBeUndefined();
  });

  it('rejects autofill promotions, disabled, hidden, expired, and form submit controls', () => {
    const doc = parseFixture(`<!doctype html><html><body>
      <button type="button">Apply With Autofill</button>
      <button type="button" disabled>APPLY NOW</button>
      <button type="button" aria-disabled="true">Apply</button>
      <button type="button" hidden>Apply to this job</button>
      <button type="button" style="display: none">Apply for this job</button>
      <span style="visibility: hidden"><button type="button">Apply</button></span>
      <button type="button">Apply now expired</button>
      <form><button type="submit">APPLY NOW</button></form>
      <button type="button">Apply on Employer Site</button>
    </body></html>`);
    expect(findApplyButton(doc)?.textContent).toBe('Apply on Employer Site');
    expect(findApplyButton(parseFixture('<!doctype html><html><body><button type="button">Apply With Autofill</button></body></html>'))).toBeUndefined();
    expect(findApplyButton(parseFixture('<!doctype html><html><body><button type="button" class="ant-btn index_auto-fill-section-action-button__vMk7J">Apply With Autofill</button></body></html>'))).toBeUndefined();
  });
});

describe('JobRight destination hook', () => {
  const originalOpen = window.open;

  it('records window.open destinations, returns a harmless window object, and restores window.open on cleanup', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    try {
      captureJobrightDestination('hook-channel', 5_000);
      const opened = window.open('https://employer.example/apply');
      expect(opened).toMatchObject({ closed: false });
      expect(post).toHaveBeenCalledWith({ source: 'applyai-jobright-capture', channel: 'hook-channel', url: 'https://employer.example/apply' }, location.origin);
      expect(window.open).not.toBe(originalOpen);
      const record = (window as any).__applyAiJobrightCapture;
      record.cleanup();
      expect(window.open).toBe(originalOpen);
      expect((window as any).__applyAiJobrightCapture).toBeUndefined();
    } finally {
      (window as any).__applyAiJobrightCapture?.cleanup();
      window.open = originalOpen;
      post.mockRestore();
    }
  });

  it('records an employer URL written to a blank popup from window.open', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    try {
      captureJobrightDestination('popup-channel', 5_000);
      const popup = window.open('about:blank', '_blank');
      expect(popup).toBeTruthy();
      expect(post).not.toHaveBeenCalled();
      popup!.location.href = 'https://employer.example/apply';
      expect(popup!.location.href).toBe('https://employer.example/apply');
      expect(post).toHaveBeenCalledWith({ source: 'applyai-jobright-capture', channel: 'popup-channel', url: 'https://employer.example/apply' }, location.origin);
      popup!.location.replace('https://employer.example/next');
      expect(post).toHaveBeenCalledWith({ source: 'applyai-jobright-capture', channel: 'popup-channel', url: 'https://employer.example/next' }, location.origin);
    } finally {
      (window as any).__applyAiJobrightCapture?.cleanup();
      post.mockRestore();
    }
  });

  it('records external link clicks and stops the page from navigating to the employer', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const link = document.createElement('a');
    link.href = 'https://employer.example/jobs/1';
    document.body.append(link);
    try {
      captureJobrightDestination('link-channel', 5_000);
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(post).toHaveBeenCalledWith({ source: 'applyai-jobright-capture', channel: 'link-channel', url: 'https://employer.example/jobs/1' }, location.origin);
    } finally {
      (window as any).__applyAiJobrightCapture?.cleanup();
      link.remove();
      post.mockRestore();
    }
  });
});

describe('content script JobRight handlers', () => {
  let listener: (message: unknown, sender: unknown, respond: (result: any) => void) => boolean;
  const send = (message: unknown): Promise<any> => new Promise((resolve) => listener(message, {}, resolve));

  beforeEach(async () => {
    vi.resetModules();
    sessionStorage.clear();
    delete (globalThis as any).__applyAiPageListenerInstalled;
    document.documentElement.innerHTML = parseFixture().documentElement.innerHTML;
    vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } } });
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    await import('../content');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as any).__applyAiPageListenerInstalled;
  });

  it('returns the saved JobRight job and whether an Apply button exists', async () => {
    const result = await send({ type: 'APPLYAI_READ_JOBRIGHT_JOB' });
    expect(result.job).toMatchObject({ id: '6b2457f6155d4348d2e2e3fb', company: 'Prophet', role: 'Software Engineer Intern — AI Foundry & Digital Growth' });
    expect(result.applyAvailable).toBe(true);
    expect(await send({ type: 'APPLYAI_PRECLICK_JOBRIGHT_APPLY' })).toEqual({ found: true, label: 'APPLY NOW' });
  });

  it('finds the signed-in Apply with Autofill control before clicking', async () => {
    document.body.innerHTML = `<button data-external-action="allow" id="apply-now-button-id" type="button" class="ant-btn index_applyButton__k3XwL"><span>Apply with Autofill</span><svg width="16" height="16" aria-label="arr-right"></svg></button>`;
    expect(await send({ type: 'APPLYAI_PRECLICK_JOBRIGHT_APPLY' })).toEqual({ found: true, label: 'Apply with Autofill' });
  });

  it('clicks the Apply button once and returns the captured destination', async () => {
    let clicks = 0;
    const button = findApplyButton(document)!;
    button.addEventListener('click', () => {
      clicks += 1;
      // jsdom postMessage leaves source and origin empty, so dispatch the same event the hook posts.
      window.dispatchEvent(new MessageEvent('message', {
        data: { source: 'applyai-jobright-capture', channel: 'channel-1', url: 'https://employer.example/apply' },
        origin: location.origin,
        source: window,
      }));
    });
    const result = await send({ type: 'APPLYAI_CLICK_JOBRIGHT_APPLY', channel: 'channel-1' });
    expect(result).toEqual({ clicked: true, capturedUrl: 'https://employer.example/apply' });
    expect(clicks).toBe(1);
    expect(await send({ type: 'APPLYAI_DISARM_JOBRIGHT_APPLY', channel: 'channel-1' })).toEqual({ stopped: true });
  });

  it('clicks without a capture channel and returns no destination', async () => {
    let clicks = 0;
    findApplyButton(document)!.addEventListener('click', () => { clicks += 1; });
    expect(await send({ type: 'APPLYAI_CLICK_JOBRIGHT_APPLY', channel: '' })).toEqual({ clicked: true });
    expect(clicks).toBe(1);
  });
});
