// Static source guards for the accessibility primitives the app ships.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(join(here, '../../..', p), 'utf8');

describe('accessibility structural pins', () => {
  it('skip-navigation link present in the layout shell', () => {
    const layout = read('src/components/Layout.tsx');
    expect(layout).toMatch(/skip-link/);
    expect(layout).toMatch(/#main-content/);
  });

  it('main landmark carries the skip target id', () => {
    const layout = read('src/components/Layout.tsx');
    expect(layout).toMatch(/id="main-content"/);
  });

  it('skip target is focusable — id without tabIndex strands activation on <body>', () => {
    // Production-proven on the storefront: an anchor target without
    // tabIndex={-1} never receives focus, stranding keyboard users.
    const layout = read('src/components/Layout.tsx');
    expect(layout).toMatch(/id="main-content"[^>]*tabIndex/);
  });

  it('skip-link focus styles exist in the stylesheet', () => {
    const css = read('src/index.css');
    expect(css).toMatch(/\.skip-link:focus-visible/);
  });

  it('error boundary mounted at the app root', () => {
    const main = read('src/main.tsx');
    expect(main).toMatch(/ErrorBoundary/);
  });

  it('public landing page has a main landmark — axe-proven absent in production', () => {
    const src = read('src/pages/Landing.tsx');
    expect(src).toContain('<main>');
  });

  it('landing heading order never skips levels — capabilities cards need a section heading', () => {
    const src = read('src/pages/Landing.tsx');
    expect(src).toContain('id="capabilities-heading"');
  });
});

describe('contrast structural pins', () => {
  it('sidebar connected badge carries sufficient-contrast light color and a dark variant', () => {
    // Production-proven: bare text-emerald-700 measures ~4.3:1 on the translucent
    // active tint — below WCAG AA for 10px text — and lacked a dark-mode variant.
    const layout = read('src/components/Layout.tsx');
    expect(layout).toMatch(/text-emerald-800 dark:text-emerald-400"?>on</);
    expect(layout).not.toMatch(/text-emerald-700[^"]*>on</);
  });
});

describe('production privacy surface', () => {
  it('backend log mirroring is gated to development builds', () => {
    const main = read('src/main.tsx');
    expect(main).toMatch(/if \(import\.meta\.env\.DEV\) \{[\s\S]*startBrowserLogger\(\)/);
    expect(main).not.toMatch(/^startBrowserLogger\(\)/m);
  });
});

describe('build identity surface', () => {
  it('excludes only vite config evaluation temporaries, never arbitrary timestamp-named source dirt', () => {
    const config = read('vite.config.ts');
    expect(config).toContain('vite\\.config\\.[cm]?[jt]s\\.timestamp-');
    expect(config).not.toContain(".includes('.timestamp-')");
    expect(config).not.toContain('.includes(".timestamp-")');
    expect(config).toContain('if (process.env.VERCEL) return sha');
  });
});
