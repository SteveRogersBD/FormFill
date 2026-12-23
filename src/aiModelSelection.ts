export const AI_MODEL_STORAGE_KEY = 'applyAiModel';

export async function getSelectedAiModel(): Promise<string> {
  try {
    const stored = await chrome.storage?.local?.get(AI_MODEL_STORAGE_KEY);
    const value = stored?.[AI_MODEL_STORAGE_KEY];
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

export async function setSelectedAiModel(modelId: string): Promise<void> {
  await chrome.storage?.local?.set({ [AI_MODEL_STORAGE_KEY]: modelId });
}

export function watchAiModel(listener: (modelId: string) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return () => {};
  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes[AI_MODEL_STORAGE_KEY]) return;
    const value = changes[AI_MODEL_STORAGE_KEY].newValue;
    listener(typeof value === 'string' ? value : '');
  };
  chrome.storage.onChanged.addListener(onChanged);
  return () => chrome.storage.onChanged.removeListener(onChanged);
}
