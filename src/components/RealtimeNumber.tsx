import React, { useEffect, useRef, useState } from 'react';
import { interpolateNumericStep } from '../engine/realtimeCharts';

interface RealtimeNumberProps {
  value: number;
  formatter: (v: number) => string;
  className?: string;
  flashOnChange?: boolean;
  durationMs?: number;
}

export const RealtimeNumber: React.FC<RealtimeNumberProps> = ({
  value,
  formatter,
  className = '',
  flashOnChange = true,
  durationMs = 260,
}) => {
  const [displayValue, setDisplayValue] = useState<number>(value);
  const [flashDir, setFlashDir] = useState<'UP' | 'DOWN' | null>(null);
  const currentRef = useRef<number>(value);
  const rafRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!Number.isFinite(value)) return;
    const prev = currentRef.current;
    if (prev === value) return;

    if (flashOnChange && Number.isFinite(prev)) {
      setFlashDir(value > prev ? 'UP' : 'DOWN');
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setFlashDir(null), 480);
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || !Number.isFinite(prev) || durationMs <= 0) {
      currentRef.current = value;
      setDisplayValue(value);
      return;
    }

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const startVal = prev;
    const startTime = performance.now();

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const next = interpolateNumericStep(startVal, value, progress);
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [value, durationMs, flashOnChange]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const flashClass =
    flashDir === 'UP'
      ? 'animate-number-up'
      : flashDir === 'DOWN'
        ? 'animate-number-down'
        : '';

  return (
    <span className={`font-mono tabular-nums ${flashClass} ${className}`}>
      {formatter(displayValue)}
    </span>
  );
};
