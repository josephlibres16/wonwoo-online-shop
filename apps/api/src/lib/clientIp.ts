import type { Request } from 'express';

/**
 * The caller's address as a rate-limit key. `req.ip` honours Express's `trust proxy` setting (set
 * from TRUST_PROXY in app.ts), so behind Vercel it is the visitor, not the proxy. An IPv6 visitor
 * owns a whole /64, so the key is that prefix: rotating addresses inside it does not reset a limit.
 */
export function clientIp(req: Pick<Request, 'ip'>): string {
  const ip = (req.ip ?? '').replace(/^::ffff:/i, '');
  if (!ip) return 'unknown';
  if (!ip.includes(':')) return ip;
  return `${expandIpv6(ip).slice(0, 4).join(':')}::/64`;
}

function expandIpv6(ip: string): string[] {
  const [head = '', tail = ''] = ip.split('%')[0]!.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = ip.includes('::')
    ? Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0')
    : [];
  return [...h, ...fill, ...t].map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''));
}
