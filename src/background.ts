import { captureSubmittedAnswers, trackedApplicationFor } from './applicationHistory';
import type { ApplicationAnswer } from './data';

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

chrome.runtime.onMessage.addListener((message: { type?: string; questions?: ApplicationAnswer[] }, sender, respond) => {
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

export const APPLY_WATCH_TTL_MS = 20_000;
export const APPLY_WATCH_STORAGE_KEY = 'applyAiApplyWatch';
export const applyWatchResultKey = (uid: string) => `applyAiApplyResult:${uid}`;

export interface ApplyWatch {
  watchId: string;
  uid: string;
  windowId: number;
  tabId: number;
  jobrightUrl: string;
  startedAt: number;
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
  if (event.kind === 'updated' && event.tabId === watch.tabId && event.windowId === watch.windowId) {
    return { watchId: watch.watchId, kind: 'sameTab', tabId: event.tabId, url, at: now };
  }
  if (event.tabId === watch.tabId || event.windowId !== watch.windowId) return undefined;
  return { watchId: watch.watchId, kind: 'newTab', tabId: event.tabId, url, at: now };
}
