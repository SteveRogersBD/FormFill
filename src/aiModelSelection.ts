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
