interface ResumeEntryPickerProps {
  readonly label: string;
  readonly entries: { id: string; label: string }[];
  readonly selected: string[];
  readonly onChange: (ids: string[]) => void;
}

export function ResumeEntryPicker({ label, entries, selected, onChange }: ResumeEntryPickerProps) {
  return <details className="resume-entry-picker">
    <summary className="button secondary compact">{label}{selected.length ? ` (${selected.length})` : ''}</summary>
    <div className="resume-entry-options" role="group" aria-label={label}>
      {entries.length ? entries.map((entry) =>
        <label key={entry.id}>
          <input type="checkbox" checked={selected.includes(entry.id)} onChange={(event) => onChange(
            event.target.checked ? [...selected, entry.id] : selected.filter((id) => id !== entry.id),
          )} />
          <span>{entry.label}</span>
        </label>,
      ) : <p className="muted">No entries saved in your profile.</p>}
    </div>
  </details>;
}
