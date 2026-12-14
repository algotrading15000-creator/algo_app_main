import fs from 'fs';
import path from 'path';

export interface DiscoveredStrategy {
  id: string;
  name: string;
  folder: string;
}

const STRATEGIES_DIR = path.resolve(process.cwd(), 'src', 'strategies');
const TEMPLATE_README_PATH = path.resolve(STRATEGIES_DIR, '_template', 'README.md');

/**
 * Scan src/strategies/ for installed strategy folders.
 * Intentionally ignores `_template`, dotfiles, and non-directory files.
 * Does NOT import, execute, or evaluate any strategy code.
 */
export function discoverStrategies(): DiscoveredStrategy[] {
  if (!fs.existsSync(STRATEGIES_DIR)) {
    return [];
  }
  const entries = fs.readdirSync(STRATEGIES_DIR, { withFileTypes: true });
  const results: DiscoveredStrategy[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folder = entry.name;
    if (folder.startsWith('.') || folder.startsWith('_')) continue;

    // Derive a clean human label from folder name without executing any code.
    const readable = folder
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase());

    results.push({
      id: folder,
      name: readable,
      folder: `src/strategies/${folder}`,
    });
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export function readStrategyTemplateReadme(): { path: string; content: string } {
  const relPath = 'src/strategies/_template/README.md';
  if (!fs.existsSync(TEMPLATE_README_PATH)) {
    return {
      path: relPath,
      content: 'Template README not found at src/strategies/_template/README.md.',
    };
  }
  return {
    path: relPath,
    content: fs.readFileSync(TEMPLATE_README_PATH, 'utf-8'),
  };
}
