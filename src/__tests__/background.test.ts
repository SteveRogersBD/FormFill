import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApplyWatch } from '../background';

const session = new Map<string, unknown>();
const created: ((tab: { id?: number; windowId: number; url?: string; pendingUrl?: string; openerTabId?: number }) => void)[] = [];
const updated: ((tabId: number, change: { url?: string; status?: string }, tab: { windowId: number; url?: string; pendingUrl?: string; openerTabId?: number }) => void)[] = [];
const sent: unknown[] = [];
let onMessage: ((message: Record<string, unknown>, sender: unknown, respond: (value: unknown) => void) => boolean) | null = null;
let background: typeof import('../background');

function installChrome() {
  vi.stubGlobal('chrome', {
    action: { onClicked: { addListener: vi.fn() } },
    sidePanel: { open: vi.fn() },
    storage: {
      session: {
        get: async (key: string | null) => (key === null ? Object.fromEntries(session) : { [key]: session.get(key) }),
        set: async (data: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(data)) session.set(key, structuredClone(value));
        },
        remove: async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) session.delete(key);
        },
      },
    },
    runtime: {
      onMessage: { addListener: (fn: typeof onMessage) => { onMessage = fn; } },
      sendMessage: async (message: unknown) => { sent.push(message); return undefined; },
    },
    tabs: {
      onCreated: { addListener: (fn: typeof created[number]) => { created.push(fn); } },
      onUpdated: { addListener: (fn: typeof updated[number]) => { updated.push(fn); } },
    },
  });
}

const send = (message: Record<string, unknown>) => new Promise<any>((resolve) => onMessage!(message, {}, resolve));
const arm = () => send({ type: 'APPLYAI_ARM_APPLY_WATCH', uid: 'user', windowId: 10, tabId: 5, jobrightUrl: 'https://jobright.ai/jobs/info/abc' });
const watchKey = () => background.APPLY_WATCH_STORAGE_KEY;
const resultKey = () => background.applyWatchResultKey('user');

const watch = (overrides: Partial<ApplyWatch> = {}): ApplyWatch => ({
  watchId: 'watch-1', uid: 'user', windowId: 10, tabId: 5, jobrightUrl: 'https://jobright.ai/jobs/info/abc', startedAt: 1_000, ...overrides,
});

beforeEach(async () => {
  vi.resetModules();
  session.clear();
  created.length = 0;
  updated.length = 0;
  sent.length = 0;
  onMessage = null;
  installChrome();
  background = await import('../background');
});

afterEach(() => vi.unstubAllGlobals());

describe('apply watch state', () => {
  it('reports a new employer tab in the same window and a same-tab employer navigation', () => {
    const current = watch();
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 9, windowId: 10, url: 'https://employer.example/apply', openerTabId: 5 }, 2_000)).toMatchObject({ watchId: 'watch-1', kind: 'newTab', tabId: 9, url: 'https://employer.example/apply', at: 2_000 });
    expect(background.applyWatchResult(current, { kind: 'created', tabId: 9, windowId: 10, url: 'https://employer.example/apply' }, 2_000)).toMatchObject({ kind: 'newTab', tabId: 9 });
    expect(background.applyWatchResult(watch({ newTabIds: [9] }), { kind: 'updated', tabId: 9, windowId: 10, url: 'https://employer.example/apply' }, 2_000)).toMatchObject({ kind: 'newTab', tabId: 9, url: 'https://employer.example/apply' });
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 5, windowId: 10, url: 'https://employer.example/apply' }, 2_000)).toMatchObject({ kind: 'sameTab', tabId: 5, url: 'https://employer.example/apply' });
  });

  it('ignores an older tab in the same window that loads on its own', () => {
    expect(background.applyWatchResult(watch(), { kind: 'updated', tabId: 8, windowId: 10, url: 'https://old.example/page' }, 2_000)).toBeUndefined();
    expect(background.applyWatchResult(watch({ newTabIds: [8] }), { kind: 'updated', tabId: 9, windowId: 10, url: 'https://old.example/page' }, 2_000)).toBeUndefined();
  });

  it('ignores other windows, unreadable addresses, JobRight pages, and expired watches', () => {
    const current = watch();
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 9, windowId: 11, url: 'https://employer.example/apply' }, 2_000)).toBeUndefined();
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 9, windowId: 10, url: 'https://www.jobright.ai/jobs/info/other' }, 2_000)).toBeUndefined();
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 9, windowId: 10, url: 'chrome://newtab' }, 2_000)).toBeUndefined();
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 9, windowId: 10, url: '' }, 2_000)).toBeUndefined();
    expect(background.applyWatchResult(current, { kind: 'updated', tabId: 9, windowId: 10, url: 'about:blank' }, 2_000)).toBeUndefined();
    expect(background.applyWatchResult(watch({ startedAt: 0 }), { kind: 'updated', tabId: 9, windowId: 10, url: 'https://employer.example/apply' }, 20_000)).toBeUndefined();
    expect(background.activeApplyWatch(current, 1_000)).toBe(current);
    expect(background.activeApplyWatch(current, 21_000)).toBeUndefined();
  });
});

