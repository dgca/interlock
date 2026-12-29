import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('groups the feature index into titled areas', () => {
  const index = readFileSync(
    new URL('../docs/features.md', import.meta.url),
    'utf8',
  );

  expect( index ).toMatch(/^# Feature index$/m)
  expect( index.match(/^## .+$/gm)?.length).toBeGreaterThan(1);
});
