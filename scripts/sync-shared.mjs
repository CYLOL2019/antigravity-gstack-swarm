#!/usr/bin/env node
/**
 * Copies the host-neutral hook modules into both plugin folders so each plugin is
 * self-contained (Antigravity copies plugin/ into ~/.gemini/config/plugins; Claude Code
 * copies claude-plugin/ into its plugin cache).
 *
 *   node scripts/sync-shared.mjs          write the copies
 *   node scripts/sync-shared.mjs --check  exit 1 if any copy drifted (used by the test suite)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SHARED = ['lib-paths.mjs', 'gate-rules.mjs', 'win-browse-daemon.mjs'];
// [source, destination] pairs, relative to the repo root.
export const COPIES = [
  ...SHARED.map(f => [`shared/hooks/${f}`, `plugin/hooks/${f}`]),
  ...SHARED.map(f => [`shared/hooks/${f}`, `claude-plugin/hooks/${f}`]),
  // Bundled fallback for the Claude Code plugin cache (installed runtime copy wins).
  ['runtime/bin/gstack-swarm-lock.mjs', 'claude-plugin/hooks/gstack-swarm-lock.mjs'],
];

const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const check = process.argv.includes('--check');
let drift = 0;
for (const [src, dst] of COPIES) {
  const want = read(src);
  const dstAbs = path.join(ROOT, dst);
  const have = fs.existsSync(dstAbs) ? read(dst) : null;
  if (have === want) continue;
  if (check) {
    console.error(`DRIFT: ${dst} differs from ${src} (run: node scripts/sync-shared.mjs)`);
    drift++;
  } else {
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    fs.writeFileSync(dstAbs, want);
    console.log(`synced ${dst}`);
  }
}
if (check && drift) process.exit(1);
if (check) console.log('shared hook copies in sync');
