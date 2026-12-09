import { useEffect, useRef, useState } from 'react';
import { officeRequest } from './officeApi';
import { diagnostic } from './diagnostics';

export function useLatexPreview(source: string, enabled: boolean) {
  const [preview, setPreview] = useState<{ source: string; bytes: Uint8Array } | null>(null);
  const [failure, setFailure] = useState<{ source: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [compiling, setCompiling] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const requested = useRef(0);

  useEffect(() => {
    if (!enabled || !source.trim()) {
      setCompiling(false);
      return;
    }
    let cancelled = false;
    const manual = requested.current !== attempt;
    requested.current = attempt;
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (cancelled) return;
        setCompiling(true);
        setFailure(null);
        try {
          const result = await officeRequest('latex/compile', { source }, true);
          if (!(result instanceof Uint8Array) || new TextDecoder().decode(result.subarray(0, 5)) !== '%PDF-') {
            throw new Error('The compiler returned an invalid PDF.');
          }
          if (!cancelled) setPreview({ source, bytes: result });
        } catch (reason) {
          if (!cancelled) {
            const status = reason instanceof Error && 'status' in reason ? reason.status : undefined;
            const message = status === 404
              ? 'The document server does not have the LaTeX compiler. Your source is available to edit or download.'
              : reason instanceof Error ? reason.message : 'Could not compile the resume.';
            setFailure({ source, message });
            diagnostic('latex_preview_failed', { ...(typeof status === 'number' ? { status } : {}) });
          }
        } finally {
          if (!cancelled) setCompiling(false);
        }
      });
    }, manual ? 0 : 850);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, enabled, attempt]);

  return {
    bytes: preview?.bytes ?? null,
    current: preview?.source === source ? preview.bytes : null,
    compiling,
    error: failure?.source === source ? failure.message : '',
    recompile: () => setAttempt((previous) => previous + 1),
  };
}