describe('apply watch in the background worker', () => {
  it('arms a watch in session storage and reports a new employer tab', async () => {
    const armed = await arm();
    expect(typeof armed.watchId).toBe('string');
    expect(session.get(watchKey())).toMatchObject({ watchId: armed.watchId, uid: 'user', windowId: 10, tabId: 5 });
    updated[0](9, { url: 'https://employer.example/apply' }, { windowId: 10, url: 'https://employer.example/apply', openerTabId: 5 });
    await vi.waitFor(() => expect(session.get(resultKey())).toMatchObject({ watchId: armed.watchId, kind: 'newTab', tabId: 9, url: 'https://employer.example/apply' }));
    expect(session.has(watchKey())).toBe(false);
    await vi.waitFor(() => expect(sent).toContainEqual({ type: 'APPLYAI_APPLY_WATCH_RESULT', result: expect.objectContaining({ watchId: armed.watchId, kind: 'newTab' }) }));
  });

  it('waits for the address of a new blank tab and ignores older tabs that finish loading', async () => {
    const armed = await arm();
    updated[0](8, { url: 'https://old.example/page' }, { windowId: 10, url: 'https://old.example/page' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(session.has(resultKey())).toBe(false);
    created[0]({ id: 9, windowId: 10, pendingUrl: 'about:blank' });
    await vi.waitFor(() => expect((session.get(watchKey()) as ApplyWatch).newTabIds).toEqual([9]));
    updated[0](9, { url: 'https://employer.example/apply' }, { windowId: 10, url: 'https://employer.example/apply' });
    await vi.waitFor(() => expect(session.get(resultKey())).toMatchObject({ watchId: armed.watchId, kind: 'newTab', tabId: 9, url: 'https://employer.example/apply' }));
  });

  it('reports same-tab navigation on the watched JobRight tab', async () => {
    const armed = await arm();
    updated[0](5, { url: 'https://employer.example/apply' }, { windowId: 10, url: 'https://employer.example/apply' });
    await vi.waitFor(() => expect(session.get(resultKey())).toMatchObject({ watchId: armed.watchId, kind: 'sameTab', tabId: 5, url: 'https://employer.example/apply' }));
  });

  it('ignores a new tab in another window and a new JobRight tab', async () => {
    await arm();
    updated[0](9, { url: 'https://employer.example/apply' }, { windowId: 11, url: 'https://employer.example/apply' });
    updated[0](10, { url: 'https://jobright.ai/jobs/info/other' }, { windowId: 10, url: 'https://jobright.ai/jobs/info/other' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(session.has(resultKey())).toBe(false);
    expect(sent).toEqual([]);
    await send({ type: 'APPLYAI_CANCEL_APPLY_WATCH', watchId: (session.get(watchKey()) as ApplyWatch).watchId });
  });

  it('cancel stops results and reports whether a watch was cancelled', async () => {
    const armed = await arm();
    expect(await send({ type: 'APPLYAI_CANCEL_APPLY_WATCH', watchId: armed.watchId })).toEqual({ cancelled: true });
    expect(await send({ type: 'APPLYAI_CANCEL_APPLY_WATCH', watchId: armed.watchId })).toEqual({ cancelled: false });
    expect(session.has(watchKey())).toBe(false);
    updated[0](9, { url: 'https://employer.example/apply' }, { windowId: 10, url: 'https://employer.example/apply' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(session.has(resultKey())).toBe(false);
    expect(sent).toEqual([]);
  });

  it('re-reads the watch from session storage after the worker restarts', async () => {
    const armed = await arm();
    vi.resetModules();
    session.delete(resultKey());
    sent.length = 0;
    updated.length = 0;
    installChrome();
    background = await import('../background');
    updated[0](5, { url: 'https://employer.example/apply' }, { windowId: 10, url: 'https://employer.example/apply' });
    await vi.waitFor(() => expect(session.get(resultKey())).toMatchObject({ watchId: armed.watchId, kind: 'sameTab' }));
  });

  it('clears the watch when the account signs out', async () => {
    await arm();
    expect(await send({ type: 'APPLYAI_CLEAR_APPLY_WATCH', uid: 'user' })).toEqual({ cleared: true });
    expect(session.has(watchKey())).toBe(false);
    updated[0](9, { url: 'https://employer.example/apply' }, { windowId: 10, url: 'https://employer.example/apply' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(session.has(resultKey())).toBe(false);
  });
});
