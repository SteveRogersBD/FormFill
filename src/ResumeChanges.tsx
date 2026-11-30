import { PROFILE_FIELDS, profileFieldValue, type ResumeProfile } from './profile';

export function ResumeChanges({ before, after }: { before: ResumeProfile; after: ResumeProfile }) {
  const changes = PROFILE_FIELDS.filter(({ key }) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  return <div className="resume-changes">{!changes.length ? <p>No changes were proposed.</p> : changes.map(({ key, label }) => {
    const oldValue = profileFieldValue(before, key);
    const newValue = profileFieldValue(after, key);
    return <details key={key} open><summary>{label}</summary><div className="resume-change-columns"><div><strong>Current</strong><pre>{Array.isArray(oldValue) ? oldValue.join('\n\n') : oldValue}</pre></div><div><strong>Proposed</strong><pre>{Array.isArray(newValue) ? newValue.join('\n\n') : newValue}</pre></div></div></details>;
  })}</div>;
}
