import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function Modal({ className, labelId, onDismiss, children }: {
  className: string;
  labelId: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className={`workspace-dialog ${className}`} aria-labelledby={labelId}
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onDismiss(); }}>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
