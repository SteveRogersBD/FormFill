import { captureSubmittedAnswers, trackedApplicationFor } from './applicationHistory';
import type { ApplicationAnswer } from './data';
import { APPLY_WATCH_TTL_MS } from './jobright';

chrome.action.onClicked.addListener((tab) => {
  if (typeof tab.id !== 'number') return;
  const origin = tab.url && /^https?:/.test(tab.url) ? new URL(tab.url).origin : '';
  const tabContext = { tabId: tab.id, origin };
  // Open directly in the click handler so Chrome recognizes its user gesture.
  void Promise.all([
    chrome.storage.session.set({ applyAiActiveTab: tabContext }),
    chrome.sidePanel.open({ tabId: tab.id }),
  ]).catch(() => undefined);
});

chrome.runtime.onMessage.addListener((message: {
  type?: string;
  questions?: ApplicationAnswer[];
  uid?: string;
  watchId?: string;
  windowId?: number;
  tabId?: number;
  jobrightUrl?: string;
}, sender, respond) => {
  if (message.type === 'APPLYAI_ARM_APPLY_WATCH') {
    const { uid, windowId, tabId, jobrightUrl } = message;
    if (typeof uid !== 'string' || !uid || typeof windowId !== 'number' || typeof tabId !== 'number' || typeof jobrightUrl !== 'string') {
      respond({ error: 'Invalid watch request.' });
      return false;
    }
    void armApplyWatch({ uid, windowId, tabId, jobrightUrl }).then(respond, () => respond({ error: 'Could not start the new-tab watcher.' }));
    return true;
  }
  if (message.type === 'APPLYAI_CANCEL_APPLY_WATCH') {
    if (typeof message.watchId !== 'string' || !message.watchId) { respond({ cancelled: false }); return false; }
    void cancelApplyWatch(message.watchId).then((cancelled) => respond({ cancelled }), () => respond({ cancelled: false }));
    return true;
  }
  if (message.type === 'APPLYAI_CLEAR_APPLY_WATCH') {
    void clearApplyWatch(typeof message.uid === 'string' ? message.uid : '').then(() => respond({ cleared: true }), () => respond({ cleared: false }));
    return true;
  }
  const tabId = sender.tab?.id;
  if (message.type !== 'APPLYAI_CAPTURE_SUBMISSION' || typeof tabId !== 'number' || !Array.isArray(message.questions)) return false;
  const frameId = sender.frameId ?? 0;
  void trackedApplicationFor(tabId).then(async (application) => {
    if (!application || application.url !== (frameId === 0 ? sender.url : sender.tab?.url)) return false;
    const questions = message.questions!.map((question) => ({ ...question, field_id: `frame-${frameId}-${question.field_id}` }));
    await captureSubmittedAnswers(application, frameId, questions);
    return true;
  }).then(respond, () => respond(false));
  return true;
});

export { APPLY_WATCH_TTL_MS } from './jobright';
export const APPLY_WATCH_STORAGE_KEY = 'applyAiApplyWatch';
export const applyWatchResultKey = (uid: string) => `applyAiApplyResult:${uid}`;

export interface ApplyWatch {
  watchId: string;
  uid: string;
  windowId: number;
  tabId: number;
  jobrightUrl: string;
  startedAt: number;
  newTabIds?: number[];
}

export type ApplyWatchKind = 'newTab' | 'sameTab';

export interface ApplyWatchResult {
  watchId: string;
  kind: ApplyWatchKind;
  tabId: number;
  url: string;
  at: number;
}

export interface ApplyTabEvent {
  kind: 'created' | 'updated';
  tabId: number;
  windowId?: number;
  url?: string;
  openerTabId?: number;
}

export function activeApplyWatch(watch: ApplyWatch | undefined, now = Date.now()): ApplyWatch | undefined {
  return watch && now - watch.startedAt < APPLY_WATCH_TTL_MS ? watch : undefined;
}

function isJobrightUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'jobright.ai' || host.endsWith('.jobright.ai');
  } catch {
    return false;
  }
}

function webUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function applyWatchResult(watch: ApplyWatch, event: ApplyTabEvent, now = Date.now()): ApplyWatchResult | undefined {
  if (!activeApplyWatch(watch, now)) return undefined;
  const url = webUrl(event.url);
  if (!url || isJobrightUrl(url)) return undefined;
  if (event.tabId === watch.tabId) {
    return event.kind === 'updated' && event.windowId === watch.windowId
      ? { watchId: watch.watchId, kind: 'sameTab', tabId: event.tabId, url, at: now }
      : undefined;
  }
  if (event.windowId !== watch.windowId) return undefined;
  // Only a tab created after the click, opened by the JobRight tab, or seen as a
  // new tab whose address was pending counts. Older tabs loading on their own do not.
  const isNew = event.kind === 'created' || event.openerTabId === watch.tabId || Boolean(watch.newTabIds?.includes(event.tabId));
  return isNew ? { watchId: watch.watchId, kind: 'newTab', tabId: event.tabId, url, at: now } : undefined;
}

