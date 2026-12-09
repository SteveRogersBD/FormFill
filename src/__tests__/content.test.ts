// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import apexApplication from './fixtures/apex-application.html?raw';

let listener: (message: unknown, sender: unknown, respond: (result: any) => void) => boolean;
const send = (message: unknown): Promise<any> => new Promise((resolve) => listener(message, {}, resolve));
const scan = () => send({ type: 'APPLYAI_SCAN_FIELDS' });
const fill = (values: Record<string, string>, resume?: unknown) => send({ type: 'APPLYAI_FILL_FIELDS', values, resume });

it('scans every question and exact demographic options from the inspected Apex form', async () => {
  document.body.innerHTML = apexApplication;
  const result = await scan();
  expect(result.fields).toHaveLength(15);
  expect(new Set(result.fields.map((field: any) => field.label))).toEqual(new Set(['Full Name', 'Preferred First Name', 'Resume', 'Email', 'Phone', 'Location', 'Current Employer', 'LinkedIn URL', 'GitHub URL', 'You must be a U.S. Person because this position requires access to information that is subject to U.S export controls. Are you a US Person? (Citizen, Green Card holder, etc.)', 'Why are you interested in working at Apex?', 'Additional Information: Paste your cover letter or anything else you would like to share.', 'Gender', 'Race', 'Veteran Status']));
  expect(result.fields.find((field: any) => field.label === 'Gender')).toMatchObject({ type: 'radio', options: ['Male', 'Female', 'Decline to self-identify'] });
  expect(result.fields.find((field: any) => field.label === 'Race').options).toHaveLength(8);
  expect(result.fields.find((field: any) => field.label === 'Veteran Status').options).toHaveLength(3);
  expect(result.description).toContain('Proficient in Python');
  expect(result.description).toContain('Equal Opportunity Employer');
});

beforeEach(async () => {
  document.body.innerHTML = '';
  vi.resetModules();
  delete (globalThis as any).__applyAiPageListenerInstalled;
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } } });
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  await import('../content');
});

