import { useEffect, useState } from 'react';
import { cn } from './cn';

function parts(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    over: total === 0,
  };
}

const two = (n: number) => String(n).padStart(2, '0');

/** Ticking time left until `until`. `clock` = dark HH:MM:SS tiles; `text` = "3d : 14h : 22m". */
export function Countdown({
  until,
  variant = 'text',
  className,
}: {
  until: Date;
  variant?: 'clock' | 'text';
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const t = parts(until.getTime() - now);
  if (t.over) return <span className={className}>Closed</span>;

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
      </span>
    );
  }
  return (
    <span className={cn('font-extrabold tabular-nums', className)}>
      {t.days}d : {t.hours}h : {t.minutes}m
    </span>
  );
}
