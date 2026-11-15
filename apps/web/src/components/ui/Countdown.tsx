import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from './cn';

// Rounded up, so zero means the moment has really passed (the parent re-checks state then).
function parts(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    over: total === 0,
  };
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * Ticking time left until `until`. `clock` = dark HH:MM:SS tiles; `text` = "3d : 14h : 22m".
 * At zero it shows `ended` and calls `onEnd` once, so the parent can move on to the next state
 * (a drop opening, a cut-off closing) without a reload. `suffix` (" left") shows only while running.
 */
export function Countdown({
  until,
  variant = 'text',
  className,
  ended = 'Closed',
  suffix,
  onEnd,
}: {
  until: Date;
  variant?: 'clock' | 'text';
  className?: string;
  ended?: ReactNode;
  suffix?: ReactNode;
  onEnd?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const t = parts(until.getTime() - now);

  const onEndRef = useRef(onEnd);
  useEffect(() => {
    onEndRef.current = onEnd;
  }, [onEnd]);
  const target = until.getTime();
  const firedFor = useRef<number | null>(null);
  useEffect(() => {
    if (t.over && firedFor.current !== target) {
      firedFor.current = target;
      onEndRef.current?.();
    }
  }, [t.over, target]);

  if (t.over) return <span className={className}>{ended}</span>;

  if (variant === 'clock') {
    const hours = t.days * 24 + t.hours;
    return (
      <span className={cn('inline-flex items-center gap-1 font-extrabold', className)}>
        {[two(hours), two(t.minutes), two(t.seconds)].map((v, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            {i > 0 && <span aria-hidden>:</span>}
            <span className="rounded-md bg-ink px-2 py-1 text-white tabular-nums">{v}</span>
          </span>
        ))}
        {suffix}
      </span>
    );
  }
  return (
    <span className={className}>
      <span className="font-extrabold tabular-nums">
        {t.days}d : {t.hours}h : {t.minutes}m
      </span>
      {suffix}
    </span>
  );
}
