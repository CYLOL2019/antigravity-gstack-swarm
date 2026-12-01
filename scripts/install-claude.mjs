#!/usr/bin/env node
/**
 * Claude Code half of the installer, shared by install.ps1 (Windows) and install.sh (macOS / Linux).
 *
 *   node scripts/install-claude.mjs              skills + role agents into ~/.claude, hooks plugin into Claude Code
 *   node scripts/install-claude.mjs --uninstall  remove exactly what this installer owns
 *   options: --skip-plugin  --skip-skills  --gstack-root DIR  --claude-home DIR
 *
 * It never touches settings.json directly (the plugin carries the hooks) and never turns on
 * agent teams: that switch is the user's call per project (see README).
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AGENTS_MANIFEST, MARKER, installAgents, installSkills } from './install-claude-skills.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const MARKETPLACE = 'gstack-swarm';
const PLUGIN_ID = 'gstack-swarm@gstack-swarm';
const IS_WIN = process.platform === 'win32';
const has = f => process.argv.includes(f);
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
const gstackRoot = path.resolve(arg('--gstack-root', process.env.GSTACK_ROOT || path.join(home, '.gemini', 'gstack')));
const claudeHome = path.resolve(arg('--claude-home', process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')));

/** `claude` is an npm shim (.cmd) on Windows, so go through the shell there (one pre-quoted command line). */
function claude(args, { allowFail = false } = {}) {
  const r = IS_WIN
    ? spawnSync(['claude', ...args.map(a => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))].join(' '),
      { encoding: 'utf8', shell: true, timeout: 180000 })
    : spawnSync('claude', args, { encoding: 'utf8', timeout: 180000 });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) {
    throw new Error(`claude ${args.join(' ')} failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim().slice(0, 800)}`);
  }
  return r;
}
function claudeJson(args) {
  const out = claude([...args, '--json']).stdout.trim();
  return JSON.parse(out.slice(out.indexOf(out.trimStart()[0])));
}
function haveClaudeCli() {
  try { return (IS_WIN ? spawnSync('claude --version', { encoding: 'utf8', shell: true, timeout: 60000 }) : spawnSync('claude', ['--version'], { encoding: 'utf8', timeout: 60000 })).status === 0; } catch { return false; }
}

function installPlugin() {
  const markets = claudeJson(['plugin', 'marketplace', 'list']);
  const known = Array.isArray(markets) && markets.some(m => m.name === MARKETPLACE);
  if (known) claude(['plugin', 'marketplace', 'update', MARKETPLACE]);
  else claude(['plugin', 'marketplace', 'add', REPO_ROOT]);
  const plugins = claudeJson(['plugin', 'list']);
  const installed = Array.isArray(plugins) && plugins.some(p => (p.id || p.name) === PLUGIN_ID);
  // Re-install so the plugin cache always holds this checkout's hooks (same version number or not).
  if (installed) claude(['plugin', 'uninstall', PLUGIN_ID, '--keep-data']);
  claude(['plugin', 'install', PLUGIN_ID, '--scope', 'user']);
  return installed ? 'reinstalled' : 'installed';
}

function uninstall() {
  const removed = [];
  const skillsDir = path.join(claudeHome, 'skills');
  if (fs.existsSync(skillsDir)) {
    for (const e of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      if (e.isDirectory() && fs.existsSync(path.join(skillsDir, e.name, MARKER))) {
        fs.rmSync(path.join(skillsDir, e.name), { recursive: true, force: true });
        removed.push(`skills/${e.name}`);
      }
    }
  }
  const manifestPath = path.join(claudeHome, 'agents', AGENTS_MANIFEST);
  if (fs.existsSync(manifestPath)) {
    for (const f of JSON.parse(fs.readFileSync(manifestPath, 'utf8'))) {
      const p = path.join(claudeHome, 'agents', f);
      if (fs.existsSync(p)) { fs.rmSync(p, { force: true }); removed.push(`agents/${f}`); }
    }
    fs.rmSync(manifestPath, { force: true });
  }
  if (!has('--skip-plugin') && haveClaudeCli()) {
    claude(['plugin', 'uninstall', PLUGIN_ID], { allowFail: true });
    claude(['plugin', 'marketplace', 'remove', MARKETPLACE], { allowFail: true });
    removed.push(`plugin ${PLUGIN_ID}`);
  }
  console.log(`Claude Code: removed ${removed.length} item(s)${removed.length ? `: ${removed.join(', ')}` : ''}`);
}

if (has('--uninstall')) {
  uninstall();
} else {
  if (!fs.existsSync(path.join(gstackRoot, 'SKILL.md'))) {
    console.error(`gstack runtime not found at ${gstackRoot}; install the runtime first.`);
    process.exit(1);
  }
  let exit = 0;
  if (!has('--skip-skills')) {
    const s = installSkills({ gstackRoot, claudeHome });
    const a = installAgents({ claudeHome });
    console.log(`    skills -> ${path.join(claudeHome, 'skills')}: ${s.installed.length} written, ${s.unchanged.length} unchanged, ${s.pruned.length} pruned`);
    console.log(`    agents -> ${path.join(claudeHome, 'agents')}: ${a.installed.length} written, ${a.unchanged.length} unchanged, ${a.pruned.length} pruned`);
    const foreign = [...s.skippedForeign, ...a.skippedForeign];
    if (foreign.length) {
      console.warn(`    NOT overwritten (same name, not installed by gstack-swarm): ${foreign.join(', ')}`);
      exit = 3;
    }
  }
  if (!has('--skip-plugin')) {
    if (haveClaudeCli()) {
      console.log(`    hooks plugin ${PLUGIN_ID}: ${installPlugin()} (restart open Claude Code sessions to load it)`);
    } else {
      console.warn('    claude CLI not found: skipped the hooks plugin (skills and agents are still installed).');
    }
  }
  process.exitCode = exit;
}
