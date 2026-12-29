import { useEffect, useRef, useState } from 'react';
import { officeRequest } from './officeApi';
import { diagnostic } from './diagnostics';

interface ProvidedPreview {
  source: string;
  bytes: Uint8Array;
}

export function useLatexPreview(source: string, enabled: boolean, provided?: ProvidedPreview | null) {
  const [preview, setPreview] = useState<{ source: string; bytes: Uint8Array } | null>(null);
  const [failure, setFailure] = useState<{ source: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [compiling, setCompiling] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const requested = useRef(0);
  const supplied = provided?.source === source ? provided.bytes : null;

  useEffect(() => {
    if (supplied) {
      setCompiling(false);
      setFailure(null);
      setPreview({ source, bytes: supplied });
      return;
    }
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
  }, [source, enabled, attempt, supplied]);

  return {
    bytes: supplied ?? preview?.bytes ?? null,
    current: supplied ?? (preview?.source === source ? preview.bytes : null),
    compiling: supplied ? false : compiling,
    error: supplied ? '' : failure?.source === source ? failure.message : '',
    recompile: () => setAttempt((previous) => previous + 1),
  };
}
