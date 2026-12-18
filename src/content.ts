import { isWeakFieldLabel, type DetectedField } from './fields';
import { applicationAnswers } from './applicationHistory';
import type { ApplicationScan } from './applicationPage';
import { installQuestionBots } from './pageAssistant';
import { openResumeOverlay } from './resumeOverlay';
import { findApplyButton, isJobrightJobUrl, readJobrightJob } from './jobright';

function inferContentPageContext(hostname: string, title: string, heading = '') {
  const host = hostname.toLowerCase();
  const greenhouse = host === 'boards.greenhouse.io'
    || host.endsWith('.boards.greenhouse.io')
    || host === 'job-boards.greenhouse.io'
    || host.endsWith('.job-boards.greenhouse.io');
  const cleanTitle = title.trim().replace(/\s*[|–—-]\s*greenhouse\s*$/i, '');
  const jobTitle = cleanTitle.match(/^(?:job application|application|apply)(?: for)?\s+(.+?)\s+at\s+(.+)$/i);

  return {
    platform: greenhouse ? 'greenhouse' as const : 'standard' as const,
    company: greenhouse ? jobTitle?.[2]?.trim() ?? '' : '',
    role: jobTitle?.[1]?.trim() || heading.trim() || cleanTitle,
  };
}

function cleanLabelText(value: string | null | undefined) {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

const questionContainer = '.ashby-application-form-field-entry, .ashby-application-form-input-radio-group, .ashby-application-form-input-checkbox-group, [data-field-path]';

function questionTitle(element: HTMLElement) {
  return cleanLabelText(element.closest(questionContainer)?.querySelector('.ashby-application-form-question-title, label')?.textContent)
    || cleanLabelText(element.closest('li.application-question, .application-question')?.querySelector('.application-label')?.textContent).replace(/[✱*]\s*$/, '').trim();
}

function optionLabel(element: HTMLInputElement) {
  return cleanLabelText(element.labels?.[0]?.textContent) || element.value;
}

function descriptionFor(element: HTMLElement) {
  const ids = element.getAttribute('aria-describedby')?.split(/\s+/) ?? [];
  const explicit = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
  return cleanLabelText(explicit || element.closest(questionContainer)?.querySelector('.ashby-application-form-question-description')?.textContent);
}

// A bare "Yes" is the option, not the question, so it must never become the field label.
const bareOption = /^(yes|no|true|false|male|female|other|none|decline( to (self )?identify)?|i don'?t wish to answer|prefer not to say)$/i;

function groupLabel(element: HTMLElement) {
  if (element instanceof HTMLInputElement && element.name === 'communicationConsent') {
    return cleanLabelText(element.closest(questionContainer)?.querySelector('.ashby-application-form-texting-consent-description [role="textbox"]')?.textContent) || 'Text message consent';
  }
  const group = element.closest('fieldset, [role="radiogroup"], [role="group"]');
  if (!group) return '';
  const labelledBy = group.getAttribute('aria-labelledby')?.split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent).join(' ') ?? '';
  return cleanLabelText(group.querySelector('legend')?.textContent)
    || cleanLabelText(group.getAttribute('aria-label'))
    || cleanLabelText(labelledBy);
}

// Portals repeat a question in several places and end with an internal id. The applicant
// reads the first piece of human text, so that is what the panel shows and matching uses.
function labelFor(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  if (element instanceof HTMLInputElement && element.type === 'file') {
    const heading = groupLabel(element) || questionTitle(element);
    if (/\b(resume|cv|curriculum)\b/i.test(heading)) return heading;
    if (/resume|curriculum|^cv$/i.test(`${element.id} ${element.name}`.trim())) return 'Resume/CV';
  }
  const options = [
    element instanceof HTMLInputElement && element.type === 'radio' ? groupLabel(element) : '',
    element instanceof HTMLInputElement && element.type === 'radio' ? questionTitle(element) : '',
    ...(element.labels ? [...element.labels].map((label) => label.textContent) : []),
    groupLabel(element),
    ...(element.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '') ?? []),
    element.getAttribute('aria-label') ?? '',
    questionTitle(element),
    element.getAttribute('placeholder') ?? '',
    (element.name ?? '').replace(/^_+/, '').replace(/_/g, ' '),
    element.id.replace(/^_+/, '').replace(/_/g, ' '),
  ].map(cleanLabelText).filter(Boolean);
  const preferred = options.find((text) => !bareOption.test(text)) ?? options[0] ?? '';
  return isWeakFieldLabel(preferred) ? questionTitle(element) || preferred : preferred;
}

const MONTH_NUMBERS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
  MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
const stateCodeByName: Record<string, string> = Object.fromEntries(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));

