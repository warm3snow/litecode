import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, ChevronLeft, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';

interface TourStep {
  id: string;
  selector?: string;
  placement?: 'right' | 'bottom' | 'top' | 'center';
  title: string;
  body: string;
}

interface TourLayout {
  left: number;
  top: number;
  placement: 'right' | 'bottom' | 'top' | 'center';
  arrow: number;
  rect: DOMRect | null;
}

interface OnboardingTourProps {
  onFinish: () => void;
}

const MARGIN = 14;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

export function OnboardingTour({ onFinish }: OnboardingTourProps) {
  const { t } = useI18n();
  const [stepIndex, setStepIndex] = useState(0);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<TourLayout | null>(null);

  const steps = useMemo<TourStep[]>(
    () => [
      {
        id: 'welcome',
        placement: 'center',
        title: t('Welcome to Litecode'),
        body: t('Litecode turns your requests into tasks on a board and hands them to the AI tools already installed on this computer.'),
      },
      {
        id: 'projects',
        selector: '[data-tour="new-project"]',
        placement: 'bottom',
        title: t('Start with a project'),
        body: t('Each project is a local workspace folder. Click New Project to pick a folder or let Litecode create one; Git is optional.'),
      },
      {
        id: 'agents',
        selector: '[data-tour="nav-agents"]',
        placement: 'right',
        title: t('Create an Agent'),
        body: t('Agents run tasks with the AI CLI you already signed in to. Choose a runtime, bind Skills if needed, and mark one as the default Agent.'),
      },
      {
        id: 'assistant',
        selector: '[data-tour="nav-assistant"]',
        placement: 'right',
        title: t('Meet the Assistant'),
        body: t('The Assistant chats with your default Agent, keeps a persistent Soul and Memory, and can create scheduled automations from natural language.'),
      },
      {
        id: 'workflow',
        placement: 'center',
        title: t('Review every result'),
        body: t('Tasks move from To Do to In Progress, then To Review. Accept the result to finish, or comment with screenshots to send it back for another pass.'),
      },
    ],
    [t],
  );

  const step = steps[stepIndex] ?? steps[0];
  const lastStep = stepIndex === steps.length - 1;

  const updateLayout = useCallback(() => {
    const bubble = bubbleRef.current;
    if (!bubble) return;
    const bw = bubble.offsetWidth;
    const bh = bubble.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const centered = (): TourLayout => ({
      left: Math.max(MARGIN, (vw - bw) / 2),
      top: Math.max(MARGIN, (vh - bh) / 2),
      placement: 'center',
      arrow: 0,
      rect: null,
    });
    const target = step.selector ? (document.querySelector(step.selector) as HTMLElement | null) : null;
    if (!target) {
      setLayout(centered());
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setLayout(centered());
      return;
    }
    const fitsRight = rect.right + 16 + bw <= vw - MARGIN;
    const fitsBottom = rect.bottom + 16 + bh <= vh - MARGIN;
    const fitsTop = rect.top - 16 - bh >= MARGIN;
    let placement = step.placement ?? 'bottom';
    if (placement === 'right' && !fitsRight) placement = fitsBottom ? 'bottom' : fitsTop ? 'top' : 'center';
    else if (placement === 'bottom' && !fitsBottom) placement = fitsTop ? 'top' : fitsRight ? 'right' : 'center';
    else if (placement === 'top' && !fitsTop) placement = fitsBottom ? 'bottom' : fitsRight ? 'right' : 'center';

    if (placement === 'center') {
      setLayout(centered());
      return;
    }
    if (placement === 'right') {
      const left = rect.right + 16;
      const top = clamp(rect.top + rect.height / 2 - bh / 2, MARGIN, Math.max(MARGIN, vh - bh - MARGIN));
      const arrow = clamp(rect.top + rect.height / 2 - top - 7, 16, Math.max(16, bh - 30));
      setLayout({ left, top, placement, arrow, rect });
      return;
    }
    const left = clamp(
      rect.left + rect.width / 2 - bw / 2,
      MARGIN,
      Math.max(MARGIN, vw - bw - MARGIN),
    );
    const arrow = clamp(rect.left + rect.width / 2 - left - 7, 16, Math.max(16, bw - 30));
    if (placement === 'top') {
      setLayout({ left, top: Math.max(MARGIN, rect.top - bh - 16), placement, arrow, rect });
    } else {
      setLayout({ left, top: rect.bottom + 16, placement, arrow, rect });
    }
  }, [step.placement, step.selector]);

  useLayoutEffect(() => {
    updateLayout();
  }, [updateLayout, stepIndex, t]);

  useEffect(() => {
    const onResize = () => updateLayout();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [updateLayout]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onFinish();
      } else if (event.key === 'ArrowRight' && !lastStep) {
        setStepIndex((index) => Math.min(steps.length - 1, index + 1));
      } else if (event.key === 'ArrowLeft' && stepIndex > 0) {
        setStepIndex((index) => Math.max(0, index - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lastStep, onFinish, stepIndex, steps.length]);

  const rect = layout?.rect ?? null;
  const bubbleStyle: CSSProperties = layout
    ? ({
        left: layout.left,
        top: layout.top,
        '--tour-arrow': `${layout.arrow}px`,
      } as CSSProperties)
    : { left: 0, top: 0, visibility: 'hidden' };

  return createPortal(
    <div className="tour-layer" role="presentation">
      {rect ? (
        <div
          className="tour-spotlight"
          style={{
            left: rect.left - 6,
            top: rect.top - 6,
            width: rect.width + 12,
            height: rect.height + 12,
          }}
        />
      ) : (
        <div className="tour-backdrop" />
      )}
      <div
        ref={bubbleRef}
        className={`tour-bubble placement-${layout?.placement ?? 'center'}`}
        style={bubbleStyle}
        role="dialog"
        aria-modal="true"
        aria-label={t('Getting started')}
      >
        <div className="tour-bubble-head">
          <span className="tour-step-count">
            {t('Step {current} of {total}', { current: stepIndex + 1, total: steps.length })}
          </span>
          <button
            className="tour-close"
            onClick={onFinish}
            title={t('Skip tour')}
            aria-label={t('Skip tour')}
            type="button"
          >
            <X size={15} />
          </button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-bubble-foot">
          <div className="tour-dots" aria-hidden="true">
            {steps.map((item, index) => (
              <span key={item.id} className={`tour-dot ${index === stepIndex ? 'active' : ''}`} />
            ))}
          </div>
          <div className="tour-actions">
            {stepIndex > 0 && (
              <button
                className="tour-btn ghost"
                onClick={() => setStepIndex((index) => Math.max(0, index - 1))}
                type="button"
              >
                <ChevronLeft size={14} /> {t('Back')}
              </button>
            )}
            {lastStep ? (
              <button className="tour-btn primary" onClick={onFinish} type="button">
                <Check size={14} /> {t('Start using Litecode')}
              </button>
            ) : (
              <button
                className="tour-btn primary"
                onClick={() => setStepIndex((index) => Math.min(steps.length - 1, index + 1))}
                type="button"
              >
                {t('Next')} <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
