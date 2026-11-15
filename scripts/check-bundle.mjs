// Checks the built web app (apps/web/dist) after `npm run build` (security review S2, H1):
//   * no service-role key, secret key or other secret-shaped string in any shipped file
//   * no source maps
//   * index.html carries the Content-Security-Policy, with scripts limited to the site itself
// Run: npm run check:bundle   (CI runs it after the build)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'apps/web/dist';
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(path);
  }
};
try {
  walk(dist);
} catch {
  console.error(`${dist} not found: run "npm run build" first`);
  process.exit(1);
}

const problems = [];
const decode = (part) => {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

const patterns = [
  [/sb_secret_[A-Za-z0-9_-]{8,}/, 'a Supabase secret key'],
  [/service_role/i, 'the text "service_role"'],
  [
    /SUPABASE_SERVICE_ROLE_KEY|CRON_SECRET|RESEND_API_KEY|BREVO_API_KEY/,
    'a server-only variable name',
  ],
  [/\bre_[A-Za-z0-9]{20,}/, 'a Resend API key'],
  [/xkeysib-[a-z0-9]{20,}/, 'a Brevo API key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY/, 'a private key'],
];

for (const file of files) {
  if (file.endsWith('.map')) problems.push(`${file}: source map shipped`);
  if (!/\.(js|mjs|css|html|json|txt)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  // Any JWT in the bundle must be the anon key: a service_role token must never ship.
  for (const m of text.matchAll(
    /eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g,
  )) {
    const role = decode(m[1])?.role;
    if (role !== 'anon') problems.push(`${file}: a JWT with role "${role}" is in the bundle`);
  }
  for (const [re, what] of patterns) if (re.test(text)) problems.push(`${file}: ${what}`);
}

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/
  .exec(html)?.[1]
  ?.replaceAll('&#39;', "'");
if (!csp) {
  problems.push('index.html: no Content-Security-Policy meta tag');
} else {
  const script = /script-src ([^;]+)/.exec(csp)?.[1]?.trim() ?? '';
  if (script !== "'self'")
    problems.push(`index.html: script-src must be 'self' only, got "${script}"`);
  if (!csp.includes("default-src 'self'")) problems.push("index.html: default-src must be 'self'");
  if (/<script(?![^>]*\bsrc=)[^>]*>/.test(html))
    problems.push('index.html: inline <script> present');
}

if (problems.length) {
  console.error('Bundle check failed:\n' + problems.map((p) => '  - ' + p).join('\n'));
  process.exit(1);
}
console.log(`Bundle check passed: ${files.length} files, no secrets, no source maps, CSP present.`);
