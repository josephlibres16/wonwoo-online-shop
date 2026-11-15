import type { RequestHandler } from 'express';

// Headers for every API response (security review H1, C1). The API only ever returns JSON, so its
// policy is the strictest one: nothing may load, frame or sniff a response. The web app's own
// headers are in vercel.json, and its Content-Security-Policy is written into index.html at build.
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // Private unless a route says otherwise: a new route can never be cached at the CDN by accident.
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

/**
 * For public catalog and site data only: the same for everyone, so the CDN may keep an anonymous
 * response for a few seconds (architecture §9). A request with a login is never cached.
 */
export const publicCache: RequestHandler = (req, res, next) => {
  res.setHeader('Vary', 'Authorization');
  res.setHeader(
    'Cache-Control',
    req.headers.authorization
      ? 'private, no-store'
      : 'public, s-maxage=30, stale-while-revalidate=300',
  );
  next();
};
