import { useEffect, useRef } from 'react';

export function ResumeConfirmDialog({ message, onResolve, heading = 'Confirm resume change' }: { message: string; onResolve: (accepted: boolean) => void; heading?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="resume-confirm-dialog" aria-labelledby="resume-confirm-heading" onCancel={() => onResolve(false)}>
    <h2 id="resume-confirm-heading">{heading}</h2><p>{message}</p>
    <div className="resume-actions"><button className="button secondary" autoFocus onClick={() => onResolve(false)}>Keep editing</button><button className="button primary" onClick={() => onResolve(true)}>Continue</button></div>
  </dialog>;
}