let applyWatch: ApplyWatch | undefined;
let applyWatchTimer: ReturnType<typeof setTimeout> | undefined;

async function storedApplyWatch(): Promise<ApplyWatch | undefined> {
  if (applyWatch) return applyWatch;
  try {
    const stored = (await chrome.storage.session.get(APPLY_WATCH_STORAGE_KEY))[APPLY_WATCH_STORAGE_KEY] as ApplyWatch | undefined;
    if (stored && typeof stored.watchId === 'string' && typeof stored.uid === 'string' && typeof stored.windowId === 'number' && typeof stored.tabId === 'number') applyWatch = stored;
  } catch { /* Session storage is unavailable; keep any in-memory watch. */ }
  return applyWatch;
}

async function forgetApplyWatch(): Promise<void> {
  applyWatch = undefined;
  if (applyWatchTimer !== undefined) { clearTimeout(applyWatchTimer); applyWatchTimer = undefined; }
  try { await chrome.storage.session.remove(APPLY_WATCH_STORAGE_KEY); } catch { /* Session storage is unavailable. */ }
}

async function armApplyWatch(input: Omit<ApplyWatch, 'watchId' | 'startedAt'>): Promise<{ watchId: string }> {
  const next: ApplyWatch = { ...input, watchId: crypto.randomUUID(), startedAt: Date.now() };
  applyWatch = next;
  if (applyWatchTimer !== undefined) clearTimeout(applyWatchTimer);
  applyWatchTimer = setTimeout(() => { if (applyWatch?.watchId === next.watchId) void forgetApplyWatch(); }, APPLY_WATCH_TTL_MS);
  try {
    await chrome.storage.session.remove(applyWatchResultKey(next.uid));
    await chrome.storage.session.set({ [APPLY_WATCH_STORAGE_KEY]: next });
  } catch { /* The in-memory watch still works while the worker is awake. */ }
  return { watchId: next.watchId };
}

async function cancelApplyWatch(watchId: string): Promise<boolean> {
  const current = await storedApplyWatch();
  if (!current || current.watchId !== watchId) return false;
  await forgetApplyWatch();
  return true;
}

async function clearApplyWatch(uid: string): Promise<void> {
  const current = await storedApplyWatch().catch(() => undefined);
  if (!current || !uid || current.uid === uid) await forgetApplyWatch();
  if (uid) {
    try { await chrome.storage.session.remove(applyWatchResultKey(uid)); } catch { /* Session storage is unavailable. */ }
  }
}

async function finishApplyWatch(current: ApplyWatch, result: ApplyWatchResult): Promise<void> {
  applyWatch = undefined;
  if (applyWatchTimer !== undefined) { clearTimeout(applyWatchTimer); applyWatchTimer = undefined; }
  try {
    await chrome.storage.session.set({ [applyWatchResultKey(current.uid)]: result });
    await chrome.storage.session.remove(APPLY_WATCH_STORAGE_KEY);
  } catch { /* The panel also receives the message below. */ }
  try {
    await Promise.resolve(chrome.runtime.sendMessage({ type: 'APPLYAI_APPLY_WATCH_RESULT', result })).catch(() => undefined);
  } catch { /* No panel is open to receive the result. */ }
}

async function rememberApplyTab(current: ApplyWatch, tabId: number): Promise<void> {
  if (tabId <= 0 || tabId === current.tabId || current.newTabIds?.includes(tabId)) return;
  const next: ApplyWatch = { ...current, newTabIds: [...(current.newTabIds ?? []), tabId].slice(-5) };
  applyWatch = next;
  try { await chrome.storage.session.set({ [APPLY_WATCH_STORAGE_KEY]: next }); } catch { /* The in-memory watch still remembers the tab. */ }
}

async function handleApplyTabEvent(event: ApplyTabEvent): Promise<void> {
  const current = activeApplyWatch(await storedApplyWatch());
  if (!current) {
    if (applyWatch) await forgetApplyWatch();
    return;
  }
  const result = applyWatchResult(current, event);
  if (result) { await finishApplyWatch(current, result); return; }
  // A new tab can start without an address (about:blank or pending). Remember
  // it so its first web address is accepted; other tab updates are ignored.
  if (event.kind === 'created' && event.windowId === current.windowId && !webUrl(event.url)) await rememberApplyTab(current, event.tabId);
}

// The watcher only observes tabs while a watch is armed by the apply click.
if (typeof chrome !== 'undefined' && chrome.tabs?.onCreated) {
  chrome.tabs.onCreated.addListener((tab) => {
    void handleApplyTabEvent({ kind: 'created', tabId: tab.id ?? -1, windowId: tab.windowId, url: tab.pendingUrl || tab.url, openerTabId: tab.openerTabId });
  });
}
if (typeof chrome !== 'undefined' && chrome.tabs?.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!changeInfo.url && changeInfo.status !== 'complete') return;
    void handleApplyTabEvent({ kind: 'updated', tabId, windowId: tab.windowId, url: changeInfo.url || tab.url || tab.pendingUrl, openerTabId: tab.openerTabId });
  });
}
