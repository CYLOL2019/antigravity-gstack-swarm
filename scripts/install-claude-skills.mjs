#!/usr/bin/env node
/**
 * Installs the Claude Code side of antigravity-gstack-swarm into ~/.claude:
 *   - every upstream gstack skill as ~/.claude/skills/gstack-<name>/ (same names as the Antigravity plugin),
 *     taken from the shared runtime's committed Claude render and pointed at that runtime
 *     (~/.claude/skills/gstack/... -> ~/.gemini/gstack/...), so one 1.7 GB runtime serves both hosts
 *     and only ~5 MB of text lands in ~/.claude (which otto copies into every session);
 *   - this repo's own Claude skills (claude/skills/*) and role agents (claude/agents/*.md).
 * Output is LF-only and deterministic, so the same gstack version gives byte-identical files on
 * every computer (otto's global layer sees them as "一致", not as conflicts).
 *
 * Ownership: every skill dir written here gets a `.gstack-swarm-owned` marker; agents are tracked in
 * ~/.claude/agents/.gstack-swarm-agents.json. A same-named skill/agent without that mark is never
 * overwritten (reported instead). Owned leftovers from an older gstack are pruned.
 *
 *   node scripts/install-claude-skills.mjs [--gstack-root DIR] [--claude-home DIR] [--dry-run] [--json]
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const MARKER = '.gstack-swarm-owned';
export const AGENTS_MANIFEST = '.gstack-swarm-agents.json';
/** Claude host skips this upstream skill (an outside reviewer must use a different harness). */
const SKIP_UPSTREAM = new Set(['claude-code', 'node_modules']);
const COPY_SUBDIRS = ['sections', 'references', 'templates', 'specialists'];

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/** ~/.claude/skills/gstack -> ~/.gemini/gstack (also $HOME / ${HOME} forms); relative .claude/skills/gstack is left alone. */
export function rewriteRuntimePaths(text) {
  return text.replace(/(\$\{HOME\}|\$HOME|~)\/\.claude\/skills\/gstack(?![A-Za-z0-9_-])/g, '$1/.gemini/gstack');
}

/** `name: review` -> `name: gstack-review` inside the first frontmatter block (root `gstack` and gstack-* untouched). */
export function prefixSkillName(text) {
  if (!text.startsWith('---\n')) return text;
  const end = text.indexOf('\n---', 4);
  if (end < 0) return text;
  const fm = text.slice(0, end).replace(/^name:[ \t]*(\S+)[ \t]*$/m, (line, name) => {
    if (name === 'gstack' || name.startsWith('gstack-')) return line;
    return `name: gstack-${name}`;
  });
  return fm + text.slice(end);
}

export function skillNameOf(text) {
  const m = /^---\n[\s\S]*?^name:[ \t]*(\S+)[ \t]*$/m.exec(text);
  return m ? m[1] : null;
}

const lf = s => s.replace(/\r\n/g, '\n');

/** Upstream skills: { destName -> { srcDir, files: [{ rel, text }] } } */
export function collectUpstreamSkills(gstackRoot) {
  const out = new Map();
  const rootSkill = path.join(gstackRoot, 'SKILL.md');
  if (fs.existsSync(rootSkill)) {
    out.set('gstack', { files: [{ rel: 'SKILL.md', text: lf(fs.readFileSync(rootSkill, 'utf8')) }] });
  }
  for (const entry of fs.readdirSync(gstackRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_UPSTREAM.has(entry.name)) continue;
    const dir = path.join(gstackRoot, entry.name);
    const skillMd = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(skillMd)) continue;
    const text = lf(fs.readFileSync(skillMd, 'utf8'));
    const name = skillNameOf(text);
    if (!name) continue;
    const dest = entry.name.startsWith('gstack-') ? entry.name : `gstack-${entry.name}`;
    const files = [{ rel: 'SKILL.md', text }];
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.isFile() && f.name.endsWith('.md') && f.name !== 'SKILL.md') {
        files.push({ rel: f.name, text: lf(fs.readFileSync(path.join(dir, f.name), 'utf8')) });
      }
    }
    for (const sub of COPY_SUBDIRS) {
      const subDir = path.join(dir, sub);
      if (!fs.existsSync(subDir)) continue;
      for (const rel of walk(subDir)) {
        if (rel.endsWith('.tmpl')) continue;
        files.push({ rel: path.posix.join(sub, rel), text: lf(fs.readFileSync(path.join(subDir, rel), 'utf8')) });
      }
    }
    out.set(dest, { files });
  }
  for (const v of out.values()) {
    for (const f of v.files) {
      f.text = rewriteRuntimePaths(f.text);
      if (f.rel === 'SKILL.md') f.text = prefixSkillName(f.text);
    }
  }
  return out;
}

function walk(dir, base = '') {
  const res = [];
  for (const e of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? path.posix.join(base, e.name) : e.name;
    if (e.isDirectory()) res.push(...walk(dir, rel));
    else if (e.isFile()) res.push(rel);
  }
  return res;
}

/** This repo's own Claude skills (claude/skills/<name>/...), copied verbatim. */
export function collectRepoSkills(repoRoot = REPO_ROOT) {
  const out = new Map();
  const base = path.join(repoRoot, 'claude', 'skills');
  if (!fs.existsSync(base)) return out;
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = path.join(base, e.name);
    out.set(e.name, { files: walk(dir).map(rel => ({ rel, text: lf(fs.readFileSync(path.join(dir, rel), 'utf8')) })) });
  }
  return out;
}

