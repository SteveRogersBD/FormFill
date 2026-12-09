import { useState } from 'react';
import type { ResumeProfile } from './profile';

function webUrl(value: string): URL | undefined {
  const text = value.trim();
  if (!text) return undefined;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url : undefined;
  } catch {
    return undefined;
  }
}

export function ProfileLinkShortcuts({ profile }: { profile: ResumeProfile }) {
  const [status, setStatus] = useState('');
  const [manualCopy, setManualCopy] = useState('');
  const portfolio = webUrl(profile.portfolio);
  const links = [
    { label: 'GitHub', url: webUrl(profile.github) ?? (portfolio && /^(www\.)?github\.com$/i.test(portfolio.hostname) ? portfolio : undefined) },
    { label: 'LinkedIn', url: webUrl(profile.linkedin) },
    { label: 'Portfolio', url: portfolio },
  ];

  const copy = async (label: string, url?: URL) => {
    setManualCopy('');
    if (!url) { setStatus(`Add a valid ${label} URL in your profile.`); return; }
    try {
      await navigator.clipboard.writeText(url.href);
      setStatus(`${label} link copied.`);
    } catch {
      setManualCopy(url.href);
      setStatus(`Clipboard unavailable. Copy the ${label} link below.`);
    }
  };

  return <section className="profile-link-shortcuts" aria-label="Copy profile links">
    <div className="profile-link-buttons">
      {links.map(({ label, url }) => <button key={label} type="button" className="button secondary compact" aria-label={`Copy ${label} link`} onClick={() => void copy(label, url)}>{label}</button>)}
    </div>
    {status && <p className="field-hint" role="status">{status}</p>}
    {manualCopy && <input className="profile-copy-fallback" aria-label="Link to copy" readOnly value={manualCopy} onFocus={(event) => event.target.select()} />}
  </section>;
}
