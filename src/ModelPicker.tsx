import { useEffect, useState } from 'react';
import { aiModelLabel, loadAiModels, type AiModel } from './aiModels';
import { getSelectedAiModel, setSelectedAiModel, watchAiModel } from './aiModelSelection';

export interface AiModelState {
  models: AiModel[];
  selectedId: string;
  label: string;
  loading: boolean;
  error: string;
  select: (modelId: string) => void;
  refresh: () => void;
}

export function useAiModel(): AiModelState {
  const [models, setModels] = useState<AiModel[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let disposed = false;
    let stop = () => {};
    setLoading(true);
    setError('');
    void (async () => {
      const saved = await getSelectedAiModel();
      if (disposed) return;
      setSelectedId(saved);
      stop = watchAiModel((id) => { if (!disposed) setSelectedId(id); });
      try {
        const response = await loadAiModels();
        if (disposed) return;
        setModels(response.models);
        if (!response.models.some((model) => model.id === saved)) {
          const fallback = response.models.find((model) => model.id === response.default)?.id ?? response.models[0]?.id ?? '';
          setSelectedId(fallback);
          if (fallback) await setSelectedAiModel(fallback).catch(() => undefined);
        }
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : 'Could not load AI models.');
      } finally {
        if (!disposed) setLoading(false);
      }
    })();
    return () => { disposed = true; stop(); };
  }, [revision]);

  const select = (modelId: string) => {
    setSelectedId(modelId);
    void setSelectedAiModel(modelId).catch(() => undefined);
  };
  return {
    models, selectedId, label: aiModelLabel(models, selectedId), loading, error, select,
    refresh: () => setRevision((value) => value + 1),
  };
}

export function ModelPicker({ state }: { state: AiModelState }) {
  const selected = state.models.find((model) => model.id === state.selectedId);
  const fasterCloud = selected?.provider === 'ollama' && selected.available
    ? state.models.find((model) => model.provider === 'openai' && model.available)
    : undefined;
  if (state.loading && !state.models.length) return <p className="field-hint">Loading AI models…</p>;
  if (!state.models.length) return <div className="ai-model-picker">
    {state.error && <p className="field-note">{state.error}</p>}
    <button type="button" className="text-button" onClick={state.refresh}>Refresh models</button>
  </div>;
  return <div className="ai-model-picker">
    <label className="form-field">
      <span>AI model</span>
      <select aria-label="AI model" value={state.selectedId} disabled={state.loading} onChange={(event) => state.select(event.target.value)}>
        {state.models.map((model) => <option key={model.id} value={model.id} disabled={!model.available}>{model.label}{model.available ? '' : ' (unavailable)'}</option>)}
      </select>
    </label>
    <button type="button" className="text-button" onClick={state.refresh} disabled={state.loading}>{state.loading ? 'Checking models…' : 'Refresh models'}</button>
    {selected && !selected.available && selected.detail && <p className="field-note">{selected.detail}</p>}
    {state.error && <p className="field-note">{state.error}</p>}
    {fasterCloud && <p className="field-note">The local model is free, but large application forms can take a few minutes. Pick {fasterCloud.label} for faster Autofill.</p>}
  </div>;
}
