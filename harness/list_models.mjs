// list_models.mjs — show every registered model; optional text filter.
// Usage: node harness/list_models.mjs [filter]
import { readFileSync } from 'node:fs';
import { existsSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const HOME = os.homedir();
const filter = process.argv[2]?.toLowerCase() ?? null;
const config = JSON.parse(readFileSync(resolve(ROOT, 'config/models.json'), 'utf8'));

const rows = config.models
  .filter((m) => !filter || m.alias.toLowerCase().includes(filter))
  .map((m) => {
    const p = m.path.replace('~', HOME);
    const ok = existsSync(p) ? '' : ' MISSING!';
    const heavy = m.heavy || m.external_launch ? ' [heavy]' : '';
    return `${m.alias.padEnd(48)} ${String(m.size_hint ?? '?').padStart(9)} ${m.mode.padEnd(5)} ctx${String(m.ctx).padStart(6)} port${String(m.port).padStart(5)}${heavy}${ok}`;
  });
console.log(rows.join('\n'));
console.log(`\n${rows.length} model(s)${filter ? ` matching '${filter}'` : ''} of ${config.models.length} registered`);
