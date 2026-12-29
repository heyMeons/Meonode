import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronsRight } from 'lucide-react';

export interface SlideToConfirmProps {
  label?: string;
  confirmingLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
}

const TRACK_PADDING = 4;
const THUMB_SIZE = 40;
const CONFIRM_THRESHOLD = 0.88;

export function SlideToConfirm({
  label = '向右滑动确认发版上线',
  confirmingLabel = '正在发版上线…',
  busy = false,
  disabled = false,
  onConfirm,
}: SlideToConfirmProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [locked, setLocked] = useState(false);

  const progressRef = useRef(0);
  progressRef.current = progress;

  const busyRef = useRef(busy);
  busyRef.current = busy;

  const prevBusyRef = useRef(busy);
  const mountedRef = useRef(true);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startProgress: number;
    maxTravel: number;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Measure track width accurately & react to container resizes
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;

    const measure = () => {
      setTrackWidth(el.clientWidth);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-reset when parent busy transitions true -> false (e.g. failed release retry)
  useEffect(() => {
    if (prevBusyRef.current && !busy) {
      setLocked(false);
      setProgress(0);
    }
    prevBusyRef.current = busy;
  }, [busy]);

  const isConfirming = busy || locked;
  const isDisabled = disabled || isConfirming;
  const maxTravel = Math.max(0, trackWidth - TRACK_PADDING * 2 - THUMB_SIZE);
  const effectiveProgress = isConfirming ? 1 : progress;
  const offsetPx = effectiveProgress * maxTravel;
  const nearConfirm = effectiveProgress >= CONFIRM_THRESHOLD;

  const triggerConfirm = useCallback(async () => {
    if (disabled || busyRef.current || locked) return;
    setLocked(true);
    setProgress(1);

    try {
      const ret = onConfirm();
      if (ret && typeof (ret as PromiseLike<void>).then === 'function') {
        await ret;
        if (mountedRef.current && !busyRef.current) {
          setLocked(false);
          setProgress(0);
        }
      }
    } catch {
      if (mountedRef.current) {
        setLocked(false);
        setProgress(0);
      }
    }
  }, [disabled, locked, onConfirm]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDisabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const el = trackRef.current;
    const width = el ? el.clientWidth : trackWidth;
    if (width && width !== trackWidth) setTrackWidth(width);
    const travel = Math.max(1, width - TRACK_PADDING * 2 - THUMB_SIZE);

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startProgress: progressRef.current,
      maxTravel: travel,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const delta = e.clientX - drag.startX;
    const next = Math.max(0, Math.min(1, drag.startProgress + delta / drag.maxTravel));
    setProgress(next);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const finalProgress = progressRef.current;
    setDragging(false);

    if (!cancelled && finalProgress >= CONFIRM_THRESHOLD) {
      void triggerConfirm();
    } else {
      setProgress(0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isDisabled) return;
    if (e.key === 'End' || e.key === 'Enter') {
      e.preventDefault();
      void triggerConfirm();
    }
  };

  const rightClipPx = isConfirming
    ? 0
    : effectiveProgress > 0 && trackWidth > 0
      ? Math.max(0, trackWidth - (TRACK_PADDING + offsetPx + THUMB_SIZE))
      : trackWidth;

  const hintOpacity = isConfirming ? 0 : Math.max(0, 1 - effectiveProgress * 1.65);

  return (
    <div
      ref={trackRef}
      className={`slide-confirm-track ${dragging ? 'is-dragging' : ''} ${
        isConfirming ? 'is-confirming' : ''
      } ${nearConfirm ? 'is-ready' : ''} ${disabled ? 'is-disabled' : ''}`}
    >
      <div
        className="slide-confirm-fill"
        aria-hidden="true"
        style={{
          opacity: isConfirming || effectiveProgress > 0 ? 1 : 0,
          clipPath: `inset(0 ${rightClipPx}px 0 0)`,
        }}
      />

      <div className="slide-confirm-label" aria-live="polite">
        {isConfirming ? (
          <span className="slide-confirm-status">
            <span className="thinking-dot" aria-hidden="true" />
            <span>{confirmingLabel}</span>
          </span>
        ) : (
          <span
            className="slide-confirm-hint"
            style={{ opacity: hintOpacity }}
          >
            {label}
          </span>
        )}
      </div>

      <div
        role="slider"
        tabIndex={isDisabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(effectiveProgress * 100)}
        aria-valuetext={isConfirming ? confirmingLabel : label}
        aria-disabled={isDisabled}
        className={`slide-confirm-thumb ${dragging ? 'is-dragging' : ''} ${
          nearConfirm ? 'is-ready' : ''
        }`}
        style={{
          transform: `translate3d(${offsetPx}px, 0, 0)`,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onKeyDown={handleKeyDown}
      >
        {nearConfirm || isConfirming ? (
          <Check size={18} strokeWidth={2.2} aria-hidden="true" />
        ) : (
          <ChevronsRight size={18} strokeWidth={2.1} aria-hidden="true" />
        )}
      </div>
    </div>
  );
}
