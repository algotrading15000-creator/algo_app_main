import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('App code isolation & zero mock data guard', () => {
  const root = process.cwd();
  const appFiles = [
    ...walkFiles(path.join(root, 'src')),
    ...walkFiles(path.join(root, 'server')),
    path.join(root, 'server.ts'),
  ].filter((f) => fs.existsSync(f));

  it('forbids app code from importing anything from tests/ fixtures', () => {
    const violations: string[] = [];
    const importRegex = /(?:from|import|require)\s*\(?['"]([^'"]+)['"]/g;

    for (const file of appFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      let match: RegExpExecArray | null;
      while ((match = importRegex.exec(content)) !== null) {
        const spec = match[1];
        if (/(^|\/)tests(\/|$)/.test(spec) || /fixture/i.test(spec)) {
          violations.push(`${path.relative(root, file)} -> ${spec}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids MockProvider, MockDataBanner, or DATA_SOURCE=MOCK in app code', () => {
    const violations: string[] = [];
    const forbidden = /\b(MockProvider|MockDataBanner)\b|DATA_SOURCE\s*=\s*['"]?MOCK/i;

    for (const file of appFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      if (forbidden.test(content)) {
        violations.push(path.relative(root, file));
      }
    }

    expect(violations).toEqual([]);
  });
});
