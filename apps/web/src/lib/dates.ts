/** Dates are shown in Philippine time, whatever the shopper's device is set to. */
export function manilaDate(iso: string, withTime: boolean): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  }).format(new Date(iso));
}
