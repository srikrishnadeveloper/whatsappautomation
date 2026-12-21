import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const assetsDir = new URL('../dist/assets/', import.meta.url).pathname;
const forbidden = [
  '/whatsapp/logs',
  '[SERVER]',
  'browser log stream connected',
];

const violations = [];
for (const file of readdirSync(assetsDir)) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(join(assetsDir, file), 'utf8');
  for (const marker of forbidden) {
    if (source.includes(marker)) {
      violations.push(`${file}: production bundle contains backend log mirror marker ${JSON.stringify(marker)}`);
    }
  }
}

if (violations.length) {
  console.error(violations.join('\n'));
  process.exit(1);
}

console.log('production privacy verification passed');
