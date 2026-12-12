import { lazy, Suspense, useEffect, useState } from 'react';
import { base64ToBytes } from './binary';
import { getResumeAttachment, type VersionSummary } from './data';

const ResumePreview = lazy(() => import('./ResumePreview').then(({ ResumePreview }) => ({ default: ResumePreview })));

interface SavedResumePreviewProps {
  readonly uid: string;
  readonly resume: VersionSummary;
  readonly savedAt?: number;
}

export function SavedResumePreview({ uid, resume, savedAt }: SavedResumePreviewProps) {
  const [pdf, setPdf] = useState<{ bytes: Uint8Array; url: string; name: string }>();
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    async function load() {
      let path = resume.pdf_file_id;
      if (!path && resume.id) {
        const { loadResumeVersion } = await import('./resumeVersions');
        const version = await loadResumeVersion(uid, resume.id);
        if (savedAt && version.updatedAt > savedAt && (version.revision ?? 1) > 1) {
          throw new Error('The saved resume version has changed.');
        }
        path = version.pdfPath;
      }
      if (!path) throw new Error('This application has no saved PDF.');
      if (cancelled) return;
      const attachment = await getResumeAttachment(path, uid);
      if (cancelled) return;
      const bytes = base64ToBytes(attachment.data);
      url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setPdf({ bytes, url, name: attachment.name });
    }
    void load().catch(() => {
      if (!cancelled) setError('The original resume PDF is no longer available for this application.');
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [resume.id, resume.pdf_file_id, savedAt, uid]);

  if (error) return <p className="notice error" role="alert">{error}</p>;
  if (!pdf) return <p className="muted" role="status">Loading resume…</p>;
  return <div className="saved-resume-preview">
    <a className="button secondary compact" href={pdf.url} download={pdf.name}>Download {pdf.name}</a>
    <Suspense fallback={<p className="muted" role="status">Preparing PDF preview…</p>}>
      <ResumePreview bytes={pdf.bytes} />
    </Suspense>
  </div>;
}