function sameContent(dir, files) {
  for (const f of files) {
    const p = path.join(dir, f.rel);
    if (!fs.existsSync(p) || lf(fs.readFileSync(p, 'utf8')) !== f.text) return false;
  }
  return true;
}

export function installSkills({ gstackRoot, claudeHome, repoRoot = REPO_ROOT, dryRun = false }) {
  const skillsDir = path.join(claudeHome, 'skills');
  const wanted = new Map([...collectUpstreamSkills(gstackRoot), ...collectRepoSkills(repoRoot)]);
  const report = { installed: [], unchanged: [], skippedForeign: [], pruned: [] };
  if (!dryRun) fs.mkdirSync(skillsDir, { recursive: true });

  for (const [name, { files }] of wanted) {
    const dest = path.join(skillsDir, name);
    const owned = fs.existsSync(path.join(dest, MARKER));
    if (fs.existsSync(dest) && !owned) {
      if (sameContent(dest, files)) { report.unchanged.push(name); continue; }
      report.skippedForeign.push(name);
      continue;
    }
    if (owned && sameContent(dest, files)) {
      // Also drop stale extra files from an older version.
      const keep = new Set(files.map(f => f.rel).concat(MARKER));
      const extra = walk(dest).filter(rel => !keep.has(rel));
      if (!extra.length) { report.unchanged.push(name); continue; }
    }
    report.installed.push(name);
    if (dryRun) continue;
    fs.rmSync(dest, { recursive: true, force: true });
    for (const f of files) {
      const p = path.join(dest, f.rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, f.text);
    }
    fs.writeFileSync(path.join(dest, MARKER), 'gstack-swarm\n');
  }

  if (fs.existsSync(skillsDir)) {
    for (const e of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      if (!e.isDirectory() || wanted.has(e.name)) continue;
      if (!fs.existsSync(path.join(skillsDir, e.name, MARKER))) continue;
      report.pruned.push(e.name);
      if (!dryRun) fs.rmSync(path.join(skillsDir, e.name), { recursive: true, force: true });
    }
  }
  return report;
}

export function installAgents({ claudeHome, repoRoot = REPO_ROOT, dryRun = false }) {
  const src = path.join(repoRoot, 'claude', 'agents');
  const agentsDir = path.join(claudeHome, 'agents');
  const manifestPath = path.join(agentsDir, AGENTS_MANIFEST);
  let manifest = [];
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { manifest = []; }
  const report = { installed: [], unchanged: [], skippedForeign: [], pruned: [] };
  const wanted = fs.existsSync(src) ? fs.readdirSync(src).filter(f => f.endsWith('.md')) : [];
  if (!dryRun) fs.mkdirSync(agentsDir, { recursive: true });
  for (const f of wanted) {
    const text = lf(fs.readFileSync(path.join(src, f), 'utf8'));
    const dest = path.join(agentsDir, f);
    if (fs.existsSync(dest)) {
      const have = lf(fs.readFileSync(dest, 'utf8'));
      if (have === text) { report.unchanged.push(f); continue; }
      if (!manifest.includes(f)) { report.skippedForeign.push(f); continue; }
    }
    report.installed.push(f);
    if (!dryRun) fs.writeFileSync(dest, text);
  }
  for (const f of manifest) {
    if (wanted.includes(f) || !fs.existsSync(path.join(agentsDir, f))) continue;
    report.pruned.push(f);
    if (!dryRun) fs.rmSync(path.join(agentsDir, f), { force: true });
  }
  const owned = wanted.filter(f => !report.skippedForeign.includes(f));
  if (!dryRun) fs.writeFileSync(manifestPath, JSON.stringify(owned, null, 2) + '\n');
  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const gstackRoot = path.resolve(arg('--gstack-root', process.env.GSTACK_ROOT || path.join(home, '.gemini', 'gstack')));
  const claudeHome = path.resolve(arg('--claude-home', process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')));
  const dryRun = process.argv.includes('--dry-run');
  if (!fs.existsSync(path.join(gstackRoot, 'SKILL.md'))) {
    console.error(`gstack runtime not found at ${gstackRoot} (run the installer first)`);
    process.exit(1);
  }
  const skills = installSkills({ gstackRoot, claudeHome, dryRun });
  const agents = installAgents({ claudeHome, dryRun });
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ skills, agents }, null, 2));
  } else {
    const line = (label, r) => `${label}: ${r.installed.length} written, ${r.unchanged.length} unchanged, ${r.pruned.length} pruned${r.skippedForeign.length ? `, NOT touched (not ours): ${r.skippedForeign.join(', ')}` : ''}`;
    console.log(`${dryRun ? '[dry-run] ' : ''}${line(`skills -> ${path.join(claudeHome, 'skills')}`, skills)}`);
    console.log(`${dryRun ? '[dry-run] ' : ''}${line(`agents -> ${path.join(claudeHome, 'agents')}`, agents)}`);
  }
  if (skills.skippedForeign.length || agents.skippedForeign.length) process.exitCode = 3;
}
