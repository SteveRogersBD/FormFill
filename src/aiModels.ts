import { apiRequest } from './auth';

export interface AiModel {
  id: string;
  provider: 'ollama' | 'openai' | 'openrouter';
  model: string;
  label: string;
  available: boolean;
  detail?: string;
}

export interface AiModelsResponse {
  models: AiModel[];
  default: string;
}

export const DEFAULT_AI_LABEL = 'AI';

export function loadAiModels(): Promise<AiModelsResponse> {
  return apiRequest<AiModelsResponse>('models', 'GET');
}

export function aiModelLabel(models: AiModel[], selectedId: string): string {
  return models.find((model) => model.id === selectedId)?.label ?? DEFAULT_AI_LABEL;
}
