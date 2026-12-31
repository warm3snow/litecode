import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useI18n } from '../lib/i18n';

interface ModalProps {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Modal
      title={title}
      eyebrow={t('PLEASE CONFIRM')}
      onClose={onCancel}
      width={440}
      footer={
        <>
          <button className="btn ghost" onClick={onCancel} type="button" disabled={busy}>
            {t('Cancel')}
          </button>
          <button className="btn danger" onClick={onConfirm} type="button" disabled={busy}>
            {busy ? t('Working…') : confirmLabel ?? t('Delete')}
          </button>
        </>
      }
    >
      <p className="confirm-text">{message}</p>
    </Modal>
  );
}

const modalStack: symbol[] = [];

export function Modal({ title, eyebrow, onClose, children, width = 560, footer }: ModalProps) {
  const { t } = useI18n();
  const tokenRef = useRef<symbol>(Symbol('modal'));
  useEffect(() => {
    const token = tokenRef.current;
    modalStack.push(token);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (modalStack[modalStack.length - 1] !== token) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const index = modalStack.lastIndexOf(token);
      if (index >= 0) modalStack.splice(index, 1);
    };
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="modal-panel"
        style={{ width: `min(${width}px, calc(100vw - 40px))` }}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="modal-head">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2>{title}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label={t('Close')}>
            <X size={17} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
