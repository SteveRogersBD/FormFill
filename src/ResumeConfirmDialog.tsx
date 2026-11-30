import { useEffect, useRef } from 'react';

export function ResumeConfirmDialog({ message, onResolve }: { message: string; onResolve: (accepted: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="resume-confirm-dialog" aria-labelledby="resume-confirm-heading" onCancel={() => onResolve(false)}>
    <h2 id="resume-confirm-heading">Confirm resume change</h2><p>{message}</p>
    <div className="resume-actions"><button className="button secondary" autoFocus onClick={() => onResolve(false)}>Keep editing</button><button className="button primary" onClick={() => onResolve(true)}>Continue</button></div>
  </dialog>;
}
