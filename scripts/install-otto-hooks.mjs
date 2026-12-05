#!/usr/bin/env node
/**
 * otto / CC Desk Tunnel server: gstack-swarm's server-side hooks, registered in ~/.claude/settings.json.
 *
 *   node scripts/install-otto-hooks.mjs [--claude-home DIR] [--hooks-dest DIR]
 *   node scripts/install-otto-hooks.mjs --uninstall
 *
 * Copies the hook files to a stable folder (default ~/.gemini/gstack-swarm-hooks, so switching branches in the
 * repo cannot break running sessions) and adds:
 *   PreToolUse  Bash|Monitor|PowerShell|Write|Edit|MultiEdit|NotebookEdit -> otto-role-guard.mjs
 *               (gstack-<role> agents must use the device sandbox and do not write files on the server)
 *   Stop, SubagentStop                  -> stop-gate.mjs        (gstack skill contract gate; reads server transcripts)
 * The /careful guard is not registered: it answers `ask`, which otto users turn off.
 * Entries are recognised by the hooks folder path: re-running replaces them, --uninstall removes exactly them.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(REPO_ROOT, 'claude-plugin', 'hooks');
export const FILES = ['otto-role-guard.mjs', 'hook-io.mjs', 'gate-rules.mjs', 'lib-paths.mjs', 'stop-gate.mjs'];
const MARKER = '.gstack-swarm-owned';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const home = process.env.HOME || os.homedir();
const claudeHome = path.resolve(arg('--claude-home', process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')));
const dest = path.resolve(arg('--hooks-dest', path.join(home, '.gemini', 'gstack-swarm-hooks')));
const settingsPath = path.join(claudeHome, 'settings.json');

const cmd = file => `node "${path.join(dest, file)}"`;

export function stripOurs(settings, hooksDir) {
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== 'object') return settings;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = groups
      .map(g => ({ ...g, hooks: (Array.isArray(g?.hooks) ? g.hooks : []).filter(h => !String(h?.command || '').includes(hooksDir)) }))
      .filter(g => g.hooks.length);
    if (kept.length) hooks[event] = kept; else delete hooks[event];
  }
  if (!Object.keys(hooks).length) delete settings.hooks;
  return settings;
}

export function addOurs(settings, hookCmd) {
  settings.hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  const push = (event, group) => { (settings.hooks[event] ||= []).push(group); };
  push('PreToolUse', { matcher: 'Bash|Monitor|PowerShell|Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: hookCmd('otto-role-guard.mjs'), timeout: 10 }] });
  push('Stop', { hooks: [{ type: 'command', command: hookCmd('stop-gate.mjs'), timeout: 8 }] });
  push('SubagentStop', { hooks: [{ type: 'command', command: hookCmd('stop-gate.mjs'), timeout: 8 }] });
  return settings;
}

function readSettings() {
  if (!fs.existsSync(settingsPath)) return {};
  let raw = fs.readFileSync(settingsPath, 'utf8');
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); }
  catch (err) { throw new Error(`${settingsPath} is not valid JSON; fix it first (nothing was changed): ${err.message}`); }
}

function writeSettings(settings) {
  fs.mkdirSync(claudeHome, { recursive: true });
  // Write through a symlinked settings.json to its target, and keep the file's mode.
  let target = settingsPath;
  try { target = fs.realpathSync(settingsPath); } catch { /* new file */ }
  let mode = 0o644;
  try { mode = fs.statSync(target).mode & 0o777; } catch { /* new file */ }
  const tmp = `${target}.gstack-swarm.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', { mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, target);
}

let isMain = false;
try { isMain = Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename); } catch { isMain = false; }
if (isMain) {
  try {
    const original = readSettings();
    const before = JSON.stringify(original);
    const settings = stripOurs(original, dest);
    if (process.argv.includes('--uninstall')) {
      if (JSON.stringify(settings) !== before) writeSettings(settings); // never reformat a file we had nothing in
      if (fs.existsSync(path.join(dest, MARKER))) fs.rmSync(dest, { recursive: true, force: true });
      console.log(`    otto hooks removed from ${settingsPath}`);
    } else {
      fs.mkdirSync(dest, { recursive: true });
      for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(dest, f));
      fs.writeFileSync(path.join(dest, MARKER), 'gstack-swarm');
      writeSettings(addOurs(settings, cmd));
      console.log(`    otto hooks -> ${dest}, registered in ${settingsPath} (PreToolUse Bash|Monitor|PowerShell|Write|Edit|MultiEdit|NotebookEdit, Stop, SubagentStop)`);
    }
  } catch (err) {
    console.error(`otto hooks: ${err.message}`);
    process.exit(1);
  }
}
