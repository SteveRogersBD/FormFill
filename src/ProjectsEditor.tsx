import type { Project } from './profile';

interface ProjectsEditorProps {
  readonly value: Project[];
  readonly onChange: (entries: Project[]) => void;
}

export function ProjectsEditor({ value, onChange }: ProjectsEditorProps) {
  const update = (id: string, patch: Partial<Project>) => {
    onChange(value.map((entry) => entry.id === id ? { ...entry, ...patch } : entry));
  };

  return <div className="experience-editor-list">
    {value.map((entry, index) => <section className="experience-editor-entry" key={entry.id} aria-label={`Project ${index + 1}`}>
      <div className="experience-editor-heading">
        <h3>{entry.name.trim() || `Project ${index + 1}`}</h3>
        <button type="button" className="remove-entry" aria-label={`Remove project ${index + 1}`} onClick={() => onChange(value.filter(({ id }) => id !== entry.id))}>×</button>
      </div>
      <div className="field-grid">
        <label className="form-field span-two"><span>Project name</span><input required maxLength={200} value={entry.name} onChange={(event) => update(entry.id, { name: event.target.value })} /></label>
        <label className="form-field"><span>Repository link</span><input type="url" placeholder="https://github.com/…" maxLength={500} value={entry.repoLink} onChange={(event) => update(entry.id, { repoLink: event.target.value })} /></label>
        <label className="form-field"><span>Demo link</span><input type="url" placeholder="https://…" maxLength={500} value={entry.demoLink} onChange={(event) => update(entry.id, { demoLink: event.target.value })} /></label>
        <label className="form-field"><span>From</span><input type="month" max={entry.endDate || undefined} value={entry.startDate} onChange={(event) => update(entry.id, { startDate: event.target.value })} /></label>
        <label className="form-field"><span>To</span><input type="month" min={entry.startDate || undefined} value={entry.endDate} onChange={(event) => update(entry.id, { endDate: event.target.value })} /></label>
        <label className="form-field span-two"><span>Description</span><textarea rows={4} maxLength={4000} value={entry.description} onChange={(event) => update(entry.id, { description: event.target.value })} /></label>
      </div>
    </section>)}
    <button type="button" className="button secondary" disabled={value.length >= 100} onClick={() => onChange([
      ...value, { id: crypto.randomUUID(), name: '', repoLink: '', demoLink: '', startDate: '', endDate: '', description: '' },
    ])}>＋ Add project</button>
  </div>;
}
