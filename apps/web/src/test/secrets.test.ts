import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// CLAUDE.md: service-role keys stay server-side only. Nothing under apps/web may name one.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' ? [] : sourceFiles(path);
    return /\.(ts|tsx|css|html)$/.test(name) ? [path] : [];
  });
}

describe('browser code and secrets', () => {
  it('never mentions a service-role key', () => {
    const files = [...sourceFiles('src'), 'index.html'];
    const hits = files.filter((f) => /service[_-]?role/i.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('only reads VITE_ variables, none that sounds like a secret', () => {
    const used = new Set<string>();
    for (const f of sourceFiles('src')) {
      for (const m of readFileSync(f, 'utf8').matchAll(/import\.meta\.env\.(\w+)/g)) {
        used.add(m[1]!);
      }
    }
    for (const name of used) {
      if (['MODE', 'DEV', 'PROD', 'BASE_URL', 'SSR'].includes(name)) continue;
      expect(name).toMatch(/^VITE_/);
      expect(name).not.toMatch(/SECRET|SERVICE|PRIVATE/);
    }
  });
});
