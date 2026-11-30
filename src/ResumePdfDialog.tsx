import { useEffect, useRef } from 'react';
import { ResumePreview } from './ResumePreview';
import type { ResumePdf } from './resumePdf';

export function ResumePdfDialog({ pdf, onClose }: { pdf: ResumePdf; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="resume-pdf-dialog" aria-label="Resume PDF print preview" onCancel={onClose}>
    <header><h2>Print preview</h2><button className="button secondary" onClick={onClose}>Back to editing</button></header>
    <ResumePreview bytes={pdf.bytes} />
  </dialog>;
}
