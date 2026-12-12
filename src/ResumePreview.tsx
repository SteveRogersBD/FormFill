import { useEffect, useRef, useState } from 'react';
import { pdfjs } from './resumeParser';
import './resumePreview.css';

export function ResumePreview({ bytes }: { bytes: Uint8Array | null }) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [pages, setPages] = useState(0);
  useEffect(() => {
    setError(''); setPages(0);
    const root = container.current;
    if (!bytes || !root) return;
    root.replaceChildren();
    let cancelled = false;
    const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
    const renders: ReturnType<pdfjs.PDFPageProxy['render']>[] = [];
    void task.promise.then(async (pdf) => {
      if (cancelled) return;
      setPages(pdf.numPages);
      for (let index = 1; index <= pdf.numPages; index++) {
        if (cancelled) return;
        const page = await pdf.getPage(index);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 1.3 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `Resume page ${index} of ${pdf.numPages}`);
        root.append(canvas);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('PDF preview is unavailable in this browser. Download the PDF to review it.');
        const rendering = page.render({ canvasContext: context, viewport });
        renders.push(rendering); await rendering.promise;
      }
    }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not render the PDF.'); });
    return () => { cancelled = true; renders.forEach((rendering) => rendering.cancel()); void task.destroy(); root.replaceChildren(); };
  }, [bytes]);
  return <section className="resume-preview" aria-label="PDF preview"><header><strong>PDF preview</strong><span>{pages ? `${pages} page${pages === 1 ? '' : 's'}` : bytes ? 'Rendering…' : 'Preparing…'}</span></header>{error && <p role="alert" className="notice error">{error}</p>}<div ref={container} className="resume-preview-pages" /></section>;
}
