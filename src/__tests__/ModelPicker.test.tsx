// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ModelPicker, useAiModel } from '../ModelPicker';

const mocks = vi.hoisted(() => {
  const store: Record<string, unknown> = {};
  const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();
  const set = vi.fn(async (values: Record<string, unknown>) => {
    const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
    for (const [key, value] of Object.entries(values)) {
      changes[key] = { oldValue: store[key], newValue: value };
      store[key] = value;
    }
    for (const listener of listeners) listener(changes, 'local');
  });
  const get = vi.fn(async (key: string) => ({ [key]: store[key] }));
  return { apiRequest: vi.fn(), store, listeners, set, get };
});

vi.mock('../auth', () => ({ apiRequest: mocks.apiRequest }));

function Harness() {
  const model = useAiModel();
  return <><ModelPicker state={model} /><output>{model.label}</output></>;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(mocks.store)) delete mocks.store[key];
  mocks.listeners.clear();
  mocks.apiRequest.mockResolvedValue({
    models: [
      { id: 'ollama:qwen3.5:4b', provider: 'ollama', model: 'qwen3.5:4b', label: 'qwen3.5:4b (local, Ollama)', available: true },
      { id: 'openai:gpt-6-luna', provider: 'openai', model: 'gpt-6-luna', label: 'gpt-6-luna (OpenAI)', available: true },
    ],
    default: 'ollama:qwen3.5:4b',
  });
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: mocks.get, set: mocks.set },
      onChanged: {
        addListener: vi.fn((listener) => mocks.listeners.add(listener)),
        removeListener: vi.fn((listener) => mocks.listeners.delete(listener)),
      },
    },
  });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

async function renderPicker() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<Harness />); });
  await act(async () => { await vi.waitFor(() => expect(host.querySelector('select')).not.toBeNull()); });
  return {
    host,
    root,
    select: () => host.querySelector<HTMLSelectElement>('select')!,
    label: () => host.querySelector('output')!.textContent,
  };
}

it('selects the local model by default and saves it', async () => {
  const { host, root, select, label } = await renderPicker();
  try {
    expect(select().value).toBe('ollama:qwen3.5:4b');
    expect(label()).toBe('qwen3.5:4b (local, Ollama)');
    expect(mocks.set).toHaveBeenCalledWith({ applyAiModel: 'ollama:qwen3.5:4b' });
    expect(mocks.apiRequest).toHaveBeenCalledWith('models', 'GET');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('switches to OpenAI and saves the new choice', async () => {
  const { host, root, select, label } = await renderPicker();
  try {
    await act(async () => { Simulate.change(select(), { target: { value: 'openai:gpt-6-luna' } } as any); });
    expect(select().value).toBe('openai:gpt-6-luna');
    expect(label()).toBe('gpt-6-luna (OpenAI)');
    expect(mocks.store.applyAiModel).toBe('openai:gpt-6-luna');
    expect(mocks.set).toHaveBeenCalledWith({ applyAiModel: 'openai:gpt-6-luna' });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('switches to OpenRouter GLM and saves the new choice', async () => {
  mocks.apiRequest.mockResolvedValue({
    models: [
      { id: 'ollama:qwen3.5:4b', provider: 'ollama', model: 'qwen3.5:4b', label: 'qwen3.5:4b (local, Ollama)', available: true },
      { id: 'openai:gpt-6-luna', provider: 'openai', model: 'gpt-6-luna', label: 'gpt-6-luna (OpenAI)', available: true },
      { id: 'openrouter:z-ai/glm-5.3:free', provider: 'openrouter', model: 'z-ai/glm-5.3:free', label: 'z-ai/glm-5.3:free (OpenRouter)', available: true },
    ],
    default: 'ollama:qwen3.5:4b',
  });
  const { host, root, select, label } = await renderPicker();
  try {
    await act(async () => { Simulate.change(select(), { target: { value: 'openrouter:z-ai/glm-5.3:free' } } as any); });
    expect(select().value).toBe('openrouter:z-ai/glm-5.3:free');
    expect(label()).toBe('z-ai/glm-5.3:free (OpenRouter)');
    expect(mocks.store.applyAiModel).toBe('openrouter:z-ai/glm-5.3:free');
    expect(mocks.set).toHaveBeenCalledWith({ applyAiModel: 'openrouter:z-ai/glm-5.3:free' });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps an unavailable local model selected instead of switching to cloud', async () => {
  mocks.store.applyAiModel = 'ollama:qwen3.5:4b';
  mocks.apiRequest.mockResolvedValue({
    models: [
      { id: 'ollama:qwen3.5:4b', provider: 'ollama', model: 'qwen3.5:4b', label: 'qwen3.5:4b (local, Ollama)', available: false, detail: 'Ollama is not reachable. Start Ollama, then choose Refresh models.' },
      { id: 'openai:gpt-6-luna', provider: 'openai', model: 'gpt-6-luna', label: 'gpt-6-luna (OpenAI)', available: true },
    ],
    default: 'ollama:qwen3.5:4b',
  });
  const { host, root, select, label } = await renderPicker();
  try {
    expect(select().value).toBe('ollama:qwen3.5:4b');
    expect(select().querySelectorAll('option')[0].disabled).toBe(true);
    expect(label()).toBe('qwen3.5:4b (local, Ollama)');
    expect(host.textContent).toContain('Ollama is not reachable');
    expect(mocks.set).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('refreshes model availability after Ollama starts', async () => {
  mocks.store.applyAiModel = 'ollama:qwen3.5:4b';
  mocks.apiRequest.mockResolvedValueOnce({
    models: [
      { id: 'ollama:qwen3.5:4b', provider: 'ollama', model: 'qwen3.5:4b', label: 'qwen3.5:4b (local, Ollama)', available: false, detail: 'Ollama is not reachable. Start Ollama, then choose Refresh models.' },
      { id: 'openai:gpt-6-luna', provider: 'openai', model: 'gpt-6-luna', label: 'gpt-6-luna (OpenAI)', available: true },
    ],
    default: 'ollama:qwen3.5:4b',
  });
  const { host, root, select } = await renderPicker();
  try {
    expect(select().querySelectorAll('option')[0].disabled).toBe(true);
    mocks.apiRequest.mockResolvedValueOnce({
      models: [
        { id: 'ollama:qwen3.5:4b', provider: 'ollama', model: 'qwen3.5:4b', label: 'qwen3.5:4b (local, Ollama)', available: true },
        { id: 'openai:gpt-6-luna', provider: 'openai', model: 'gpt-6-luna', label: 'gpt-6-luna (OpenAI)', available: true },
      ],
      default: 'ollama:qwen3.5:4b',
    });
    const refresh = [...host.querySelectorAll('button')].find((item) => item.textContent === 'Refresh models')!;
    await act(async () => { refresh.click(); });
    await act(async () => { await vi.waitFor(() => expect(select().querySelectorAll('option')[0].disabled).toBe(false)); });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain('Ollama is not reachable');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('suggests the available cloud model for faster Autofill when the local model is selected', async () => {
  const { host, root, select } = await renderPicker();
  try {
    expect(host.textContent).toContain('large application forms can take a few minutes');
    expect(host.textContent).toContain('Pick gpt-6-luna (OpenAI) for faster Autofill');
    await act(async () => { Simulate.change(select(), { target: { value: 'openai:gpt-6-luna' } } as any); });
    expect(host.textContent).not.toContain('large application forms can take a few minutes');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
