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
});