function normalizeOption(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function stableFieldId(label: string, identity: string, occurrence: number) {
  let hash = 2166136261;
  for (const char of `${label}|${identity}|${occurrence}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `applyai-${(hash >>> 0).toString(36)}`;
}

function monthValue(value: string) {
  const clean = value.trim();
  if (/^\d{4}-\d{2}$/.test(clean)) return clean;
  const monthYear = clean.match(/^([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
  if (monthYear) {
    const month = MONTH_NUMBERS[monthYear[1].slice(0, 3).toLowerCase()];
    if (month) return `${monthYear[2]}-${month}`;
  }
  const numeric = clean.match(/^(\d{1,2})\s*[/-]\s*(\d{4})$/);
  if (numeric) {
    const month = Number(numeric[1]);
    if (month >= 1 && month <= 12) return `${numeric[2]}-${String(month).padStart(2, '0')}`;
  }
  return undefined;
}

function dateValue(value: string) {
  const clean = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const month = monthValue(clean);
  return month ? `${month}-01` : undefined;
}

function optionEquivalents(value: string) {
  const raw = value.trim();
  const equivalents = new Set([normalizeOption(raw)]);
  const stateName = US_STATES[raw.toUpperCase()];
  if (stateName) equivalents.add(normalizeOption(stateName));
  const stateCode = stateCodeByName[raw.toLowerCase()];
  if (stateCode) equivalents.add(normalizeOption(stateCode));
  if (/^(us|usa|u s|united states|united states of america)$/i.test(raw)) ['us', 'usa', 'unitedstates', 'unitedstatesofamerica'].forEach((item) => equivalents.add(item));
  if (/^(uk|u k|united kingdom|great britain)$/i.test(raw)) ['uk', 'unitedkingdom', 'greatbritain'].forEach((item) => equivalents.add(item));
  return equivalents;
}

function findOption(options: HTMLOptionElement[], value: string) {
  const equivalents = optionEquivalents(value);
  return options.find((option) => equivalents.has(normalizeOption(option.label || option.text)) || equivalents.has(normalizeOption(option.value)));
}

function visibleControl(element: HTMLElement) {
  if (element.closest('[hidden], [aria-hidden="true"]')) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

function activateControl(element: HTMLElement) {
  const pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  element.dispatchEvent(new pointer('pointerdown', { bubbles: true, cancelable: true, button: 0, buttons: 1 }));
  const mayFocus = element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1 }));
  if (mayFocus && element.isConnected) element.focus({ preventScroll: true });
  element.dispatchEvent(new pointer('pointerup', { bubbles: true, cancelable: true, button: 0, buttons: 0 }));
  element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0 }));
  element.click();
}

function controlOptions(element: HTMLElement): HTMLElement[] {
  const selector = '[role="option"], [role="menuitemradio"], [role="menuitem"], [data-option], [class*="_option_"]';
  const collect = (scope: ParentNode) => [...scope.querySelectorAll<HTMLElement>(selector)].filter((option) => option.getAttribute('aria-disabled') !== 'true' && !option.matches(':disabled') && !option.closest('.ashby-application-form-input-yesno') && visibleControl(option));
  // React/portal menus may attach aria-controls only after opening. Re-read it
  // on every poll, and follow every referenced popup instead of a stale ID.
  const ids = `${element.getAttribute('aria-controls') ?? ''} ${element.getAttribute('aria-owns') ?? ''}`.trim().split(/\s+/).filter(Boolean);
  const linked = ids.flatMap((id) => { const scope = document.getElementById(id); return scope ? collect(scope) : []; });
  if (ids.length) return linked;
  const local = element.closest(`${questionContainer}, .select-shell, .select`);
  const inside = local ? collect(local) : [];
  if (inside.length || local?.querySelector('[role="listbox"], [role="menu"]')) return inside;
  if (element.getAttribute('aria-expanded') === 'false') return [];
  const popupGroups = [...document.querySelectorAll<HTMLElement>('[role="listbox"], [role="menu"]')].filter(visibleControl).map(collect).filter((options) => options.length);
  if (popupGroups.length === 1) return popupGroups[0];
  const options = collect(document);
  const groups = new Set(options.map((option) => option.closest('[role="listbox"], [role="menu"]') ?? option.parentElement));
  // Only one visible unowned menu can safely belong to the active control.
  return groups.size === 1 ? options : [];
}

function selectedChoice(element: HTMLElement) {
  if (/(?:not[-_\s]|un)(?:selected|checked|active)/i.test(element.className)) return false;
  return element.getAttribute('aria-pressed') === 'true' || element.getAttribute('aria-checked') === 'true'
    || element.getAttribute('aria-selected') === 'true' || /^(checked|selected|on)$/.test(element.getAttribute('data-state') ?? '')
    || /(?:^|[\s_-])(selected|checked|active)(?:[\s_-]|$)/i.test(element.className);
}

async function closeListbox(element: HTMLElement) {
  // Frameworks commit Escape/blur handlers asynchronously. Clicking immediately
  // after Escape can reopen the menu that the queued handler just closed.
  if (element.getAttribute('aria-expanded') !== 'false') {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  element.blur();
  await new Promise((resolve) => setTimeout(resolve, 50));
  // Text comboboxes open on focus/mousedown; clicking them is not a safe close.
  if (element instanceof HTMLButtonElement && element.getAttribute('aria-expanded') === 'true') {
    activateControl(element);
    await new Promise((resolve) => setTimeout(resolve, 50));
    element.blur();
  }
}

function controlLabel(element: HTMLElement) {
  const ids = element.getAttribute('aria-labelledby')?.split(/\s+/) ?? [];
  const labelled = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
  const external = element.id ? [...document.querySelectorAll<HTMLLabelElement>('label[for]')].find((label) => label.htmlFor === element.id)?.textContent : '';
  return cleanLabelText(element.getAttribute('aria-label') || labelled || external || element.textContent || element.getAttribute('data-option') || element.getAttribute('value'));
}

function scanNativeFields(): DetectedField[] {
  const elements = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')]
    .filter((element) => {
      const label = labelFor(element).toLowerCase();
      return !element.disabled && !element.matches('input[type="search"], input[type="password"], .iti__search-input') && !element.closest('[hidden], [aria-hidden="true"]') && element.type !== 'hidden' && element.type !== 'submit' && element.type !== 'button' && element.type !== 'reset'
        && !element.closest('.ashby-application-form-autofill-input-root, .ashby-application-form-input-yesno, .grecaptcha-badge')
        && !/\b(search|newsletter|job alert|subscribe)\b/.test(label);
    });
  const radioGroups = new Map<string, HTMLInputElement[]>();
  for (const element of elements) {
    if (element instanceof HTMLInputElement && element.type === 'radio' && element.name) {
      radioGroups.set(element.name, [...(radioGroups.get(element.name) ?? []), element]);
    }
  }
  const handledGroups = new Set<string>();
  const checkboxGroups = new Map<HTMLElement, HTMLInputElement[]>();
  for (const element of elements) {
    if (!(element instanceof HTMLInputElement) || element.type !== 'checkbox') continue;
    const group = element.closest<HTMLElement>('.ashby-application-form-input-checkbox-group, fieldset, [role="group"], li.application-question');
    if (!group || !(groupLabel(element) || questionTitle(element))) continue;
    if ([...group.querySelectorAll('input, textarea, select')].some((control) => !(control instanceof HTMLInputElement) || control.type !== 'checkbox')) continue;
    checkboxGroups.set(group, [...(checkboxGroups.get(group) ?? []), element]);
  }
  const handledCheckboxGroups = new Set<HTMLElement>();
  const fields: DetectedField[] = [];
  for (const element of elements) {
    const checkboxGroup = element instanceof HTMLInputElement && element.type === 'checkbox' ? element.closest<HTMLElement>('.ashby-application-form-input-checkbox-group, fieldset, [role="group"], li.application-question') : null;
    const checkboxes = checkboxGroup ? checkboxGroups.get(checkboxGroup) ?? [] : [];
    if (checkboxGroup && checkboxes.length > 1) {
      if (handledCheckboxGroups.has(checkboxGroup)) continue;
      handledCheckboxGroups.add(checkboxGroup);
      const label = groupLabel(element) || questionTitle(element);
      const id = stableFieldId(label, checkboxGroup.id || checkboxes[0].name || 'checkbox-group', fields.filter((field) => field.label === label).length);
      checkboxes.forEach((member) => member.setAttribute('data-applyai-field', id));
      const selected = checkboxes.filter((member) => member.checked).map(optionLabel);
      fields.push({ id, label, type: 'checkbox-group', options: checkboxes.map(optionLabel), description: descriptionFor(element),
        required: checkboxes.some((member) => member.required) || checkboxGroup.getAttribute('aria-required') === 'true' || Boolean(checkboxGroup.querySelector('.ashby-application-form-question-title[class*="_required_"], .application-label .required')),
        currentValue: selected.length || checkboxGroup.hasAttribute('data-applyai-selection-set') ? JSON.stringify(selected) : '',
        selector: `[data-applyai-field="${id}"]` });
      continue;
    }
    const groupKey = element instanceof HTMLInputElement && element.type === 'radio' && element.name ? element.name : '';
    if (groupKey && handledGroups.has(groupKey)) continue;
    const label = labelFor(element);
    const occurrence = fields.filter((field) => field.label === label).length;
    const id = stableFieldId(label, element.id || element.name || element.type, occurrence);
    const members = groupKey ? radioGroups.get(groupKey) ?? [element] : [element];
    members.forEach((member) => member.setAttribute('data-applyai-field', id));
    if (groupKey) handledGroups.add(groupKey);
    const options = element instanceof HTMLSelectElement
      ? [...element.options].filter((option) => option.value).map((option) => (option.label || option.text).trim())
      : groupKey ? members.map((member) => optionLabel(member as HTMLInputElement)).filter(Boolean) : [];
    fields.push({
      id,
      label,
      description: descriptionFor(element),
      type: groupKey ? 'radio' : element.getAttribute('role') === 'combobox' ? 'select' : element instanceof HTMLInputElement ? element.type : element instanceof HTMLSelectElement ? element.multiple ? 'select-multiple' : 'select' : 'textarea',
      required: members.some((member) => member.required || member.getAttribute('aria-required') === 'true') || Boolean(element.closest(questionContainer)?.querySelector('.ashby-application-form-question-title[class*="_required_"]')) || Boolean(element.closest('li.application-question')?.querySelector('.application-label .required')),
      options: options.length ? options : JSON.parse(element.getAttribute('data-applyai-options') || '[]'),
      section: cleanLabelText(element.closest('fieldset, section')?.querySelector('legend, h2, h3')?.textContent),
      currentValue: element.getAttribute('role') === 'combobox' || element.hasAttribute('aria-autocomplete') ? selectedControlValue(element) : element instanceof HTMLInputElement && element.type === 'radio' ? (members.find((member) => (member as HTMLInputElement).checked) ? optionLabel(members.find((member) => (member as HTMLInputElement).checked) as HTMLInputElement) : '') : element instanceof HTMLSelectElement ? element.multiple ? element.selectedOptions.length ? JSON.stringify([...element.selectedOptions].map((option) => option.label || option.text)) : '' : element.selectedOptions[0]?.value ? (element.selectedOptions[0].label || element.selectedOptions[0].text) : '' : element instanceof HTMLInputElement && element.type === 'checkbox' ? element.checked ? 'true' : '' : element.value,
      maxLength: element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.maxLength >= 0 ? element.maxLength : undefined : undefined,
      min: element.getAttribute('min') || undefined,
      max: element.getAttribute('max') || undefined,
      pattern: element.getAttribute('pattern') || undefined,
      selector: `[data-applyai-field="${id}"]`,
    });
  }
  for (const element of document.querySelectorAll<HTMLElement>('[role="combobox"]:not(input):not(select):not(textarea), button[aria-haspopup="listbox"]')) {
    if (element.matches(':disabled, [aria-disabled="true"], input[type="search"], .iti__search-input') || !visibleControl(element) || (element instanceof HTMLButtonElement && element.form && element.type !== 'button')) continue;
    const label = questionTitle(element) || cleanLabelText(element.getAttribute('aria-label')) || cleanLabelText(element.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(' '));
    if (!label) continue;
    const id = stableFieldId(label, element.id || 'combobox', fields.filter((field) => field.label === label).length);
    element.setAttribute('data-applyai-field', id);
    fields.push({ id, label, type: 'select', required: element.getAttribute('aria-required') === 'true', description: descriptionFor(element), options: JSON.parse(element.getAttribute('data-applyai-options') || '[]'), selector: `[data-applyai-field="${id}"]`, currentValue: element.getAttribute('data-applyai-current') || '' });
  }
  return [...fields, ...scanChoiceGroups(fields.length)];
}

let extractedFields: DetectedField[] | undefined;
function selectedControlValue(element: HTMLElement) {
  for (let parent = element.parentElement, depth = 0; parent && depth < 5; parent = parent.parentElement, depth++) {
    if ([...parent.querySelectorAll('[role="combobox"], [aria-autocomplete]')].some((control) => control !== element)) break;
    const selected = parent.querySelector<HTMLElement>('[class*="singleValue"], [class*="single-value"], [data-selected-value]');
    if (selected && cleanLabelText(selected.textContent)) {
      const flag = countryFlag(selected);
      const labels: { flag: string; label: string }[] = JSON.parse(element.getAttribute('data-applyai-country-options') || '[]');
      return (flag && labels.find((option) => option.flag === flag)?.label) || cleanLabelText(selected.textContent);
    }
  }
  return element.getAttribute('data-applyai-current') || '';
}

function countryFlag(element: HTMLElement) {
  return [...(element.querySelector('.iti__flag')?.classList ?? [])].find((name) => /^iti__[a-z]{2}$/.test(name)) || '';
}

function scanFields(): DetectedField[] {
  const native = scanNativeFields();
  if (!extractedFields) return native;
  const used = new Set<string>();
  const normalized = extractedFields.flatMap((field) => {
    const sources = (field.sourceIds ?? []).map((id) => native.find((item) => item.id === id));
    if (!sources.length || sources.some((source) => !source)) return [];
    const elements = sources.flatMap((source) => [...document.querySelectorAll<HTMLElement>(source!.selector)]);
    sources.forEach((source) => used.add(source!.id));
    elements.forEach((element) => element.setAttribute('data-applyai-field', field.id));
    const selected = elements.filter((element): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === 'checkbox' && element.checked).map(optionLabel);
    const value = field.type === 'checkbox-group' ? selected.length ? JSON.stringify(selected) : sources[0]!.currentValue === '[]' ? '[]' : '' : sources[0]!.currentValue;
    return [{ ...field, currentValue: value, selector: `[data-applyai-field="${field.id}"]` }];
  });
  return [...normalized, ...native.filter((field) => !used.has(field.id))];
}

function captureApplication() {
  const fields = scanNativeFields();
  const contexts = new Map<HTMLElement, string>();
  const captured = fields.map((field) => {
    const control = document.querySelector<HTMLElement>(field.selector);
    const group = control?.closest<HTMLElement>('fieldset, [role="group"], [data-field-path], .field, .form-field, .ashby-application-form-field-entry, li.application-question, .application-question') ?? control?.parentElement?.parentElement;
    if (group && !contexts.has(group)) contexts.set(group, `context-${contexts.size}`);
    return { ...field, contextId: group ? contexts.get(group) : field.id, context: cleanLabelText(group?.textContent).slice(0, 6000) };
  });
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('script, style, svg, nav, footer, #applyai-question-bots, [hidden], [aria-hidden="true"]').forEach((node) => node.remove());
  const text = copy.innerText || copy.textContent || '';
  return { frameId: 0, text: text.replace(/[ \t]+/g, ' ').trim(), fields: captured };
}

// Ashby uses buttons backed by a checkbox. Other sites expose explicit radio groups.
// Restrict scanning to those containers and exclude any button that could submit a form.
function scanChoiceGroups(startIndex: number): DetectedField[] {
  const groups = [...document.querySelectorAll<HTMLElement>('.ashby-application-form-input-yesno, [role="radiogroup"], form fieldset:not(:has([role="radiogroup"]))')];
  const fields: DetectedField[] = [];
  for (const group of groups) {
    if (!visibleControl(group)) continue;
    if (!group.matches('.ashby-application-form-input-yesno') && [...group.querySelectorAll<HTMLElement>('input[data-applyai-field], textarea[data-applyai-field], select[data-applyai-field]')].some(visibleControl)) continue;
    const buttons = [...group.querySelectorAll<HTMLElement>('button, [role="radio"]')]
      .filter((button) => {
        if (button instanceof HTMLButtonElement && (button.disabled || (button.form && button.type !== 'button'))) return false;
        const text = controlLabel(button);
        return text.length > 0 && text.length <= 1000;
      });
    if (buttons.length < 2 || buttons.length > 200) continue;
    const label = questionTitle(group) || cleanLabelText(group.getAttribute('aria-label'))
      || cleanLabelText(group.querySelector('legend')?.textContent)
      || cleanLabelText(group.previousElementSibling?.textContent)
      || cleanLabelText(group.parentElement?.querySelector('label, legend, h3, p')?.textContent);
    if (!label) continue;
    const id = stableFieldId(label, 'choice', fields.filter((field) => field.label === label).length);
    buttons.forEach((button) => button.setAttribute('data-applyai-field', id));
    fields.push({
      id,
      label,
      description: descriptionFor(group),
      type: 'choice',
      required: group.getAttribute('aria-required') === 'true' || Boolean(group.closest(questionContainer)?.querySelector('[class*="_required_"]')),
      options: buttons.map(controlLabel),
      currentValue: buttons.filter(selectedChoice).length === 1 ? controlLabel(buttons.find(selectedChoice)!) : '',
      selector: `[data-applyai-field="${id}"]`,
    });
  }
  return fields;
}

function applicationFrameOrigins(): string[] {
  const knownAtsHost = /(^|\.)(greenhouse\.io|ashbyhq\.com|lever\.co|myworkdayjobs\.com|smartrecruiters\.com|jobvite\.com|icims\.com|bamboohr\.com|workable\.com|recruitingbypaycor\.com)$/i;
  const applicationHint = /greenhouse|ashby|lever|workday|smartrecruiters|jobvite|icims|bamboohr|workable|job.?application|application.?form|apply.?form/i;
  return [...new Set([...document.querySelectorAll<HTMLIFrameElement>('iframe[src]')].flatMap((frame) => {
    try {
      const url = new URL(frame.getAttribute('src') ?? '', location.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin === location.origin) return [];
      const hint = [frame.id, frame.name, frame.title, url.hostname, url.pathname].join(' ');
      return knownAtsHost.test(url.hostname) || applicationHint.test(hint) ? [url.origin] : [];
    } catch { return []; }
  }))];
}

async function scoutCustomOptions(mode: 'all' | 'missing' = 'all') {
  for (const element of document.querySelectorAll<HTMLElement>('[role="combobox"], [aria-autocomplete], button[aria-haspopup="listbox"]')) {
    if (element.matches(':disabled, [aria-disabled="true"], input[type="search"], .iti__search-input') || !visibleControl(element) || (element instanceof HTMLButtonElement && element.form && element.type !== 'button')) continue;
    if (mode === 'missing') {
      const cached = element.getAttribute('data-applyai-options');
      if (cached && cached !== '[]') continue;
    }
    const wasOpen = element.getAttribute('aria-expanded') === 'true';
    element.removeAttribute('data-applyai-current');
    if (!wasOpen) {
      element.focus();
      activateControl(element);
      if (element.getAttribute('aria-expanded') !== 'true') {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
        element.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
      }
    }
    let options: HTMLElement[] = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      options = controlOptions(element);
      if (options.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    element.setAttribute('data-applyai-options', JSON.stringify(options.map(controlLabel).filter(Boolean)));
    element.setAttribute('data-applyai-country-options', JSON.stringify(options.map((option) => ({ flag: countryFlag(option), label: controlLabel(option) })).filter((option) => option.flag)));
    const selected = options.filter((option) => option.getAttribute('aria-selected') === 'true').map(controlLabel).join(' ');
    const displayed = selectedControlValue(element) || (element instanceof HTMLInputElement ? element.value : cleanLabelText(element.textContent));
    element.setAttribute('data-applyai-current', selected || (options.some((option) => controlLabel(option) === displayed) ? displayed : ''));
    await closeListbox(element);
  }
}

function jobContext() {
  let description = document.querySelector('.ashby-job-posting-description, #content .content, [data-job-description], .posting-description, [itemprop="description"]')?.textContent?.trim() ?? '';
  let company = '';
  let role = '';
  const queue: unknown[] = [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((script) => { try { return [JSON.parse(script.textContent ?? '')]; } catch { return []; } });
  while (queue.length) {
    const item = queue.shift();
    if (Array.isArray(item)) { queue.push(...item); continue; }
    if (!item || typeof item !== 'object') continue;
    const object = item as Record<string, unknown>;
    if ([object['@type']].flat().includes('JobPosting')) {
      if (!description && typeof object.description === 'string') description = new DOMParser().parseFromString(object.description, 'text/html').body.textContent?.trim() ?? '';
      role = typeof object.title === 'string' ? object.title : '';
      const organization = object.hiringOrganization as { name?: string } | undefined;
      company = typeof organization?.name === 'string' ? organization.name : '';
      break;
    }
    if (object['@graph']) queue.push(object['@graph']);
  }
  const jobLink = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((link) => /^(?:view|back to|read|see) (?:the )?(?:job|position)(?: description| posting| details)?$/i.test(cleanLabelText(link.textContent)) && new URL(link.href, location.href).origin === location.origin);
  const jobUrl = jobLink?.href || (location.hostname === 'jobs.ashbyhq.com' && /\/application\/?$/.test(location.pathname) ? `${location.origin}${location.pathname.replace(/\/application\/?$/, '')}` : location.hostname === 'jobs.lever.co' && /\/apply\/?$/.test(location.pathname) ? `${location.origin}${location.pathname.replace(/\/apply\/?$/, '')}` : undefined);
  return { description, company, role, jobUrl };
}

function readJobPage(): ApplicationScan {
  const title = document.title;
  const context = inferContentPageContext(location.hostname, title, document.querySelector('h1')?.textContent ?? '');
  const job = jobContext();
  return {
    fields: [],
    title,
    url: location.href,
    applicationFrameOrigins: applicationFrameOrigins(),
    ...context,
    ...job,
    company: job.company || context.company,
    role: job.role || context.role,
  };
}

let jobrightCapture: { channel: string; url?: string; stop: () => void } | null = null;
// Keep this value in sync with jobright.ts.
const JOBRIGHT_CAPTURE_SOURCE = 'applyai-jobright-capture';

function listenForJobrightDestination(channel: string) {
  jobrightCapture?.stop();
  const capture: { channel: string; url?: string; stop: () => void } = { channel, stop: () => undefined };
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data as { source?: string; channel?: string; url?: string } | null;
    if (data?.source !== JOBRIGHT_CAPTURE_SOURCE || data.channel !== channel || typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url)) return;
    if (!capture.url) capture.url = data.url;
  };
  window.addEventListener('message', onMessage);
  capture.stop = () => {
    window.removeEventListener('message', onMessage);
    if (jobrightCapture === capture) jobrightCapture = null;
  };
  jobrightCapture = capture;
  return capture;
}

async function clickJobrightApply(channel: string) {
  const button = findApplyButton(document);
  if (!button) return { clicked: false, error: 'No Apply button was found on this JobRight page.' };
  const capture = channel ? listenForJobrightDestination(channel) : null;
  button.click();
  if (!capture) return { clicked: true };
  const started = Date.now();
  while (!capture.url && Date.now() - started < 2000) await new Promise((resolve) => setTimeout(resolve, 50));
  const capturedUrl = capture.url;
  capture.stop();
  return { clicked: true, capturedUrl };
}

function disarmJobrightCapture(channel: string) {
  jobrightCapture?.stop();
  window.postMessage({ source: JOBRIGHT_CAPTURE_SOURCE, channel, stop: true }, location.origin);
}

function readJobrightMessage() {
  if (!isJobrightJobUrl(location.href)) return { job: null, applyAvailable: false };
  return readJobrightJob(document, location.href);
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const setter = element instanceof HTMLInputElement ? HTMLInputElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(setter, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

// Custom dropdowns keep their truth in a listbox, not in the input's value: typing a location
// leaves the field unset until an option is actually chosen.
async function pickListOption(element: HTMLElement, value: string, showSteps = false) {
  const isCombobox = /\bcombobox\b/i.test(element.getAttribute('role') ?? '') || element.hasAttribute('aria-autocomplete') || element.getAttribute('aria-haspopup') === 'listbox';
  if (!isCombobox) return false;
  const wanted = optionEquivalents(value);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const options = controlOptions(element);
    // Geographic suggestions may spell out a state or country. Accept only a unique
    // match for all saved components, never the first city with the same name.
    const parts = value.split(',').map((part) => optionEquivalents(part));
    const locations = options.filter((item) => {
      const offered = controlLabel(item).split(',').map((part) => normalizeOption(part));
      return offered.length >= parts.length && parts.every((part, index) => part.has(offered[index]));
    });
    const option = options.find((item) => wanted.has(normalizeOption(controlLabel(item))))
      ?? (locations.length === 1 ? locations[0] : undefined);
    if (option) {
      if (showSteps) { option.scrollIntoView?.({ block: 'nearest' }); await new Promise((resolve) => setTimeout(resolve, 450)); }
      const offered = controlLabel(option);
      activateControl(option);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const selected = option.getAttribute('aria-selected') === 'true';
      const displayed = selectedControlValue(element) || (element instanceof HTMLInputElement ? element.value : cleanLabelText(element.textContent));
      const closed = element.getAttribute('aria-expanded') === 'false' || !option.isConnected;
      const accepted = selected || (closed && (wanted.has(normalizeOption(displayed)) || normalizeOption(displayed) === normalizeOption(offered)));
      if (accepted) element.setAttribute('data-applyai-current', offered);
      await closeListbox(element);
      return accepted;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // A stale or unsupported proposal must not strand the application page in an
  // open menu. Otherwise the next field can open another menu on top of it.
  await closeListbox(element);
  return false;
}

async function attachResume(element: HTMLInputElement, data: string, name: string) {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], name, { type: 'application/pdf' }));
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')?.set?.call(element, transfer.files);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  return element.files?.[0]?.name === name;
}

let fillPaused = false;
let fillStopped = false;
let fillQueue: Promise<unknown> = Promise.resolve();
const userEditedFields = new Set<string>();

function enqueueFill<T>(work: () => Promise<T>): Promise<T> {
  const next = fillQueue.catch(() => undefined).then(work);
  fillQueue = next;
  return next;
}

interface SingleFillRequest {
  fieldId: string;
  value: string;
  expectedCurrentValue?: string;
  showSteps?: boolean;
  resume?: { fieldId: string; data: string; name: string };
}

function liveControlChanged(fieldId: string, elements: HTMLElement[], expectedCurrentValue?: string) {
  if (expectedCurrentValue === undefined) return false;
  if (!expectedCurrentValue) return currentFieldHasAnswer(fieldId);
  const first = elements[0];
  if (first instanceof HTMLInputElement && !['checkbox', 'radio', 'file'].includes(first.type)) return first.value !== expectedCurrentValue;
  if (first instanceof HTMLTextAreaElement || (first instanceof HTMLSelectElement && !first.multiple)) return first.value !== expectedCurrentValue;
  return false;
}

async function fillSingleField(request: SingleFillRequest) {
  return enqueueFill(async () => {
    const { fieldId, value, expectedCurrentValue, showSteps, resume } = request;
    while (fillPaused && !fillStopped) await new Promise((resolve) => setTimeout(resolve, 100));
    if (fillStopped) return { filled: 0, failed: [fieldId], stopped: true, skipped: true, reason: 'stopped', outcomes: { [fieldId]: 'skipped' as const } };
    if (userEditedFields.has(fieldId)) return { filled: 0, failed: [] as string[], stopped: false, skipped: true, reason: 'user_edited', outcomes: { [fieldId]: 'skipped' as const } };
    const elements = [...document.querySelectorAll<HTMLElement>(`[data-applyai-field="${CSS.escape(fieldId)}"]`)];
    if (!elements.length) return { filled: 0, failed: [fieldId], stopped: false, skipped: true, reason: 'missing_control', outcomes: { [fieldId]: 'skipped' as const } };
    if (!resume && liveControlChanged(fieldId, elements, expectedCurrentValue)) {
      return { filled: 0, failed: [] as string[], stopped: false, skipped: true, reason: 'user_edited', outcomes: { [fieldId]: 'skipped' as const } };
    }
    const values = value ? { [fieldId]: value } : {};
    const result = await fillFields(values, resume, Boolean(showSteps), false);
    const failed = result.failed.includes(fieldId);
    return {
      ...result,
      skipped: false,
      outcomes: { [fieldId]: failed ? ('failed' as const) : ('verified' as const) },
    };
  });
}

async function fillFields(values: Record<string, string>, resume?: { fieldId: string; data: string; name: string }, showSteps = false, resetControls = true) {
  if (resetControls) { fillPaused = false; fillStopped = false; }
  if (showSteps && !document.getElementById('applyai-step-style')) { const style = document.createElement('style'); style.id = 'applyai-step-style'; style.textContent = '[data-applyai-filling]{outline:3px solid #43815d!important;outline-offset:4px!important}'; document.head.append(style); }
  let filled = 0;
  const failed: string[] = [];
  const checks = new Map<string, () => boolean>();
  for (const [id, value] of Object.entries(values)) {
    while (fillPaused && !fillStopped) await new Promise((resolve) => setTimeout(resolve, 100));
    if (fillStopped) { failed.push(id); continue; }
    if (showSteps) void chrome.runtime.sendMessage({ type: 'APPLYAI_STEP_PROGRESS', text: `Filling question ${Object.keys(values).indexOf(id) + 1} of ${Object.keys(values).length}…` }).catch(() => undefined);
    const before = filled;
    try {
      const elements = [...document.querySelectorAll<HTMLElement>(`[data-applyai-field="${CSS.escape(id)}"]`)];
      const first = elements[0];
      if (!first || !value || first.matches(':disabled, [aria-disabled="true"]')) continue;
      if (showSteps) { first.setAttribute('data-applyai-filling', 'true'); first.scrollIntoView?.({ behavior: 'smooth', block: 'center' }); first.focus({ preventScroll: true }); await new Promise((resolve) => setTimeout(resolve, 450)); }
      if (first.matches('button, [role="radio"]') && first.getAttribute('role') !== 'combobox' && first.getAttribute('aria-haspopup') !== 'listbox') {
        const wanted = optionEquivalents(value);
        const choice = elements.find((element) => wanted.has(normalizeOption(controlLabel(element))));
        if (!choice || (choice instanceof HTMLButtonElement && choice.form && choice.type !== 'button')) continue;
        activateControl(choice);
        checks.set(id, () => choice.isConnected && selectedChoice(choice) && !elements.some((peer) => peer !== choice && selectedChoice(peer)));
        filled += 1;
        continue;
      }
      if (first instanceof HTMLInputElement && first.type === 'radio') {
        const wanted = optionEquivalents(value);
        const selected = elements.find((element) => element instanceof HTMLInputElement && element.type === 'radio' && (wanted.has(normalizeOption(element.value)) || wanted.has(normalizeOption(optionLabel(element)))));
        if (!(selected instanceof HTMLInputElement)) continue;
        selected.click();
        if (!selected.checked) continue;
        checks.set(id, () => selected.isConnected && selected.checked && selected.getAttribute('aria-invalid') !== 'true');
        filled += 1;
        continue;
      }
      if (first instanceof HTMLInputElement && first.type === 'checkbox') {
        if (elements.length > 1) {
          const selected: unknown = JSON.parse(value);
          const boxes = elements.filter((element): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === 'checkbox');
          if (!Array.isArray(selected) || !selected.every((item) => typeof item === 'string' && boxes.some((box) => optionLabel(box) === item)) || new Set(selected).size !== selected.length) continue;
          for (const box of boxes) if (box.checked !== selected.includes(optionLabel(box))) { box.click(); if (showSteps) await new Promise((resolve) => setTimeout(resolve, 300)); }
          const group = first.closest<HTMLElement>('.ashby-application-form-input-checkbox-group, fieldset, [role="group"]');
          group?.setAttribute('data-applyai-selection-set', 'true');
          checks.set(id, () => boxes.every((box) => box.isConnected && box.checked === selected.includes(optionLabel(box)) && box.getAttribute('aria-invalid') !== 'true') && group?.getAttribute('aria-invalid') !== 'true');
          filled += 1;
          continue;
        }
        if (!['true', 'false'].includes(value)) continue;
        if (first.checked !== (value === 'true')) first.click();
        checks.set(id, () => first.isConnected && first.checked === (value === 'true') && first.checkValidity());
        filled += 1;
        continue;
      }
      if (first instanceof HTMLSelectElement && first.multiple) {
        const selected: unknown = JSON.parse(value);
        const options = [...first.options].filter((option) => option.value && !option.disabled);
        if (!Array.isArray(selected) || !selected.every((label) => typeof label === 'string' && options.some((option) => (option.label || option.text) === label))) continue;
        for (const option of options) option.selected = selected.includes(option.label || option.text);
        first.dispatchEvent(new Event('input', { bubbles: true })); first.dispatchEvent(new Event('change', { bubbles: true }));
        checks.set(id, () => first.isConnected && options.every((option) => option.selected === selected.includes(option.label || option.text)) && first.checkValidity());
        filled += 1; continue;
      }
      if (first instanceof HTMLInputElement && ['file', 'password'].includes(first.type)) continue;
      if (first instanceof HTMLInputElement && first.type === 'number' && !/^-?\d+(?:\.\d+)?$/.test(value.trim())) continue;
      let expected = value;
      if (first instanceof HTMLSelectElement) {
        const option = findOption([...first.options].filter((item) => item.value), value);
        if (!option) continue;
        const size = first.size;
        if (showSteps) { first.size = Math.min(6, first.options.length); await new Promise((resolve) => setTimeout(resolve, 450)); }
        setValue(first, option.value);
        if (showSteps) { await new Promise((resolve) => setTimeout(resolve, 350)); first.size = size; }
        expected = option.value;
      } else if (first instanceof HTMLInputElement && first.type === 'date') {
        const date = dateValue(value);
        if (!date) continue;
        setValue(first, date);
        expected = date;
      } else if (first instanceof HTMLInputElement && first.type === 'month') {
        const month = monthValue(value);
        if (!month) continue;
        setValue(first, month);
        expected = month;
      } else if (first instanceof HTMLInputElement && first.type === 'url' && !/^https?:\/\//i.test(value)) {
        continue;
      } else if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement || first instanceof HTMLSelectElement) {
        first.focus();
        if ((first.getAttribute('role') === 'combobox' || first.hasAttribute('aria-autocomplete')) && first.getAttribute('aria-expanded') !== 'true') activateControl(first);
        if (showSteps && !first.hasAttribute('aria-autocomplete') && first.getAttribute('role') !== 'combobox') {
          for (let length = 0; length < value.length; length += Math.max(1, Math.ceil(value.length / 35))) { setValue(first, value.slice(0, length)); await new Promise((resolve) => setTimeout(resolve, 25)); }
        }
        setValue(first, value);
        if (first.getAttribute('role') === 'combobox' || first.hasAttribute('aria-autocomplete')) {
          if (!await pickListOption(first, value, showSteps)) continue;
          expected = selectedControlValue(first);
        }
      } else if (first.getAttribute('role') === 'combobox' || first.getAttribute('aria-haspopup') === 'listbox') {
        activateControl(first);
        if (!await pickListOption(first, value, showSteps)) continue;
        checks.set(id, () => first.isConnected && first.getAttribute('aria-invalid') !== 'true' && (first.getAttribute('aria-expanded') === 'false' || cleanLabelText(first.textContent) === value));
        filled += 1;
        continue;
      } else {
        continue;
      }
      if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement || first instanceof HTMLSelectElement) {
        // Read again after all handlers have run, including asynchronous resets.
        const control = first;
        checks.set(id, () => control.isConnected && (control.getAttribute('role') === 'combobox' || control.hasAttribute('aria-autocomplete') ? selectedControlValue(control) === expected : control.value === expected && control.checkValidity()) && control.getAttribute('aria-invalid') !== 'true');
      }
      filled += 1;
    } catch {
      // Keep other answers available when one widget rejects a value.
    } finally {
      if (showSteps) await new Promise((resolve) => setTimeout(resolve, 350));
      document.querySelectorAll('[data-applyai-filling]').forEach((control) => control.removeAttribute('data-applyai-filling'));
      if (filled === before) failed.push(id);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  for (const [id, verify] of checks) {
    if (!verify() && !failed.includes(id)) { filled -= 1; failed.push(id); }
  }
  if (resume && !fillStopped) {
    try {
      const field = document.querySelector<HTMLInputElement>(`[data-applyai-field="${CSS.escape(resume.fieldId)}"]`);
      if (field?.type === 'file' && await attachResume(field, resume.data, resume.name)) filled += 1;
      else failed.push(resume.fieldId);
    } catch { failed.push(resume.fieldId); }
  }
  return { filled, failed, stopped: fillStopped, outcomes: Object.fromEntries(Object.keys(values).map((id) => [id, failed.includes(id) ? 'failed' : 'verified'])) };
}

function fieldsForHistory(fields: DetectedField[], form?: HTMLFormElement) {
  return fields.flatMap((field) => {
    const control = document.querySelector<HTMLElement>(field.selector);
    if (form && (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement ? control.form : control?.closest('form')) !== form) return [];
    if (control instanceof HTMLInputElement && control.type === 'file') {
      return [{ ...field, currentValue: control.files?.length ? JSON.stringify([...control.files].map((file) => file.name)) : '' }];
    }
    return [field];
  });
}

async function captureApplicationSubmission(fields: DetectedField[], form: HTMLFormElement): Promise<boolean> {
  const questions = applicationAnswers(fieldsForHistory(fields, form));
  if (!questions.length) return false;
  return await chrome.runtime.sendMessage({ type: 'APPLYAI_CAPTURE_SUBMISSION', questions }) === true;
}

function isApplicationSubmitButton(button: HTMLButtonElement | HTMLInputElement) {
  return button.type !== 'reset' && visibleControl(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
    && /^(submit(?: (?:your )?application)?|send application|apply(?: now)?)$/i.test(cleanLabelText(button instanceof HTMLInputElement ? button.value : controlLabel(button)));
}

async function submitApplication(expected: DetectedField[]) {
  const current = scanFields();
  if (!expected.length || current.length !== expected.length || current.some((field) => {
    const previous = expected.find((item) => item.id === field.id);
    return !previous || Object.entries(field).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(previous[key as keyof DetectedField]));
  })) throw new Error('The application changed. Scan, review and fill it again before submitting.');
  const forms = new Set(current.map((field) => {
    const control = document.querySelector<HTMLElement>(`[data-applyai-field="${CSS.escape(field.id)}"]`);
    return control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement ? control.form : control?.closest('form');
  }));
  const form = forms.size === 1 ? [...forms][0] : undefined;
  if (!form) throw new Error('Could not identify one application form. Submit directly on the job site.');
  if (!form.reportValidity() || form.querySelector('[aria-invalid="true"]')) throw new Error('The job site reports missing or invalid answers. Review the application before submitting.');
  const buttons = [...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="submit"]')].filter((button) =>
    button.form === form && isApplicationSubmitButton(button)
  );
  if (buttons.length !== 1) throw new Error('Could not identify one final submit button. Submit directly on the job site.');
  // Wait for the snapshot before the site can close or replace the form.
  if (!await captureApplicationSubmission(current, form).catch(() => false)) throw new Error('Could not capture the current answers. Keep the job form open and try again.');
  buttons[0].click();
  return { requested: true };
}

type UnansweredField = { id: string; label: string; reason?: string };

const unansweredTitles = new Map<HTMLElement, string | null>();

function unansweredFieldRoot(element: HTMLElement) {
  const group = element.closest<HTMLElement>('.ashby-application-form-field-entry, .ashby-application-form-input-checkbox-group, .ashby-application-form-input-yesno, [data-field-path], fieldset, [role="group"], [role="radiogroup"], .form-group, .form-field');
  return group ?? (element.parentElement && !element.parentElement.matches('form, body, html') ? element.parentElement : element);
}

function clearUnansweredField(id: string) {
  const selector = `[data-applyai-unanswered-id="${CSS.escape(id)}"]`;
  document.querySelectorAll<HTMLElement>(selector).forEach((root) => {
    root.removeAttribute('data-applyai-unanswered-id');
    root.querySelectorAll('[data-applyai-unanswered-note]').forEach((note) => note.remove());
    const title = unansweredTitles.get(root);
    if (title === null) root.removeAttribute('title');
    else if (title !== undefined) root.setAttribute('title', title);
    unansweredTitles.delete(root);
  });
  document.querySelectorAll<HTMLElement>(`[data-applyai-unanswered-field="${CSS.escape(id)}"]`).forEach((element) => element.removeAttribute('data-applyai-unanswered-field'));
}

function clearUnansweredFields() {
  document.querySelectorAll<HTMLElement>('[data-applyai-unanswered-id]').forEach((root) => {
    clearUnansweredField(root.getAttribute('data-applyai-unanswered-id')!);
  });
  document.querySelectorAll('[data-applyai-unanswered-note]').forEach((note) => note.remove());
  document.querySelectorAll<HTMLElement>('[data-applyai-unanswered-field]').forEach((element) => element.removeAttribute('data-applyai-unanswered-field'));
}

function markUnansweredFields(fields: UnansweredField[]) {
  clearUnansweredFields();
  if (!document.getElementById('applyai-unanswered-style')) {
    const style = document.createElement('style');
    style.id = 'applyai-unanswered-style';
    style.textContent = `
      [data-applyai-unanswered-id] { outline: 2px solid #c2410c !important; outline-offset: 3px !important; }
    `;
    document.head.append(style);
  }

  const unresolved: UnansweredField[] = [];
  const markedRoots = new Set<HTMLElement>();
  for (const field of fields) {
    const elements = [...document.querySelectorAll<HTMLElement>(`[data-applyai-field="${CSS.escape(field.id)}"]`)];
    const first = elements[0];
    if (!first) continue;
    const checkboxGroup = first instanceof HTMLInputElement && first.type === 'checkbox'
      ? first.closest<HTMLElement>('.ashby-application-form-input-checkbox-group, fieldset, [role="group"]') : null;
    // Unchecked alternatives are expected when another answer in this group is selected.
    if (elements.length === 1 && checkboxGroup?.querySelector('input[type="checkbox"]:checked')) continue;
    const root = checkboxGroup ?? unansweredFieldRoot(first);
    if (markedRoots.has(root)) continue;
    markedRoots.add(root);
    root.setAttribute('data-applyai-unanswered-id', field.id);
    unansweredTitles.set(root, root.getAttribute('title'));
    const label = checkboxGroup ? groupLabel(first) || questionTitle(first) || field.label : field.label;
    root.setAttribute('title', `ApplyAI: ${field.reason || 'Please complete this question on the application page.'}`);
    elements.forEach((element) => element.setAttribute('data-applyai-unanswered-field', field.id));
    unresolved.push({ ...field, label });
  }
  return unresolved;
}

function currentFieldHasAnswer(id: string) {
  const elements = [...document.querySelectorAll<HTMLElement>(`[data-applyai-field="${CSS.escape(id)}"]`)];
  if (!elements.length) return false;
  const checkbox = elements.find((element) => element instanceof HTMLInputElement && element.type === 'checkbox');
  if (checkbox) {
    const group = checkbox.closest('.ashby-application-form-input-checkbox-group, fieldset, [role="group"]');
    return group ? Boolean(group.querySelector('input[type="checkbox"]:checked')) : (checkbox as HTMLInputElement).checked;
  }
  if (elements.some((element) => element instanceof HTMLInputElement && element.type === 'radio')) return elements.some((element) => element instanceof HTMLInputElement && element.type === 'radio' && element.checked);
  const choiceElements = elements.filter((element) => element.matches('button, [role="radio"]') && element.getAttribute('role') !== 'combobox' && element.getAttribute('aria-haspopup') !== 'listbox');
  if (choiceElements.length) return choiceElements.some(selectedChoice);
  const control = elements[0];
  if (control.getAttribute('role') === 'combobox' || control.hasAttribute('aria-autocomplete') || control.getAttribute('aria-haspopup') === 'listbox') {
    return Boolean(control.getAttribute('data-applyai-current') || control.getAttribute('aria-valuetext') || [...control.querySelectorAll('[aria-selected="true"], [aria-checked="true"], [data-state="checked"]')].length);
  }
  if (control instanceof HTMLSelectElement || control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    if (control instanceof HTMLInputElement && control.type === 'file') return Boolean(control.files?.length);
    return Boolean(control.value.trim()) && control.checkValidity() && control.getAttribute('aria-invalid') !== 'true';
  }
  return Boolean(control.getAttribute('data-applyai-current') || control.getAttribute('aria-valuetext') || [...control.querySelectorAll('[aria-selected="true"], [aria-checked="true"], [data-state="checked"]')].length);
}

function clearAnsweredMarker(event: Event) {
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (event.isTrusted) {
    const editedId = target?.getAttribute('data-applyai-field') ?? target?.closest<HTMLElement>('[data-applyai-field]')?.getAttribute('data-applyai-field');
    if (editedId) userEditedFields.add(editedId);
  }
  const id = target?.getAttribute('data-applyai-unanswered-field') ?? target?.closest<HTMLElement>('[data-applyai-unanswered-id]')?.getAttribute('data-applyai-unanswered-id');
  if (id && currentFieldHasAnswer(id)) clearUnansweredField(id);
}

const contentWorld = globalThis as typeof globalThis & { __applyAiPageListenerInstalled?: boolean };
if (!contentWorld.__applyAiPageListenerInstalled) {
  contentWorld.__applyAiPageListenerInstalled = true;
  document.addEventListener('submit', (event) => {
    if (event.target instanceof HTMLFormElement) void captureApplicationSubmission(scanFields(), event.target).catch(() => undefined);
  }, true);
  document.addEventListener('click', (event) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement | HTMLInputElement>('button[type="button"], input[type="button"]');
    // Some sites submit through a click handler without dispatching a form submit event.
    if (button?.form && isApplicationSubmitButton(button)) void captureApplicationSubmission(scanFields(), button.form).catch(() => undefined);
  }, true);
  document.addEventListener('input', clearAnsweredMarker, true);
  document.addEventListener('change', clearAnsweredMarker, true);
  document.addEventListener('click', clearAnsweredMarker);
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'APPLYAI_OPEN_RESUME_EDITOR' && typeof message.contextId === 'string' && /^[\w-]{36}$/.test(message.contextId)) {
      openResumeOverlay(message.contextId, message.editor === 'cover-letter' ? 'cover-letter' : 'resume');
      sendResponse({ ready: true });
    }
    if (message?.type === 'APPLYAI_READ_JOB_PAGE') {
      sendResponse(readJobPage());
      return false;
    }
    if (message?.type === 'APPLYAI_READ_JOBRIGHT_JOB') {
      sendResponse(readJobrightMessage());
      return false;
    }
    if (message?.type === 'APPLYAI_PRECLICK_JOBRIGHT_APPLY') {
      const button = isJobrightJobUrl(location.href) ? findApplyButton(document) : undefined;
      sendResponse({ found: Boolean(button), label: button ? cleanLabelText(button.textContent) : '' });
      return false;
    }
    if (message?.type === 'APPLYAI_CLICK_JOBRIGHT_APPLY') {
      void clickJobrightApply(typeof message.channel === 'string' ? message.channel : '').then(sendResponse).catch((reason) => {
        sendResponse({ clicked: false, error: reason instanceof Error ? reason.message : 'Could not press the Apply button on this JobRight page.' });
      });
      return true;
    }
    if (message?.type === 'APPLYAI_DISARM_JOBRIGHT_APPLY') {
      disarmJobrightCapture(typeof message.channel === 'string' ? message.channel : '');
      sendResponse({ stopped: true });
      return false;
    }
    if (message?.type === 'APPLYAI_READ_APPLICATION_ANSWERS') {
      sendResponse(applicationAnswers(fieldsForHistory(scanFields()), message.frameId));
      return false;
    }
    if (message?.type === 'APPLYAI_SCAN_FIELDS') {
      if (location.protocol === 'chrome-extension:') {
        sendResponse({ fields: [], title: document.title, url: location.href, platform: 'standard', company: '', role: '' } satisfies ApplicationScan);
        return false;
      }
      // Remove annotations from older builds before reading labels or opening menus.
      clearUnansweredFields();
      if (message.capture) {
        userEditedFields.clear();
        fillPaused = false;
        fillStopped = false;
      }
      const scoutMode = message.scout === false ? null : message.scout === 'missing' ? 'missing' : 'all';
      const prepareScan = scoutMode ? scoutCustomOptions(scoutMode) : Promise.resolve();
      void prepareScan.then(() => sendResponse({
        ...readJobPage(),
        fields: scanFields(),
        captures: message.capture ? [captureApplication()] : undefined,
      } satisfies ApplicationScan)).catch(() => sendResponse({ fields: [], title: document.title, url: location.href, ...inferContentPageContext(location.hostname, document.title) } satisfies ApplicationScan));
    }
    if (message?.type === 'APPLYAI_APPLY_EXTRACTION') {
      extractedFields = message.fields;
      sendResponse({ fields: scanFields() });
    }
    if (message?.type === 'APPLYAI_FILL_FIELD') {
      fillSingleField({
        fieldId: String(message.fieldId ?? ''),
        value: String(message.value ?? ''),
        expectedCurrentValue: typeof message.expectedCurrentValue === 'string' ? message.expectedCurrentValue : undefined,
        showSteps: Boolean(message.showSteps),
        resume: message.resume,
      }).then(sendResponse).catch(() => sendResponse({ filled: 0, failed: [String(message.fieldId ?? '')], skipped: false, outcomes: { [String(message.fieldId ?? '')]: 'failed' } }));
    }
    if (message?.type === 'APPLYAI_FILL_FIELDS') {
      enqueueFill(() => fillFields(message.values ?? {}, message.resume, Boolean(message.showSteps))).then(sendResponse).catch(() => sendResponse({ filled: 0, failed: Object.keys(message.values ?? {}) }));
    }
    if (message?.type === 'APPLYAI_ENABLE_BOTS') { installQuestionBots(message.fields ?? []); sendResponse({ ready: true }); }
    if (message?.type === 'APPLYAI_STEP_CONTROL') { fillPaused = message.action === 'pause'; if (message.action === 'stop') fillStopped = true; sendResponse({ ready: true }); }
    if (message?.type === 'APPLYAI_UNDO_FIELD') {
      const controls = [...document.querySelectorAll<HTMLElement>(`[data-applyai-field="${CSS.escape(message.fieldId)}"]`)];
      if (message.value) { fillFields({ [message.fieldId]: message.value }).then(sendResponse); }
      else {
        for (const control of controls) {
          if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)) { if (control.type === 'checkbox' && control.checked) control.click(); else { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set?.call(control, false); control.dispatchEvent(new Event('change', { bubbles: true })); } }
          else if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) setValue(control, '');
        }
        sendResponse({ filled: controls.length && !controls.some((control) => control.matches('button, [role="radio"], [role="combobox"]')) ? 1 : 0 });
      }
    }
    if (message?.type === 'APPLYAI_SUBMIT_APPLICATION') {
      void submitApplication(message.fields ?? []).then(sendResponse).catch((reason) => {
        sendResponse({ requested: false, error: reason instanceof Error ? reason.message : 'Could not submit this application.' });
      });
      return true;
    }
    if (message?.type === 'APPLYAI_MARK_UNANSWERED') {
      const fields = markUnansweredFields(message.fields ?? []);
      sendResponse({ marked: true, fields });
    }
    return true;
  });
}