describe('Ashby controls', () => {
  it('ignores the phone widget internal country-search input and never opens it', async () => {
    document.body.innerHTML = '<fieldset aria-label="Phone"><label for="country">Country</label><select id="country"><option value="us">United States +1</option></select><label for="phone">Phone</label><input id="phone" type="tel"><div style="display:none"><input id="iti-0__search-input" class="iti__search-input" type="search" role="combobox" aria-label="Search" placeholder="Search" aria-expanded="false"></div></fieldset>';
    const search = document.getElementById('iti-0__search-input')!;
    const open = vi.fn(); search.addEventListener('mouseup', open);
    expect((await scan()).fields.map((field: any) => field.label)).toEqual(['Country', 'Phone']);
    expect(open).not.toHaveBeenCalled();
    expect(search.getAttribute('data-applyai-field')).toBeNull();
  });

  it('fills Greenhouse country, gender and veteran widgets that close on Escape key-up', async () => {
    const definitions = [
      { id: 'country', label: 'Country', choices: ['United States +1', 'Canada +1'], flags: ['us', 'ca'], answer: 'United States +1' },
      { id: 'gender', label: 'Gender', choices: ['Male', 'Female'], answer: 'Male' },
      { id: 'veteran', label: 'Veteran Status', choices: ['I am not a protected veteran', "I don't wish to answer"], answer: 'I am not a protected veteran' },
    ];
    document.body.innerHTML = definitions.map(({ id, label }) => `<div class="select"><label for="${id}">${label}</label><div class="select-shell"><div class="select__control"><div class="select__single-value"></div><input id="${id}" role="combobox" aria-expanded="false"></div><div id="${id}-options" role="listbox"></div></div></div>`).join('');
    for (const definition of definitions) {
      const input = document.getElementById(definition.id) as HTMLInputElement;
      const list = document.getElementById(`${definition.id}-options`)!;
      input.parentElement!.addEventListener('mouseup', () => {
        input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-controls', list.id);
        list.innerHTML = definition.choices.map((label, index) => `<div role="option">${definition.flags ? `<div class="iti__flag iti__${definition.flags[index]}"></div>` : ''}${label}</div>`).join('');
        list.querySelectorAll<HTMLElement>('[role="option"]').forEach((option, index) => option.addEventListener('click', () => {
          input.parentElement!.querySelector('.select__single-value')!.innerHTML = definition.flags ? `<div class="iti__flag iti__${definition.flags[index]}"></div><span>+1</span>` : option.textContent!;
          input.value = ''; input.setAttribute('aria-expanded', 'false'); list.replaceChildren();
        }));
      });
      // Greenhouse's controlled menu uses code on key-up, not React Select's key-down.
      input.parentElement!.addEventListener('keyup', (event) => {
        if (event.code === 'Escape') { input.setAttribute('aria-expanded', 'false'); list.replaceChildren(); }
      });
    }
    const { fields } = await scan();
    expect(fields.map((field: any) => field.options)).toEqual(definitions.map(({ choices }) => choices));
    expect(document.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0);
    expect(await fill(Object.fromEntries(fields.map((field: any, index: number) => [field.id, definitions[index].answer])))).toMatchObject({ filled: 3, failed: [] });
    expect((await scan()).fields.map((field: any) => field.currentValue)).toEqual(definitions.map(({ answer }) => answer));
    expect(document.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0);
  });

  it('does not borrow another open dropdown menu when the linked list is empty', async () => {
    document.body.innerHTML = '<div class="select"><label for="empty">Empty dropdown<input id="empty" role="combobox" aria-controls="empty-list" aria-expanded="true"></label><div id="empty-list" role="listbox"></div></div><div role="listbox"><div role="option">Wrong question option</div></div>';
    expect((await scan()).fields[0].options).toEqual([]);
  });

  it('waits for asynchronous Escape handlers without reopening menus during repeated scans', async () => {
    document.body.innerHTML = '<label>Degree<input role="combobox" aria-controls="degrees" aria-expanded="false"></label><div id="degrees"></div>';
    const input = document.querySelector('input')!;
    const list = document.getElementById('degrees')!;
    const open = vi.fn(() => { input.setAttribute('aria-expanded', 'true'); list.innerHTML = '<div role="option">Bachelor</div><div role="option">Master</div>'; });
    input.addEventListener('click', open);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setTimeout(() => { input.setAttribute('aria-expanded', 'false'); list.innerHTML = ''; }, 10);
    });
    for (let index = 0; index < 2; index++) {
      const result = await scan();
      expect(result.fields[0].options).toEqual(['Bachelor', 'Master']);
      expect(input.getAttribute('aria-expanded')).toBe('false');
      expect(list.children).toHaveLength(0);
    }
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('closes a successfully selected menu that stays open until blur', async () => {
    document.body.innerHTML = '<div><label>Degree<input role="combobox" aria-controls="degrees" aria-expanded="false"></label><span class="select__single-value"></span><div id="degrees"></div></div>';
    const input = document.querySelector('input')!;
    const list = document.getElementById('degrees')!;
    input.addEventListener('click', () => {
      input.setAttribute('aria-expanded', 'true'); list.innerHTML = '<div role="option" aria-selected="false">Master</div>';
      list.firstElementChild!.addEventListener('click', () => { list.firstElementChild!.setAttribute('aria-selected', 'true'); document.querySelector('span')!.textContent = 'Master'; input.value = ''; });
    });
    input.addEventListener('blur', () => setTimeout(() => { input.setAttribute('aria-expanded', 'false'); list.innerHTML = ''; }, 10));
    const { fields } = await scan();
    expect(await fill({ [fields[0].id]: 'Master' })).toMatchObject({ filled: 1, failed: [] });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect((await scan()).fields[0].currentValue).toBe('Master');
    expect(list.children).toHaveLength(0);
  });

  it('does not read another dropdown selection as the answer to an empty control', async () => {
    document.body.innerHTML = '<form><div><label>Gender<input role="combobox"></label><span class="select__single-value">Male</span></div><div><label>Veteran status<input role="combobox"></label></div></form>';
    const { fields } = await scan();
    expect(fields[0].currentValue).toBe('Male');
    expect(fields[1].currentValue).toBe('');
  });

  it('reads and verifies a Greenhouse-style selected dropdown whose search input stays empty', async () => {
    document.body.innerHTML = '<label for="gender-input">Gender</label><div class="select__control"><div class="select__single-value">Male</div><input id="gender-input" role="combobox" aria-expanded="false" required><div role="listbox"></div></div>';
    const input = document.querySelector<HTMLInputElement>('input')!;
    const list = document.querySelector('[role="listbox"]')!;
    input.addEventListener('click', () => {
      const open = input.getAttribute('aria-expanded') !== 'true'; input.setAttribute('aria-expanded', String(open));
      list.innerHTML = open ? '<div role="option">Male</div><div role="option">Female</div>' : '';
      list.querySelectorAll<HTMLElement>('[role="option"]').forEach((option) => option.addEventListener('click', () => {
        document.querySelector('.select__single-value')!.textContent = option.textContent; input.value = ''; input.setAttribute('aria-expanded', 'false'); list.innerHTML = '';
      }));
    });
    const { fields } = await scan(); expect(fields[0].currentValue).toBe('Male');
    expect(await fill({ [fields[0].id]: 'Female' })).toMatchObject({ filled: 1, failed: [] });
    expect((await scan()).fields[0].currentValue).toBe('Female');
    expect(input.value).toBe('');
  });
  it('captures upload context and binds the AI question label back to its original control', async () => {
    document.body.innerHTML = '<main><h1>Engineer</h1><p>Complete modern job description.</p><fieldset><legend>Resume/CV</legend><label for="resume">Attach</label><input id="resume" type="file"></fieldset></main>';
    const captured = await send({ type: 'APPLYAI_SCAN_FIELDS', capture: true });
    expect(captured.captures[0].text).toContain('Complete modern job description.');
    expect(captured.captures[0].fields[0].context).toContain('Resume/CV');
    const source = captured.captures[0].fields[0];
    await send({ type: 'APPLYAI_APPLY_EXTRACTION', fields: [{ ...source, label: 'Resume/CV', sourceIds: [source.id] }] });
    expect((await scan()).fields[0]).toMatchObject({ label: 'Resume/CV', sourceIds: [source.id], type: 'file' });
    expect(document.querySelector('input')!.getAttribute('data-applyai-field')).toBe(source.id);
  });
  it('shows paced filling, pauses before the next question, and resumes without submitting', async () => {
    document.body.innerHTML = '<label>First<input id="first"></label><label>Second<input id="second"></label>';
    const { fields } = await scan();
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({});
    vi.useFakeTimers();
    try {
      const pending = send({ type: 'APPLYAI_FILL_FIELDS', values: { [fields[0].id]: 'A', [fields[1].id]: 'B' }, showSteps: true });
      expect(document.querySelector<HTMLInputElement>('#first')!.value).toBe('');
      await send({ type: 'APPLYAI_STEP_CONTROL', action: 'pause' });
      await vi.advanceTimersByTimeAsync(1200);
      expect(document.querySelector<HTMLInputElement>('#first')!.value).toBe('A');
      expect(document.querySelector<HTMLInputElement>('#second')!.value).toBe('');
      await send({ type: 'APPLYAI_STEP_CONTROL', action: 'resume' });
      await vi.runAllTimersAsync();
      expect(await pending).toMatchObject({ filled: 2, failed: [] });
      expect(document.querySelector<HTMLInputElement>('#second')!.value).toBe('B');
    } finally { vi.useRealTimers(); }
  });
  it('scans and fills internship tracks and relocation cities as complete multi-select questions', async () => {
    document.body.innerHTML = '<form><fieldset class="ashby-application-form-input-checkbox-group" aria-required="true"><legend>What type of internship are you interested in?</legend><label><input type="checkbox">iOS</label><label><input type="checkbox">Android</label></fieldset><fieldset class="ashby-application-form-input-checkbox-group" aria-required="true"><legend>Please indicate all of the locations that you would be interested in relocating to for this position.</legend><label><input type="checkbox">New York, NY</label><label><input type="checkbox">San Francisco, CA</label></fieldset></form>';
    const { fields } = await scan();
    expect(fields).toHaveLength(2);
    expect(fields[0]).toMatchObject({ type: 'checkbox-group', required: true, options: ['iOS', 'Android'] });
    expect(fields[1].options).toEqual(['New York, NY', 'San Francisco, CA']);
    expect(await fill({ [fields[0].id]: '["iOS","Android"]', [fields[1].id]: '["New York, NY","San Francisco, CA"]' })).toMatchObject({ filled: 2, failed: [] });
    expect([...document.querySelectorAll<HTMLInputElement>('input')].every((box) => box.checked)).toBe(true);
    expect((await scan()).fields.map((field: any) => field.currentValue)).toEqual(['["iOS","Android"]', '["New York, NY","San Francisco, CA"]']);
    expect(await fill({ [fields[0].id]: '["Android"]' })).toMatchObject({ filled: 1, failed: [] });
    expect(document.querySelector<HTMLInputElement>('input')!.checked).toBe(false);
    expect(await fill({ [fields[0].id]: '["Unknown"]' })).toMatchObject({ filled: 0, failed: [fields[0].id] });
  });
  it('keeps question identities and options unchanged after marking unanswered controls', async () => {
    document.body.innerHTML = '<form><label>Full name<input></label><label>Resume<input type="file"></label><fieldset><legend>Work arrangement</legend><label><input type="radio" name="arrangement" value="remote">Remote</label><label><input type="radio" name="arrangement" value="hybrid">Hybrid</label></fieldset></form>';
    const before = await scan();
    await send({ type: 'APPLYAI_MARK_UNANSWERED', fields: before.fields });
    const after = await scan();
    expect(after.fields).toEqual(before.fields);
    expect(document.querySelectorAll('[data-applyai-unanswered-note]')).toHaveLength(0);
    expect(await fill({ [after.fields[0].id]: 'Riley Example', [after.fields[2].id]: 'Remote' })).toMatchObject({ filled: 2, failed: [] });
    expect(document.querySelector<HTMLInputElement>('input')!.value).toBe('Riley Example');
  });

  it('does not flag unchecked degree alternatives after a degree has been selected', async () => {
    document.body.innerHTML = '<fieldset class="ashby-application-form-input-checkbox-group"><legend>Degree Type</legend><label><input type="checkbox" checked>Undergraduate/Bachelors</label><label><input type="checkbox">Master\'s</label><label><input type="checkbox">PhD</label><label><input type="checkbox">MBA</label></fieldset>';
    const { fields } = await scan();
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ label: 'Degree Type', type: 'checkbox-group', options: ['Undergraduate/Bachelors', 'Master\'s', 'PhD', 'MBA'], currentValue: '["Undergraduate/Bachelors"]' });
    const marked = await send({ type: 'APPLYAI_MARK_UNANSWERED', fields: fields.filter((field: any) => !field.currentValue) });
    expect(marked).toEqual({ marked: true, fields: [] });
    expect(document.querySelector('[data-applyai-unanswered-id]')).toBeNull();
    expect(document.querySelector('input')!.checked).toBe(true);
  });

  it('groups missing checkbox choices into one question and removes legacy injected text before scanning', async () => {
    document.body.innerHTML = '<fieldset class="ashby-application-form-input-checkbox-group"><legend>Degree Type</legend><label><input type="checkbox">Undergraduate/Bachelors</label><label><input type="checkbox">Master\'s</label></fieldset><label>Name<input><div data-applyai-unanswered-note>ApplyAI couldn’t fill Name</div></label>';
    const { fields } = await scan();
    expect(fields[1].label).toBe('Name');
    expect(document.querySelector('[data-applyai-unanswered-note]')).toBeNull();
    const marked = await send({ type: 'APPLYAI_MARK_UNANSWERED', fields: fields.slice(0, 1) });
    expect(marked.fields).toEqual([expect.objectContaining({ label: 'Degree Type' })]);
    expect(document.querySelector('fieldset')!.textContent).toBe('Degree TypeUndergraduate/BachelorsMaster\'s');
  });

  it('identifies embedded Paycor forms without requesting unrelated frame origins', async () => {
    document.body.innerHTML = '<iframe id="gnewtonIframe" title="open positions" src="https://recruitingbypaycor.com/career/SubmitResume.action?id=fixture"></iframe><iframe src="https://unrelated.example.test/widget"></iframe>';
    expect((await scan()).applicationFrameOrigins).toEqual(['https://recruitingbypaycor.com']);
  });

  it('rejects ambiguous submit buttons, non-final steps and multiple forms', async () => {
    document.body.innerHTML = '<form><label>Name<input value="Riley"></label><button>Next</button></form>';
    const clicked = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('button')!.addEventListener('click', clicked);
    expect(await send({ type: 'APPLYAI_SUBMIT_APPLICATION', fields: (await scan()).fields })).toMatchObject({ requested: false, error: expect.stringContaining('final submit button') });
    expect(clicked).not.toHaveBeenCalled();
    document.querySelector('button')!.textContent = 'Submit';
    document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button>Submit application</button>');
    expect(await send({ type: 'APPLYAI_SUBMIT_APPLICATION', fields: (await scan()).fields })).toMatchObject({ requested: false, error: expect.stringContaining('one final') });
    document.body.insertAdjacentHTML('beforeend', '<form><label>Phone<input></label></form>');
    expect(await send({ type: 'APPLYAI_SUBMIT_APPLICATION', fields: (await scan()).fields })).toMatchObject({ requested: false, error: expect.stringContaining('one application form') });
    expect(clicked).not.toHaveBeenCalled();
  });

  it('submits only after an explicit request with a current valid snapshot', async () => {
    document.body.innerHTML = '<form><label>Email<input type="email" required></label><button type="submit">Submit application</button></form>';
    const submitted = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('form')!.addEventListener('submit', submitted);
    const empty = await scan();
    expect(await send({ type: 'APPLYAI_SUBMIT_APPLICATION', fields: empty.fields })).toMatchObject({ requested: false, error: expect.stringContaining('invalid') });
    expect(await fill({ [empty.fields[0].id]: 'riley@example.test' })).toMatchObject({ filled: 1 });
    expect(submitted).not.toHaveBeenCalled();
    expect(await send({ type: 'APPLYAI_SUBMIT_APPLICATION', fields: empty.fields })).toMatchObject({ requested: false, error: expect.stringContaining('changed') });
    const filled = await scan();
    expect(await send({ type: 'APPLYAI_SUBMIT_APPLICATION', fields: filled.fields })).toEqual({ requested: true });
    expect(submitted).toHaveBeenCalledOnce();
  });

  it('reads external labels on custom radios with hidden backing inputs', async () => {
    document.body.innerHTML = '<div role="radiogroup" aria-label="Gender"><button type="button" role="radio" id="man" data-state="unchecked"></button><label for="man">Man</label><input type="hidden"><button type="button" role="radio" id="woman" data-state="unchecked"></button><label for="woman">Woman</label><input type="hidden"></div>';
    document.getElementById('man')!.addEventListener('mousedown', (event) => { (event.currentTarget as HTMLElement).setAttribute('data-state', 'checked'); });
    const { fields } = await scan();
    expect(fields).toHaveLength(1);
    expect(fields[0].options).toEqual(['Man', 'Woman']);
    expect(await fill({ [fields[0].id]: 'Man' })).toMatchObject({ filled: 1, failed: [] });
  });

  it('discovers a delayed portal menu even when an aria-controls ID is initially missing', async () => {
    document.body.innerHTML = '<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title">Gender</label><button type="button" role="combobox" aria-expanded="false">Choose</button></div>';
    const combo = document.querySelector('button')!;
    combo.addEventListener('mousedown', () => {
      if (combo.getAttribute('aria-expanded') === 'true') { document.getElementById('portal')?.remove(); combo.setAttribute('aria-expanded', 'false'); return; }
      setTimeout(() => {
        combo.setAttribute('aria-expanded', 'true'); combo.setAttribute('aria-controls', 'portal');
        const menu = document.createElement('div'); menu.id = 'portal'; menu.setAttribute('role', 'listbox'); menu.innerHTML = '<div role="option">Man</div><div role="option">Woman</div>'; document.body.append(menu);
        menu.querySelectorAll<HTMLElement>('[role="option"]').forEach((option) => option.addEventListener('mousedown', () => { combo.textContent = option.textContent; combo.setAttribute('aria-expanded', 'false'); menu.remove(); }));
      }, 20);
    });
    const { fields } = await scan();
    expect(fields[0].options).toEqual(['Man', 'Woman']);
    expect(await fill({ [fields[0].id]: 'Man' })).toMatchObject({ filled: 1, failed: [] });
    expect(combo.textContent).toBe('Man');
  });
  it('captures full job descriptions and stable identities without entering answers', async () => {
    const description = 'Responsibility '.repeat(900) + 'FINAL QUALIFICATION';
    document.body.innerHTML = `<div data-job-description>${description}</div><label for="email">Email</label><input id="email" type="email" required maxlength="80">`;
    const first = await scan();
    expect(first.description).toBe(description);
    expect(first.fields[0]).toMatchObject({ maxLength: 80, required: true, currentValue: '' });
    const added = document.createElement('label'); added.innerHTML = 'Phone<input type="tel">';
    document.body.prepend(added);
    const second = await scan();
    expect(second.fields.find((field: any) => field.label === 'Email').id).toBe(first.fields[0].id);
    expect(document.querySelector<HTMLInputElement>('#email')!.value).toBe('');
  });

  it('scouts and fills a custom button dropdown through its offered options', async () => {
    document.body.innerHTML = `<form><div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title">Gender</label><button type="button" role="combobox" aria-controls="gender-options" aria-expanded="false" aria-required="true">Choose</button><div id="gender-options"></div></div><button type="submit">Submit</button></form>`;
    const combo = document.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    const list = document.getElementById('gender-options')!;
    const submit = vi.fn(); document.querySelector('[type="submit"]')!.addEventListener('click', submit);
    combo.addEventListener('click', () => {
      const open = combo.getAttribute('aria-expanded') !== 'true';
      combo.setAttribute('aria-expanded', String(open));
      list.innerHTML = open ? '<div role="option">Man</div><div role="option">Woman</div>' : '';
      list.querySelectorAll<HTMLElement>('[role="option"]').forEach((option) => option.addEventListener('click', () => { combo.textContent = option.textContent; combo.setAttribute('aria-expanded', 'false'); list.innerHTML = ''; }));
    });
    const { fields } = await scan();
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ label: 'Gender', type: 'select', required: true, options: ['Man', 'Woman'], currentValue: '' });
    expect(combo.textContent).toBe('Choose');
    expect(await fill({ [fields[0].id]: 'Man' })).toMatchObject({ filled: 1, failed: [], outcomes: { [fields[0].id]: 'verified' } });
    expect(combo.textContent).toBe('Man'); expect(submit).not.toHaveBeenCalled();
  });

  it('closes custom dropdowns when an answer cannot match an offered option', async () => {
    document.body.innerHTML = `<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title">Degree</label><button type="button" role="combobox" aria-controls="degree-options" aria-expanded="false">Choose</button><div id="degree-options"></div></div>`;
    const combo = document.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    const list = document.getElementById('degree-options')!;
    combo.addEventListener('click', () => {
      const open = combo.getAttribute('aria-expanded') !== 'true';
      combo.setAttribute('aria-expanded', String(open));
      list.innerHTML = open ? '<div role="option">Bachelor</div><div role="option">Master</div>' : '';
    });
    const { fields } = await scan();
    expect(await fill({ [fields[0].id]: 'Doctorate' })).toMatchObject({ filled: 0, failed: [fields[0].id] });
    expect(combo.getAttribute('aria-expanded')).toBe('false');
    expect(list.textContent).toBe('');
  });

  it('reports page handlers that reset values or ignore button selection', async () => {
    document.body.innerHTML = '<label>Name<input></label><form><fieldset><legend>Authorized?</legend><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></fieldset></form>';
    document.querySelector('input')!.addEventListener('change', (event) => { setTimeout(() => { (event.target as HTMLInputElement).value = ''; }, 20); });
    const { fields } = await scan();
    expect(await fill({ [fields[0].id]: 'Jordan', [fields[1].id]: 'Yes' })).toMatchObject({ filled: 0, failed: [fields[0].id, fields[1].id], outcomes: { [fields[0].id]: 'failed', [fields[1].id]: 'failed' } });
  });

  it('rejects native input values that violate page validation constraints', async () => {
    document.body.innerHTML = '<label>Zip code<input pattern="[0-9]{5}" required></label>';
    const { fields } = await scan();
    expect(fields[0].pattern).toBe('[0-9]{5}');
    expect(await fill({ [fields[0].id]: 'invalid' })).toMatchObject({ filled: 0, failed: [fields[0].id] });
  });
  it('does not click submit buttons disguised as a choice group', async () => {
    document.body.innerHTML = '<form><fieldset><legend>Continue?</legend><button>Yes</button><button>No</button></fieldset></form>';
    expect((await scan()).fields).toHaveLength(0);
  });

  it('reports ambiguous city suggestions instead of choosing the first one', async () => {
    document.body.innerHTML = '<label>Location<input role="combobox"></label><div role="option">Springfield, Illinois, USA</div><div role="option">Springfield, Missouri, USA</div>';
    const click = vi.fn();
    document.querySelectorAll('[role="option"]').forEach((option) => option.addEventListener('click', click));
    const { fields } = await scan();
    expect(await fill({ [fields[0].id]: 'Springfield' })).toMatchObject({ filled: 0, failed: [fields[0].id] });
    expect(click).not.toHaveBeenCalled();
  });
  it('reads the location question outside an unlabelled combobox and fills saved links and ZIP', async () => {
    document.body.innerHTML = `<div class="ashby-application-form-field-entry">
      <label class="ashby-application-form-question-title" for="missing-id">Location</label>
      <div><input role="combobox" aria-autocomplete="list" placeholder="Start typing..."></div>
      <div role="option">Chicago, Illinois, USA</div>
    </div><label for="zip">Zip Code</label><input id="zip">
    <label for="linkedin">LinkedIn Profile</label><input id="linkedin">
    <label for="website">Website</label><input id="website">`;
    const click = vi.fn();
    document.querySelector('[role="option"]')!.addEventListener('click', (event) => { click(); (event.currentTarget as HTMLElement).setAttribute('aria-selected', 'true'); });
    const { fields } = await scan();
    expect(fields.map((f: any) => f.label)).toEqual(['Location', 'Zip Code', 'LinkedIn Profile', 'Website']);
    const result = await fill(Object.fromEntries(fields.map((f: any, i: number) => [f.id, ['Chicago, IL, United States', '60601', 'https://linkedin.com/in/test', 'https://example.com'][i]])));
    expect(result).toMatchObject({ filled: 4, failed: [] });
    expect(click).toHaveBeenCalledOnce();
    expect((document.getElementById('zip') as HTMLInputElement).value).toBe('60601');
    expect((document.getElementById('linkedin') as HTMLInputElement).value).toBe('https://linkedin.com/in/test');
    expect((document.getElementById('website') as HTMLInputElement).value).toBe('https://example.com');
  });

  it('detects Ashby Yes/No buttons without treating their backing checkbox as another question', async () => {
    document.body.innerHTML = `<div class="ashby-application-form-field-entry">
      <label class="ashby-application-form-question-title">Are you authorized to work lawfully?</label>
      <div class="ashby-application-form-input-yesno"><button aria-pressed="false">Yes</button><button aria-pressed="false">No</button><input type="checkbox"></div>
    </div><button>Submit Application</button>`;
    const buttons = document.querySelectorAll('button');
    const no = vi.fn(); const submit = vi.fn();
    buttons[1].addEventListener('click', () => { no(); buttons[1].setAttribute('aria-pressed', 'true'); });
    buttons[2].addEventListener('click', submit);
    const { fields } = await scan();
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ type: 'choice', options: ['Yes', 'No'], label: 'Are you authorized to work lawfully?' });
    expect(await fill({ [fields[0].id]: 'No' })).toMatchObject({ filled: 1, failed: [] });
    expect(no).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it('clicks radios to notify framework handlers, including a single acknowledgment option', async () => {
    document.body.innerHTML = `<fieldset><legend>Arbitration Acknowledgment</legend>
      <label><input type="radio" name="ack">I Acknowledge/Accept this Statement</label></fieldset>`;
    const click = vi.fn();
    document.querySelector('input')!.addEventListener('click', click);
    const { fields } = await scan();
    expect(await fill({ [fields[0].id]: fields[0].options[0] })).toMatchObject({ filled: 1, failed: [] });
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('input')!.checked).toBe(true);
  });

  it('keeps SMS consent separate from the phone question', async () => {
    document.body.innerHTML = `<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title" for="phone">Phone Number</label><input id="phone" type="tel">
    <div class="ashby-application-form-texting-consent-description"><div role="textbox">Do you consent to text messages?</div>
    <label><input type="radio" name="communicationConsent" value="given">Yes - I consent</label>
    <label><input type="radio" name="communicationConsent" value="notGiven">No - I do not consent</label></div></div>`;
    const { fields } = await scan();
    expect(fields[1].label).toBe('Do you consent to text messages?');
  });

  it('fills native multi-selects and reads back all selected labels', async () => {
    document.body.innerHTML = '<label>Locations<select multiple required><option value="ny">New York</option><option value="sf">San Francisco</option><option value="la">Los Angeles</option></select></label>';
    const { fields } = await scan();
    expect(fields[0]).toMatchObject({ type: 'select-multiple', currentValue: '' });
    const answer = JSON.stringify(['New York', 'San Francisco']);
    expect(await fill({ [fields[0].id]: answer })).toMatchObject({ filled: 1, failed: [] });
    expect((await scan()).fields[0].currentValue).toBe(answer);
    expect([...document.querySelector('select')!.selectedOptions].map((option) => option.value)).toEqual(['ny', 'sf']);
  });

  it('preserves successful text fills when an attachment fails', async () => {
    document.body.innerHTML = '<label>Name<input></label><label>Resume<input type="file"></label>';
    const { fields } = await scan();
    const result = await fill({ [fields[0].id]: 'Jordan Lee' }, { fieldId: fields[1].id, data: '!invalid base64!', name: 'resume.pdf' });
    expect(result).toMatchObject({ filled: 1, failed: [fields[1].id] });
    expect(document.querySelector('input')!.value).toBe('Jordan Lee');
  });

  it('reconstructs the PDF from extension bytes without a job-page download', async () => {
    document.body.innerHTML = '<div class="ashby-application-form-autofill-input-root"><input type="file"></div><div role="group" aria-label="Resume/CV"><label>Attach<input id="resume" type="file"></label></div><label>Cover Letter<input type="file"></label>';
    // jsdom has no DataTransfer; emulate its FileList for the browser files setter.
    let attached: File[] = [];
    vi.stubGlobal('DataTransfer', class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    });
    const input = document.querySelectorAll('input')[1];
    Object.defineProperty(input, 'files', { configurable: true, get: () => attached });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')!;
    Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, get: setter.get, set: (files: File[]) => { attached = files; } });
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    try {
      const { fields } = await scan();
      expect(fields.map((f: any) => f.label)).toEqual(['Resume/CV', 'Cover Letter']);
      expect(await fill({}, { fieldId: fields[0].id, data: btoa('%PDF-test'), name: 'resume.pdf' })).toMatchObject({ filled: 1, failed: [] });
      expect(attached[0].name).toBe('resume.pdf');
      expect(attached[0].size).toBe(9);
      expect(fetch).not.toHaveBeenCalled();
      expect(document.querySelectorAll('input')[2].files).toHaveLength(0);
    } finally { Object.defineProperty(HTMLInputElement.prototype, 'files', setter); }
  });

  it('skips scouting when scout is false and only scouts missing dropdowns when scout is missing', async () => {
    document.body.innerHTML = '<div class="select"><label for="gender">Gender</label><input id="gender" role="combobox" aria-controls="gender-list" aria-expanded="false"><div id="gender-list"></div></div>';
    const input = document.getElementById('gender') as HTMLInputElement;
    const list = document.getElementById('gender-list')!;
    const open = vi.fn(() => {
      input.setAttribute('aria-expanded', 'true');
      list.innerHTML = '<div role="option">Man</div><div role="option">Woman</div>';
    });
    input.addEventListener('click', open);
    await send({ type: 'APPLYAI_SCAN_FIELDS', scout: false });
    expect(open).not.toHaveBeenCalled();
    await send({ type: 'APPLYAI_SCAN_FIELDS', scout: 'missing' });
    expect(open).toHaveBeenCalledTimes(1);
    await send({ type: 'APPLYAI_SCAN_FIELDS', scout: 'missing' });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('serializes APPLYAI_FILL_FIELD calls, skips user-edited fields, and fills checkbox groups atomically', async () => {
    document.body.innerHTML = '<label>First<input id="first"></label><label>Second<input id="second"></label><fieldset class="ashby-application-form-input-checkbox-group"><legend>Tracks</legend><label><input type="checkbox">iOS</label><label><input type="checkbox">Android</label></fieldset>';
    const { fields } = await send({ type: 'APPLYAI_SCAN_FIELDS', capture: true });
    const firstInput = document.getElementById('first') as HTMLInputElement;
    const secondInput = document.getElementById('second') as HTMLInputElement;
    secondInput.value = 'User typed';
    const [r1, r2, r3] = await Promise.all([
      send({ type: 'APPLYAI_FILL_FIELD', fieldId: fields[0].id, value: 'Riley', expectedCurrentValue: '' }),
      send({ type: 'APPLYAI_FILL_FIELD', fieldId: fields[1].id, value: 'Overwrite', expectedCurrentValue: '' }),
      send({ type: 'APPLYAI_FILL_FIELD', fieldId: fields[2].id, value: '["iOS","Android"]', expectedCurrentValue: '' }),
    ]);
    expect(r1).toMatchObject({ filled: 1, skipped: false, outcomes: { [fields[0].id]: 'verified' } });
    expect(r2).toMatchObject({ filled: 0, skipped: true, reason: 'user_edited', outcomes: { [fields[1].id]: 'skipped' } });
    expect(r3).toMatchObject({ filled: 1, skipped: false, outcomes: { [fields[2].id]: 'verified' } });
    expect(firstInput.value).toBe('Riley');
    expect(secondInput.value).toBe('User typed');
    expect([...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every((box) => box.checked)).toBe(true);
  });
});
