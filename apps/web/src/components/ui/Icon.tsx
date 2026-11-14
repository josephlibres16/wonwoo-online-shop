import type { SVGProps } from 'react';

const paths = {
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  bag: 'M6 8h12l-1 12H7L6 8Zm3 0V7a3 3 0 0 1 6 0v1',
  search: 'm20 20-4-4m1-5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6 6 18',
  chevronRight: 'm9 6 6 6-6 6',
  check: 'm5 12 5 5 9-10',
  minus: 'M6 12h12',
  plus: 'M12 6v12M6 12h12',
  copy: 'M9 9h10v11H9V9Zm-4 6V4h10',
  chat: 'M5 5h14v10H10l-5 4V5Z',
  bolt: 'M13 3 5 13h6l-1 8 8-10h-6l1-8Z',
  truck: 'M3 6h11v9H3V6Zm11 3h4l3 3v3h-7V9ZM7 18a1.5 1.5 0 1 0 0-.01M17 18a1.5 1.5 0 1 0 0-.01',
  star: 'm12 4 2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6L7.1 19.2 8 13.7 4 9.8 9.5 9 12 4Z',
  upload: 'M12 16V4m-5 5 5-5 5 5M5 16v4h14v-4',
  file: 'M7 3h7l5 5v13H7V3Zm7 0v5h5M10 13h6M10 17h6',
  alert: 'M12 4 3 20h18L12 4Zm0 6v4m0 3v.01',
} as const;

export type IconName = keyof typeof paths;

/** Small stroke icon set. Decorative by default; pass `title` when it stands alone. */
export function Icon({
  name,
  title,
  size = 20,
  ...props
}: { name: IconName; title?: string; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  );
}
