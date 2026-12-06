#!/usr/bin/env node
/**
 * gstack-swarm-lock — Zero-Trust File-Ownership & Session-Freeze Engine for gstack swarms.
 * Shared by both hosts: Antigravity /swarm workers (one conversation per worker, role read from the
 * transcript) and Claude Code teammates/subagents (role read from the hook's `agent_type`,
 * `gstack-<role>`). Same rules, same files, same CLI on both.
 *
 * Capabilities:
 *   1. Explicit per-conversation locks: `~/.gstack/swarm-locks/<conversationId>.json`
 *   2. Automatic `/swarm` worker identity detection from the first message in Antigravity's `transcriptPath` (`@pm-ceo`,
 *      `@qa-lead`, `@be-dev`, etc.), with coordinator immunity (a `/swarm` coordinator is never a restricted worker)
 *      and shard normalization (`fe-dev-1` -> `fe-dev`, `qa-tester-1` -> `qa-tester`).
 *   3. Project-level role ownership table: `<cwd>/.gstack/swarm-ownership.json` (with shard fallback)
 *   4. Built-in Zero-Trust Swarm Role & Anti-Tamper Invariants:
 *      - `pm-ceo` / `pm-*`: cannot edit implementation code (`*.ts/js/py/go/rs/java/...`).
 *      - `test-designer*`: owns `.gstack/qa-matrix.json` and `docs/qa/**` only.
 *      - `qa-tester*` / `prod-tester*` / `qa-lead` / `qa-*` / `reviewer-*`: never product source (`src/**`, `app/**`, …);
 *        QA executors also never write `.gstack/qa-matrix.json` directly (must use `gstack test-matrix record`).
 *   5. Session-scoped `/freeze` (`~/.gstack/freeze-sessions/<conversationId>.txt`) so parallel Swarm workers never freeze each other.
 *   6. Role-keyed locks and freezes (`swarm-locks/role-<role>.json`, `freeze-sessions/role-<role>.txt`) for hosts
 *      where a worker cannot know its own conversation id (Claude Code subagents / in-process teammates).
 *   7. Device-side enforcement for otto / CC Desk Tunnel (Claude Code on a server, files on your computers over ssh):
 *      `team-start` records the project root, `run --role <role>` (also `gstack swarm-run`) runs a role's shell script
 *      from stdin under a macOS `sandbox-exec` profile built from the same rules (mode=enforce), or runs it and then
 *      reports out-of-bounds changes from `git status` (mode=audit: Windows Git Bash, Linux).
 */
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 3 = device sandbox (`run` / `profile` / `team-start`) + `deviceScope` option. Hooks skip copies older than 2. */
export const ENGINE_VERSION = 3;

export function stateRoot() {
  return process.env.GSTACK_STATE_ROOT || process.env.GSTACK_HOME || path.join(os.homedir(), '.gstack');
}

function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir();
}

function locksDir() {
  const d = path.join(stateRoot(), 'swarm-locks');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function freezeSessionsDir() {
  const d = path.join(stateRoot(), 'freeze-sessions');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function normalizePosix(p, baseDir = process.cwd()) {
  const resolved = path.resolve(baseDir, p).replace(/\\/g, '/');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Regex source (no surrounding slashes) for a glob, anchored to an absolute path. Also used verbatim in sandbox profiles. */
export function globToRegexSource(globPattern, baseDir) {
  let g = globPattern.trim().replace(/\\/g, '/');
  if (!path.isAbsolute(g) && !/^[a-zA-Z]:\//.test(g)) {
    g = normalizePosix(path.join(baseDir, g));
  } else {
    g = normalizePosix(g);
  }
  if (g.endsWith('/')) g += '**';
  const escaped = g
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___GLOBSTAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/___GLOBSTAR___/g, '.*');
  return `^${escaped}$`;
}

export function globToRegExp(globPattern, baseDir) {
  return new RegExp(globToRegexSource(globPattern, baseDir));
}

export function baseShardRole(role) {
  if (!role) return '';
  return role.replace(/-\d+$/, '');
}

export function isCoordinatorTranscript(head) {
  if (!head) return false;
  if (/[/\\]skills[/\\]gstack-swarm[/\\]SKILL\.md/i.test(head)) return true;
  if (/# You are the swarm coordinator|[/\\]native_swarm[/\\]SKILL\.md/i.test(head)) return true;
  return false;
}

function extractFirstInputContent(head) {
  const lines = head.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('{')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj?.type === 'USER_INPUT' && typeof obj.content === 'string') return obj.content;
        if (typeof obj?.content === 'string' && obj.content.trim()) return obj.content;
      } catch {
        /* partial line */
      }
    } else {
      return head;
    }
  }
  return '';
}

export function detectSwarmWorkerRole(conversationId, transcriptPath) {
  if (!conversationId || !transcriptPath || !fs.existsSync(transcriptPath)) return null;
  let head = '';
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(24576);
    const bytes = fs.readSync(fd, buf, 0, 24576, 0);
    fs.closeSync(fd);
    head = buf.subarray(0, bytes).toString('utf8');
  } catch {
    return null;
  }
  if (!head) return null;

  const cacheFile = path.join(locksDir(), '.role-cache.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { cache = {}; }

  if (isCoordinatorTranscript(head)) {
    if (cache[conversationId] !== null) {
      cache[conversationId] = null;
      try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* ignore */ }
    }
    return null;
  }

  if (Object.hasOwn(cache, conversationId)) return cache[conversationId];

  const firstContent = extractFirstInputContent(head);
  if (/^\s*(?:<[^>]+>\s*)*\/swarm\b/i.test(firstContent)) {
    cache[conversationId] = null;
    try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* ignore */ }
    return null;
  }

  let detected = null;
  const m = /(?:^|\n)\s*(?:<[^>]+>\s*)*@([a-z0-9][a-z0-9_-]{1,23})\b/i.exec(firstContent);
  if (m) {
    const candidate = m[1].toLowerCase();
    if (!['coordinator', 'all', 'narrator', 'monitor'].includes(candidate)) {
      if (/swarm_worker|read_board|post_message|\[swarm:gstack-swarm\]|【任务目标】|【核心职责】|【必读技能】|You own /i.test(head)) {
        detected = candidate;
      }
    }
  }

  if (detected !== null || head.length >= 4096) {
    cache[conversationId] = detected;
    try {
      const keys = Object.keys(cache);
      if (keys.length > 200) delete cache[keys[0]];
      fs.writeFileSync(cacheFile, JSON.stringify(cache));
    } catch { /* ignore */ }
  }
  return detected;
}

/** Claude Code: agent types `gstack-<role>` (the gstack-swarm role definitions) are swarm roles. */
export function roleFromAgentType(agentType) {
  if (typeof agentType !== 'string') return null;
  const m = /^gstack-([a-z0-9][a-z0-9_-]{1,40})$/i.exec(agentType.trim());
  return m ? m[1].toLowerCase() : null;
}

function safeKey(s) {
  return String(s).replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function roleKey(role) {
  return `role-${safeKey(String(role).replace(/^@/, '').toLowerCase())}`;
}

/* ------------------------------------------------------------------ */
/* Shared-writable paths (device scope: build output, caches, .git)    */
/* ------------------------------------------------------------------ */

/** Folders any role may write at any depth of the project (build output, caches, virtualenvs). */
export const SHARED_DIR_NAMES = [
  'node_modules', 'dist', 'build', '\\.next', '__pycache__', '\\.venv', '\\.mypy_cache', '\\.ruff_cache',
  '\\.pytest_cache', 'coverage', 'target', '\\.turbo', '\\.cache', 'test-results', 'playwright-report',
  '\\.svelte-kit', '\\.nuxt', '\\.output', '\\.parcel-cache', '\\.tox',
];

export function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `dir/**` also covers the directory itself, so `mkdir dir` works. */
function dirGlobSource(glob, baseDir) {
  const src = globToRegexSource(glob, baseDir);
  return src.endsWith('/.*$') ? `${src.slice(0, -4)}(/.*)?$` : src;
}

/** Regex sources of the shared-writable paths under `rootNorm` (normalized, absolute). Same strings in JS and SBPL. */
export function sharedWritableSources(rootNorm, extraGlobs = []) {
  const r = escapeRegex(rootNorm.replace(/\/+$/, ''));
  return [
    `^${r}/(.*/)?(${SHARED_DIR_NAMES.join('|')})(/.*)?$`,
    `^${r}/\\.(git|gstack)(/.*)?$`,
    `^${r}/(next-env\\.d\\.ts|[^/]*\\.tsbuildinfo|\\.eslintcache|\\.coverage[^/]*)$`,
    ...extraGlobs.filter(g => typeof g === 'string' && g.trim()).map(g => dirGlobSource(g, rootNorm)),
  ];
}

function isSharedWritable(normFile, scope) {
  return sharedWritableSources(normalizePosix(scope.root), scope.extra || []).some(s => new RegExp(s).test(normFile));
}

function frozenOutside(key, normFile, baseDir, filePath, unfreezeCmd) {
  const sessFreeze = path.join(stateRoot(), 'freeze-sessions', `${key}.txt`);
  if (!fs.existsSync(sessFreeze)) return null;
  const frozenDir = normalizePosix(fs.readFileSync(sessFreeze, 'utf8').trim(), baseDir).replace(/\/+$/, '');
  if (frozenDir && normFile !== frozenDir && !normFile.startsWith(frozenDir + '/')) {
    return {
      allowed: false,
      reason: `[gstack session-freeze] Blocked: "${filePath}" is outside this session's frozen directory "${frozenDir}". Run "${unfreezeCmd}" when done.`,
    };
  }
  return null;
}

const CODE_EXTS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'kt', 'cs', 'c', 'cpp', 'h', 'hpp', 'vue', 'svelte', 'rb', 'php', 'swift'];
const CODE_EXT_RE = new RegExp(`\\.(${CODE_EXTS.join('|')})$`, 'i');
const VERIFIER_DIRS = ['src', 'app', 'server', 'client', 'components', 'pages', 'controllers', 'services', 'models'];
const VERIFIER_DIR_RE = new RegExp(`/(${VERIFIER_DIRS.join('|')})/`, 'i');
const TEST_FILE_RE = /\.(test|spec)\./i;

function isPmRole(role) { return baseShardRole(role) === 'pm-ceo' || role.startsWith('pm-'); }
function isTestDesignerRole(role) { return baseShardRole(role) === 'test-designer' || role.startsWith('test-designer'); }
function isQaExecutorRole(role) {
  const b = baseShardRole(role);
  return b === 'qa-tester' || b === 'prod-tester' || b === 'qa-lead' || role.startsWith('qa-') || role.startsWith('prod-tester');
}
function isVerifierRole(role) { return isQaExecutorRole(role) || baseShardRole(role) === 'reviewer-cso' || role.startsWith('reviewer'); }
const TEST_DESIGNER_OK_RE = /\/\.gstack\/|\/docs\/qa\/|test-plan\.md$/i;

function applyRule(rule, workerLabel, normFile, rawPath, baseDir, shared = false) {
  const ruleBase = rule.cwd || baseDir;
  const denies = Array.isArray(rule.deny) ? rule.deny : [];
  for (const d of denies) {
    if (globToRegExp(d, ruleBase).test(normFile)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Blocked: Swarm worker "@${workerLabel}" is forbidden from editing "${rawPath}" (matches deny "${d}"). Post on the swarm board to coordinate with the owning worker or @coordinator.`,
      };
    }
  }
  const allows = Array.isArray(rule.allow) ? rule.allow : [];
  if (allows.length > 0 && !shared) {
    const matched = allows.some(a => globToRegExp(a, ruleBase).test(normFile));
    if (!matched) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Blocked: "${rawPath}" is outside Swarm worker "@${workerLabel}"'s owned paths [${allows.join(', ')}]. Coordinate via @coordinator on the swarm board.`,
      };
    }
  }
  return { allowed: true };
}

/**
 * @param {object} o
 * @param {string} [o.conversationId] Antigravity conversation id / Claude Code agent_id or session_id.
 * @param {string} [o.transcriptPath] Antigravity transcript (role auto-detection). Ignored when `role` is given.
 * @param {string} o.filePath
 * @param {string} [o.cwd]
 * @param {string|null} [o.role] Role already known by the host (Claude Code: roleFromAgentType(agent_type)).
 *   `null` = known to be no swarm role; `undefined` = detect from the transcript (Antigravity).
 * @param {string[]} [o.extraAllowedRoots] Host scratch areas that are always writable (Claude Code plans/memory).
 * @param {{root: string, extra?: string[]}} [o.deviceScope] Device sandbox semantics (otto `run`): shared-writable
 *   paths under `root` are exempt from owned-path lists, freezes and role invariants (not from explicit deny globs),
 *   verifier invariants look at the path below `root`, and only `architect` may edit `.gstack/swarm-ownership.json`.
 */
export function checkSwarmOwnership({ conversationId, transcriptPath, filePath, cwd, role: knownRole, extraAllowedRoots = [], deviceScope }) {
  if (!filePath) return { allowed: true };
  const baseDir = cwd || process.cwd();
  const normFile = normalizePosix(filePath, baseDir);

  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const appData = normalizePosix(path.join(home, '.gemini', 'antigravity', 'brain'));
  const gstackState = normalizePosix(stateRoot());
  if (normFile.startsWith(appData + '/') || normFile.startsWith(gstackState + '/')) {
    return { allowed: true };
  }
  for (const extra of extraAllowedRoots) {
    if (extra && normFile.startsWith(normalizePosix(extra).replace(/\/+$/, '') + '/')) return { allowed: true };
  }

  const shared = deviceScope?.root ? isSharedWritable(normFile, deviceScope) : false;

  // 1. Session-scoped /freeze (`~/.gstack/freeze-sessions/<conversationId>.txt`)
  if (conversationId) {
    const blocked = frozenOutside(safeKey(conversationId), normFile, baseDir, filePath,
      `gstack swarm-lock unfreeze-session --session ${conversationId}`);
    if (blocked && !shared) return blocked;
  }

  const role = knownRole !== undefined ? knownRole : detectSwarmWorkerRole(conversationId, transcriptPath);

  if (deviceScope?.root && role && role !== 'architect'
      && normFile === `${normalizePosix(deviceScope.root).replace(/\/+$/, '')}/.gstack/swarm-ownership.json`) {
    return { allowed: false, reason: `[gstack-swarm-lock] Blocked: only @architect edits .gstack/swarm-ownership.json ("@${role}" tried).` };
  }

  // 1b. Role-keyed /freeze (`~/.gstack/freeze-sessions/role-<role>.txt`)
  if (role) {
    const blocked = frozenOutside(roleKey(role), normFile, baseDir, filePath,
      `gstack swarm-lock unfreeze-session --role ${role}`);
    if (blocked && !shared) return blocked;
  }

  // 2. Explicit per-conversation Swarm lock
  const dir = path.join(stateRoot(), 'swarm-locks');
  if (conversationId && fs.existsSync(dir)) {
    const lockFile = path.join(dir, `${conversationId.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
    if (fs.existsSync(lockFile)) {
      let rule;
      try { rule = JSON.parse(fs.readFileSync(lockFile, 'utf8')); }
      catch { return { allowed: false, reason: `[gstack-swarm-lock] Corrupt lock file ${lockFile} (fail closed).` }; }
      return applyRule(rule, rule.worker || conversationId, normFile, filePath, baseDir, shared);
    }
  }

  // Hard Anti-Tamper Invariant (applies even if a custom swarm-ownership.json exists): QA executors must not
  // edit `.gstack/qa-matrix.json` directly. Not applied in device scope: a sandbox cannot tell the
  // `gstack test-matrix record` CLI from a direct edit.
  if (role && !deviceScope && isQaExecutorRole(role) && /\/\.gstack\/qa-matrix\.json$/i.test(normFile)) {
    return {
      allowed: false,
      reason: `[gstack-swarm-lock] QA Matrix Tamper Guard: "@${role}" cannot directly edit ".gstack/qa-matrix.json" (prevents deleting or weakening test cases). Record outcomes via CLI: gstack test-matrix record --env <local|server> --id <TC-ID> --status PASS|FAIL --evidence "..."`,
    };
  }

  // 2b. Explicit role-keyed Swarm lock (`gstack swarm-lock set --role <role>`)
  if (role) {
    const roleLock = path.join(stateRoot(), 'swarm-locks', `${roleKey(role)}.json`);
    if (fs.existsSync(roleLock)) {
      let rule;
      try { rule = JSON.parse(fs.readFileSync(roleLock, 'utf8')); }
      catch { return { allowed: false, reason: `[gstack-swarm-lock] Corrupt lock file ${roleLock} (fail closed).` }; }
      return applyRule(rule, rule.worker || role, normFile, filePath, baseDir, shared);
    }
  }

  // 3. Swarm worker role (detected from transcriptPath, or given by the host) + project `.gstack/swarm-ownership.json`
  if (!role) return { allowed: true };

  const repoOwnershipFile = path.join(baseDir, '.gstack', 'swarm-ownership.json');
  if (fs.existsSync(repoOwnershipFile)) {
    try {
      const map = JSON.parse(fs.readFileSync(repoOwnershipFile, 'utf8'));
      const baseRole = baseShardRole(role);
      const roleRule = map[role] || map[`@${role}`] || map[baseRole] || map[`@${baseRole}`];
      if (roleRule) return applyRule(roleRule, role, normFile, filePath, baseDir, shared);
    } catch {
      return { allowed: false, reason: `[gstack-swarm-lock] Corrupt ${repoOwnershipFile} (fail closed).` };
    }
  }

  // 4. Built-in Zero-Trust Role Invariants
  if (shared) return { allowed: true };
  let probe = normFile;
  if (deviceScope?.root) {
    const rootNorm = normalizePosix(deviceScope.root).replace(/\/+$/, '');
    if (normFile.startsWith(rootNorm + '/')) probe = normFile.slice(rootNorm.length);
  }
  if (isPmRole(role)) {
    if (CODE_EXT_RE.test(normFile)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Zero-Trust Role Guard: "@${role}" is a Product/CEO role and cannot edit implementation code ("${filePath}"). Write PRD/Specs only and hand off to @architect / @dev.`,
      };
    }
  } else if (isTestDesignerRole(role)) {
    if (!TEST_DESIGNER_OK_RE.test(probe)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Zero-Trust Test Designer Guard: "@${role}" owns test design artifacts (.gstack/qa-matrix.json and docs/qa/**) only and cannot edit "${filePath}".`,
      };
    }
  } else if (isVerifierRole(role)) {
    if (VERIFIER_DIR_RE.test(probe) && !TEST_FILE_RE.test(probe)) {
      return {
        allowed: false,
        reason: `[gstack-swarm-lock] Zero-Trust Verifier Guard: "@${role}" is a Verifier and must not directly edit product source "${filePath}" (prevents two-worker file collision). Report the defect on the board and @mention the owning developer or @debugger!`,
      };
    }
  }

  return { allowed: true };
}

/* ------------------------------------------------------------------ */
/* Device sandbox (otto): team file, profile, run                      */
/* ------------------------------------------------------------------ */

export class SandboxRefusal extends Error {}

function realNative(p) {
  return (fs.realpathSync.native || fs.realpathSync)(p);
}

export function teamFile() {
  return path.join(stateRoot(), 'swarm-team.json');
}

export function readTeam() {
  try {
    const t = JSON.parse(fs.readFileSync(teamFile(), 'utf8'));
    return t && typeof t.root === 'string' ? t : null;
  } catch {
    return null;
  }
}

function readJsonOrRefuse(file, what) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new SandboxRefusal(`${what} ${file} is not valid JSON (fail closed).`); }
}

function isInside(child, parent) {
  return child === parent || child.startsWith(parent.replace(/\/+$/, '') + '/');
}

/* ------------------------------------------------------------------ */
/* Project-scoped cleanup (`clear --all`, `unfreeze-session --all`)    */
/* ------------------------------------------------------------------ */
// Locks and freezes of every swarm on a device share one state root, and an otto team, an Antigravity swarm and a
// local Claude Code swarm can run side by side. A cleanup therefore only touches the project it runs in; the team
// file is never part of it (`team-stop` alone forgets the team).

/** The project a cleanup belongs to: the nearest folder (from `dir` up) holding `.git` or a project `.gstack` (not the
 *  state root itself), stopping below the home folder; `dir` itself when there is none. */
export function projectRootFor(dir) {
  const start = path.resolve(dir);
  const state = normalizePosix(stateRoot());
  const home = normalizePosix(homeDir());
  for (let d = start; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const g = path.join(d, '.gstack');
    if (normalizePosix(g) !== state && fs.existsSync(g)) return d;
    if (normalizePosix(d) === home || path.dirname(d) === d) return start;
  }
}

/** Every spelling of `p` worth comparing: as written and, when it still exists, its real path. */
function pathForms(p) {
  const forms = new Set([normalizePosix(p)]);
  try { forms.add(normalizePosix(realNative(p))); } catch { /* gone: compare as written */ }
  return [...forms].map(f => f.replace(/\/+$/, '') || '/');
}

/** Whether `p` is `root` or inside it (either spelled as written or through its real path). */
export function pathUnder(p, root) {
  const roots = pathForms(root);
  return pathForms(p).some(a => roots.some(r => a === r || a.startsWith(r === '/' ? '/' : `${r}/`)));
}

/** Role-keyed locks and freezes rooted outside `root`: left by another project, they would refuse or confine that
 *  role here (fail closed), so team-start names them. */
export function foreignRoleRules(root) {
  const found = [];
  const locks = path.join(stateRoot(), 'swarm-locks');
  if (fs.existsSync(locks)) {
    for (const e of fs.readdirSync(locks)) {
      if (!e.startsWith('role-') || !e.endsWith('.json')) continue;
      const role = e.slice(5, -5);
      let cwd = null;
      try { cwd = JSON.parse(fs.readFileSync(path.join(locks, e), 'utf8'))?.cwd; } catch { /* corrupt: run refuses it anyway */ }
      if (typeof cwd === 'string' && !pathUnder(cwd, root)) {
        found.push(`role lock "${role}" is rooted at ${cwd} (another project): "${role}" commands here are refused until "gstack swarm-lock clear --role ${role}".`);
      }
    }
  }
  const freezes = path.join(stateRoot(), 'freeze-sessions');
  if (fs.existsSync(freezes)) {
    for (const e of fs.readdirSync(freezes)) {
      if (!e.startsWith('role-') || !e.endsWith('.txt')) continue;
      const role = e.slice(5, -4);
      let dir = '';
      try { dir = fs.readFileSync(path.join(freezes, e), 'utf8').trim(); } catch { /* unreadable */ }
      if (dir && path.isAbsolute(dir) && !pathUnder(dir, root)) {
        found.push(`role freeze "${role}" points at ${dir} (another project): "${role}" cannot write here until "gstack swarm-lock unfreeze-session --role ${role}".`);
      }
    }
  }
  return found;
}

/** Deletes the entries of `dir` that `ownedBy(file)` places in `root` (all of them with `everywhere`). */
function clearScoped(dir, { root, everywhere, pick, ownedBy }) {
  const removed = [];
  const kept = [];
  for (const e of fs.readdirSync(dir)) {
    if (!pick(e, everywhere)) continue;
    const f = path.join(dir, e);
    let owner = null;
    if (!everywhere) {
      try { owner = ownedBy(f); } catch { /* unreadable: not provably this project's */ }
      if (typeof owner !== 'string' || !owner || !pathUnder(owner, root)) { kept.push(e); continue; }
    }
    fs.unlinkSync(f);
    removed.push(e);
  }
  return { removed, kept };
}

function whichAll(names, searchPath) {
  const found = [];
  for (const dir of String(searchPath || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    for (const n of names) {
      const p = path.join(dir, n);
      try {
        if (fs.statSync(p).isFile()) { found.push(p); found.push(realNative(p)); }
      } catch { /* not there */ }
    }
  }
  return [...new Set(found)];
}

/**
 * Everything a role's sandbox depends on, read from disk. Throws SandboxRefusal when the rules cannot be
 * built safely (no team root, corrupt files, a lock rooted outside the team root, unsafe characters).
 */
export function resolveSandboxInputs(role, { root, env = process.env } = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(String(role || ''))) throw new SandboxRefusal(`Invalid role "${role}".`);
  if (!root) throw new SandboxRefusal('No project root.');
  let rootReal;
  try { rootReal = realNative(root); } catch { throw new SandboxRefusal(`Team root ${root} does not exist.`); }
  const home = realNative(homeDir());
  fs.mkdirSync(stateRoot(), { recursive: true });
  const state = realNative(stateRoot());

  // Freezes: role-keyed (`freeze-session --role`) and the global upstream `gstack freeze`.
  const freezes = [];
  for (const f of [path.join(state, 'freeze-sessions', `${roleKey(role)}.txt`), path.join(state, 'freeze-dir.txt')]) {
    if (!fs.existsSync(f)) continue;
    const raw = fs.readFileSync(f, 'utf8').trim();
    if (!raw) continue;
    const abs = path.resolve(rootReal, raw);
    let real;
    try { real = realNative(abs); } catch { throw new SandboxRefusal(`Frozen directory ${abs} (from ${f}) does not exist.`); }
    freezes.push(real.replace(/\/+$/, ''));
  }

  // Ownership file (also carries `_shared_writable` and `_allow_docker`).
  const ownershipFile = path.join(rootReal, '.gstack', 'swarm-ownership.json');
  const ownership = fs.existsSync(ownershipFile) ? readJsonOrRefuse(ownershipFile, 'Ownership file') : null;

  // Rule: role lock replaces the ownership entry, which replaces the built-in invariants (same as checkSwarmOwnership).
  let rule = null;
  let ruleSource = 'invariants';
  const roleLock = path.join(state, 'swarm-locks', `${roleKey(role)}.json`);
  if (fs.existsSync(roleLock)) {
    rule = readJsonOrRefuse(roleLock, 'Role lock');
    ruleSource = `lock ${roleLock}`;
  } else if (ownership && (ownership[role] || ownership[`@${role}`] || ownership[baseShardRole(role)] || ownership[`@${baseShardRole(role)}`])) {
    rule = ownership[role] || ownership[`@${role}`] || ownership[baseShardRole(role)] || ownership[`@${baseShardRole(role)}`];
    ruleSource = `ownership ${ownershipFile}`;
  }
  let ruleBase = rootReal;
  if (rule) {
    if (rule.cwd) {
      try { ruleBase = realNative(rule.cwd); } catch { throw new SandboxRefusal(`Rule cwd ${rule.cwd} (${ruleSource}) does not exist.`); }
      if (!isInside(ruleBase, rootReal)) {
        throw new SandboxRefusal(`Rule for "${role}" is rooted at ${ruleBase}, outside the team root ${rootReal} (${ruleSource}). Re-run "gstack swarm-lock set --role ${role} --cwd ${rootReal} ...".`);
      }
    }
  }

  let gitCommonDir = null;
  const g = spawnSync('git', ['-C', rootReal, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', timeout: 5000 });
  if (g.status === 0 && g.stdout.trim()) {
    try { gitCommonDir = realNative(g.stdout.trim()); } catch { gitCommonDir = null; }
    if (gitCommonDir === path.join(rootReal, '.git')) gitCommonDir = null;
  }

  const callerPath = env.GSTACK_CALLER_PATH || env.PATH || '';
  const pathDirs = [];
  for (const d of callerPath.split(path.delimiter)) {
    if (!d || !path.isAbsolute(d)) continue;
    let real;
    try { real = realNative(d); } catch { continue; }
    if (isInside(real, rootReal)) continue;
    if (/["\\\n\r\0]/.test(real)) continue; // cannot be written into a profile; skip rather than refuse every run
    pathDirs.push(real);
  }

  const execDeny = [
    '/usr/bin/osascript', '/bin/launchctl', '/usr/bin/open', '/usr/bin/sandbox-exec', '/usr/bin/screen', '/usr/bin/crontab', '/usr/bin/at',
    ...whichAll(['tmux', 'screen', 'claude', 'codex', 'ccdt'], callerPath),
  ];

  const dockerSockets = [];
  for (const s of [path.join(home, '.docker', 'run', 'docker.sock'), '/var/run/docker.sock']) {
    dockerSockets.push(s);
    try { dockerSockets.push(realNative(s)); } catch { /* absent */ }
  }
  const allowDocker = Array.isArray(ownership?._allow_docker) && ownership._allow_docker.map(String).includes(role);
  // Extra writable places outside the project (`_device_writable`: absolute or ~/ paths), still under the protected list.
  const deviceWritable = [];
  for (const raw of Array.isArray(ownership?._device_writable) ? ownership._device_writable : []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const abs = raw.startsWith('~/') ? path.join(home, raw.slice(2)) : raw;
    if (!path.isAbsolute(abs)) throw new SandboxRefusal(`_device_writable entry ${JSON.stringify(raw)} must be absolute or start with ~/.`);
    let real = abs;
    try { real = realNative(abs); } catch { /* not there yet */ }
    deviceWritable.push(real.replace(/\/+$/, ''));
  }

  return {
    role,
    root: rootReal,
    home,
    state,
    zdotdir: env.ZDOTDIR || null,
    freezes,
    rule,
    ruleSource,
    ruleBase,
    sharedExtra: Array.isArray(ownership?._shared_writable) ? ownership._shared_writable.map(String) : [],
    deviceWritable,
    allowDocker,
    gitCommonDir,
    pathDirs: [...new Set(pathDirs)],
    execDeny: [...new Set(execDeny)],
    dockerSockets: [...new Set(dockerSockets)],
  };
}

/** Case-insensitive spelling of a plain word for SBPL regexes (which have no /i flag). */
function ci(word) {
  return word.replace(/[a-zA-Z]/g, ch => `[${ch.toLowerCase()}${ch.toUpperCase()}]`);
}

function sbStr(s) {
  if (/["\\\n\r\0]/.test(s)) throw new SandboxRefusal(`Path ${JSON.stringify(s)} cannot go into a sandbox profile (quote, backslash or control character).`);
  return `"${s}"`;
}

function sbRe(src) {
  if (/["\n\r\0]/.test(src)) throw new SandboxRefusal(`Pattern ${JSON.stringify(src)} cannot go into a sandbox profile.`);
  return `(regex #"${src}")`;
}

/** Caches and tool stores under $HOME that builds and tests write to; the rest of $HOME is read-only for roles. */
export const HOME_WRITABLE = [
  'Library/Caches', 'Library/Logs', '.cache', '.npm', '.node-gyp', '.bun/install/cache', '.cargo/registry', '.cargo/git',
  'go/pkg/mod', '.gradle/caches', '.m2/repository', 'Library/Developer/Xcode/DerivedData', '.pnpm-store', 'Library/pnpm/store',
  '.yarn/berry/cache', '.yarn/cache',
];

/** The path itself and every parent folder up to `/`. */
function selfAndAncestors(p) {
  const out = [];
  let cur = p.replace(/\/+$/, '') || '/';
  for (;;) {
    out.push(cur);
    const parent = path.posix.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return out;
}

/** Renders the SBPL profile. Later rules win, so the order below is the precedence. */
export function renderSandboxProfile(i) {
  const R = i.root.replace(/\/+$/, '');
  const Rre = escapeRegex(R);
  const H = i.home.replace(/\/+$/, '');
  const S = i.state.replace(/\/+$/, '');
  const shared = sharedWritableSources(R, i.sharedExtra).map(sbRe);
  const out = [
    `;; gstack-swarm sandbox: role=${i.role} root=${R} rules=${i.ruleSource}`,
    '(version 1)',
    '(allow default)',
    // Outside the project a role writes only temp files, caches and gstack's own state: the home folder, Homebrew,
    // /usr/local and /Applications are read-only, so nothing that runs later outside the sandbox can be planted there.
    `(deny file-write* (subpath ${sbStr(H)}) (subpath "/opt/homebrew") (subpath "/usr/local") (subpath "/Applications"))`,
    `(allow file-write* (subpath ${sbStr(S)}) ${[...HOME_WRITABLE.map(c => `${H}/${c}`), ...(i.deviceWritable || [])].map(p => `(subpath ${sbStr(p)})`).join(' ')})`,
    `(allow file-write* (subpath ${sbStr(R)}))`,
  ];

  if (i.rule) {
    const allows = Array.isArray(i.rule.allow) ? i.rule.allow.filter(a => typeof a === 'string' && a.trim()) : [];
    const denies = Array.isArray(i.rule.deny) ? i.rule.deny.filter(d => typeof d === 'string' && d.trim()) : [];
    if (allows.length) out.push(`(deny file-write* (subpath ${sbStr(R)}))`);
    out.push(`(allow file-write* ${shared.join(' ')})`);
    if (allows.length) out.push(`(allow file-write* ${allows.map(a => sbRe(dirGlobSource(a, i.ruleBase))).join(' ')})`);
    if (denies.length) out.push(`(deny file-write* ${denies.map(d => sbRe(dirGlobSource(d, i.ruleBase))).join(' ')})`);
  } else if (isPmRole(i.role)) {
    out.push(`(deny file-write* (require-all (subpath ${sbStr(R)}) ${sbRe(`^${Rre}/.*\\.(${CODE_EXTS.map(ci).join('|')})$`)}))`);
    out.push(`(allow file-write* ${shared.join(' ')})`);
  } else if (isTestDesignerRole(i.role)) {
    out.push(`(deny file-write* (require-all (subpath ${sbStr(R)}) (require-not ${sbRe(`^${Rre}/(.*/)?\\.${ci('gstack')}/`)}) (require-not ${sbRe(`^${Rre}/(.*/)?${ci('docs')}/${ci('qa')}/`)}) (require-not ${sbRe(`^${Rre}/.*${ci('test-plan')}\\.${ci('md')}$`)})))`);
    out.push(`(allow file-write* ${shared.join(' ')})`);
  } else if (isVerifierRole(i.role)) {
    out.push(`(deny file-write* (require-all (subpath ${sbStr(R)}) ${sbRe(`^${Rre}/(.*/)?(${VERIFIER_DIRS.map(ci).join('|')})/`)} (require-not ${sbRe(`^${Rre}/.*\\.(${ci('test')}|${ci('spec')})\\.`)})))`);
    out.push(`(allow file-write* ${shared.join(' ')})`);
  }

  if (i.role !== 'architect') out.push(`(deny file-write* (literal ${sbStr(`${R}/.gstack/swarm-ownership.json`)}))`);

  for (const f of i.freezes) {
    out.push(`(deny file-write* (require-all (subpath ${sbStr(R)}) (require-not (subpath ${sbStr(f)})) ${shared.map(s => `(require-not ${s})`).join(' ')}))`);
  }

  // Always protected: gstack's rule files (a role cannot loosen its own rules), the repo's git hooks/config, places that
  // run code later outside the sandbox, and -- because renaming a folder is not a write to the paths inside it -- those
  // folders themselves and every parent folder.
  const protect = [
    `(subpath ${sbStr(`${S}/swarm-locks`)})`, `(subpath ${sbStr(`${S}/freeze-sessions`)})`, `(subpath ${sbStr(`${S}/sandbox`)})`,
    `(literal ${sbStr(`${S}/swarm-team.json`)})`, `(literal ${sbStr(`${S}/freeze-dir.txt`)})`, `(literal ${sbStr(`${S}/config.yaml`)})`,
    `(subpath ${sbStr(`${H}/.gemini`)})`, `(subpath ${sbStr(`${H}/.local`)})`, `(subpath ${sbStr(`${H}/.claude`)})`, `(subpath ${sbStr(`${H}/.ssh`)})`,
    `(subpath ${sbStr(`${H}/Library/LaunchAgents`)})`, `(subpath ${sbStr(`${H}/.config`)})`,
    ...['.zshenv', '.zprofile', '.zshrc', '.zlogin', '.zlogout', '.profile', '.gitconfig', '.npmrc', '.bunfig.toml', '.yarnrc', '.yarnrc.yml']
      .map(f => `(literal ${sbStr(`${H}/${f}`)})`),
    sbRe(`^${escapeRegex(H)}/\\.bash[^/]*$`),
    sbRe(`^${Rre}/\\.git/(modules/.*/)?(hooks(/.*)?|config(\\.lock)?)$`),
  ];
  if (i.zdotdir) {
    for (const f of ['.zshenv', '.zprofile', '.zshrc', '.zlogin']) protect.push(`(literal ${sbStr(path.posix.join(i.zdotdir, f))})`);
  }
  if (i.gitCommonDir) {
    protect.push(sbRe(`^${escapeRegex(i.gitCommonDir.replace(/\/+$/, ''))}/(modules/.*/)?(hooks(/.*)?|config(\\.lock)?)$`));
  }
  for (const d of i.pathDirs) {
    const D = d.replace(/\/+$/, '');
    if (D) protect.push(`(literal ${sbStr(D)})`, sbRe(`^${escapeRegex(D)}/[^/]+$`));
  }
  const anchors = [R, `${R}/.git`, `${R}/.gstack`, S, `${S}/swarm-locks`, `${S}/freeze-sessions`, `${S}/sandbox`, ...i.pathDirs];
  if (i.gitCommonDir) anchors.push(i.gitCommonDir);
  const lockedFolders = [...new Set(anchors.flatMap(selfAndAncestors))].sort();
  protect.push(...lockedFolders.map(p => `(literal ${sbStr(p)})`));
  out.push(`(deny file-write* ${protect.join(' ')})`);

  const execs = [...i.execDeny.map(p => `(literal ${sbStr(p)})`), `(subpath ${sbStr(`${H}/.local/share/ccdt`)})`];
  out.push(`(deny process-exec ${execs.join(' ')})`);

  if (!i.allowDocker && i.dockerSockets.length) {
    out.push(`(deny network-outbound ${i.dockerSockets.map(s => `(remote unix-socket (path-literal ${sbStr(s)}))`).join(' ')})`);
  }
  return out.join('\n') + '\n';
}

export function sandboxExitCode(r) {
  if (r.error) return 127;
  if (r.signal) return 128 + (os.constants.signals[r.signal] || 0);
  return typeof r.status === 'number' ? r.status : 1;
}

function refuse(msg) {
  console.error(`[gstack swarm-run] REFUSED: ${msg}`);
  process.exit(97);
}

function childEnv(role, root) {
  const env = { ...process.env };
  if (env.GSTACK_CALLER_PATH) {
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k];
    env[process.platform === 'win32' ? 'Path' : 'PATH'] = env.GSTACK_CALLER_PATH;
  }
  delete env.GSTACK_CALLER_PATH;
  env.GSTACK_SWARM_ROLE = role;
  env.GSTACK_SWARM_ROOT = root;
  env.GSTACK_CHROMIUM_NO_SANDBOX = '1';
  return env;
}

function pickShell(flags, audit) {
  if (typeof flags.shell === 'string') return flags.shell;
  if (audit && process.platform === 'win32') {
    if (process.env.CC_DESK_TUNNEL_BASH) return process.env.CC_DESK_TUNNEL_BASH;
    if (process.env.EXEPATH) {
      const b = path.join(process.env.EXEPATH, 'bash.exe');
      if (fs.existsSync(b)) return b;
    }
    return 'bash';
  }
  const s = process.env.CC_DESK_TUNNEL_SHELL || process.env.SHELL || '/bin/sh';
  return path.isAbsolute(s) ? s : '/bin/sh';
}

const BIG = 256 * 1024 * 1024;

/** Paths git reports as changed (tracked + untracked, not ignored), plus `alsoHash`, -> content hash. */
export function gitSnapshot(root, alsoHash = []) {
  const r = spawnSync('git', ['-C', root, 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { maxBuffer: BIG });
  if (r.status !== 0) throw new SandboxRefusal(`git status failed in ${root}: ${String(r.stderr || '').trim()}`);
  const parts = r.stdout.toString('utf8').split('\0');
  const rels = [...alsoHash];
  for (let k = 0; k < parts.length; k++) {
    const e = parts[k];
    if (e.length < 4) continue;
    const xy = e.slice(0, 2);
    rels.push(e.slice(3));
    if (xy.includes('R') || xy.includes('C')) { if (parts[k + 1]) rels.push(parts[k + 1]); k++; }
  }
  const snap = new Map();
  for (const rel of new Set(rels)) {
    const abs = path.join(root, rel);
    let h = 'missing';
    try {
      const st = fs.statSync(abs);
      if (st.isFile()) {
        h = st.size > 64 * 1024 * 1024
          ? `big:${st.size}:${st.mtimeMs}`
          : crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
      } else h = 'dir';
    } catch { /* deleted */ }
    snap.set(rel, h);
  }
  return snap;
}

export function gitHead(root) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', '-q', '--verify', 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Files git hides from `git status` on purpose (skip-worktree `S`, assume-unchanged = lowercase tag). */
export function gitHiddenFiles(root) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '-v', '-z'], { maxBuffer: BIG });
  if (r.status !== 0) return [];
  return r.stdout.toString('utf8').split('\0')
    .filter(e => e.length > 2 && (e[0] === 'S' || /[a-z]/.test(e[0])))
    .map(e => e.slice(2))
    .sort();
}

/** Files that differ between two commits (a commit, reset or checkout takes changes out of `git status`). */
export function committedChanges(root, fromHead, toHead) {
  if (!toHead || fromHead === toHead) return [];
  const args = fromHead ? ['diff', '--name-only', '-z', fromHead, toHead] : ['ls-tree', '-r', '--name-only', '-z', toHead];
  const r = spawnSync('git', ['-C', root, ...args], { maxBuffer: BIG });
  return r.status === 0 ? r.stdout.toString('utf8').split('\0').filter(Boolean) : [];
}

function readOrNull(f) {
  try { return fs.readFileSync(f, 'utf8'); } catch { return null; }
}

/** gstack's rule files that only the lead changes (the ownership file only architect). */
export function ruleFilesFor(role, root) {
  const s = stateRoot();
  return [
    path.join(s, 'swarm-locks', `${roleKey(role)}.json`),
    path.join(s, 'freeze-sessions', `${roleKey(role)}.txt`),
    path.join(s, 'freeze-dir.txt'),
    teamFile(),
    path.join(root, '.gstack', 'swarm-ownership.json'),
  ];
}

export function auditChanges(role, root, before, after, extra = [], alsoChanged = []) {
  const changed = [...new Set([
    ...[...new Set([...before.keys(), ...after.keys()])].filter(p => before.get(p) !== after.get(p)),
    ...alsoChanged,
  ])].sort();
  const scope = { root, extra };
  const gf = (readOrNull(path.join(stateRoot(), 'freeze-dir.txt')) || '').trim();
  const globalFreeze = gf ? normalizePosix(gf, root).replace(/\/+$/, '') : '';
  const violations = [];
  for (const rel of changed) {
    const abs = path.join(root, rel);
    const res = checkSwarmOwnership({ filePath: abs, cwd: root, role, deviceScope: scope });
    if (!res.allowed) { violations.push({ file: rel, reason: res.reason }); continue; }
    if (globalFreeze) {
      const n = normalizePosix(abs, root);
      if (n !== globalFreeze && !n.startsWith(`${globalFreeze}/`) && !isSharedWritable(n, scope)) {
        violations.push({ file: rel, reason: `[gstack freeze] outside the frozen directory ${globalFreeze}` });
      }
    }
  }
  return { changed, violations };
}

function runRole(role, flags) {
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(role)) {
    console.error('Usage: gstack swarm-run --role <role>   (script on stdin)');
    process.exit(2);
  }
  const team = readTeam();
  if (!team) refuse('No active gstack-swarm team on this device. The lead must first run: gstack swarm-lock team-start --cwd <project root>');
  if (!fs.existsSync(team.root)) refuse(`Team root ${team.root} no longer exists. The lead must run team-start again.`);
  const audit = process.platform !== 'darwin' || flags.audit === true;
  const shell = pickShell(flags, audit);
  const env = childEnv(role, team.root);

  if (!audit) {
    let profile;
    try { profile = renderSandboxProfile(resolveSandboxInputs(role, { root: team.root })); }
    catch (err) { refuse(err instanceof SandboxRefusal ? err.message : `Could not build the sandbox profile: ${err?.message || err}`); }
    const dir = path.join(stateRoot(), 'sandbox');
    fs.mkdirSync(dir, { recursive: true });
    const sb = path.join(dir, `${roleKey(role)}-${process.pid}.sb`);
    fs.writeFileSync(sb, profile);
    console.error(`SWARM_SANDBOX role=${role} root=${team.root} mode=enforce`);
    const r = spawnSync('/usr/bin/sandbox-exec', ['-f', sb, shell, '-s'], { stdio: 'inherit', env });
    try { fs.unlinkSync(sb); } catch { /* ignore */ }
    if (r.error) console.error(`[gstack swarm-run] sandbox-exec failed to start: ${r.error.message}`);
    process.exit(sandboxExitCode(r));
  }

  const inside = spawnSync('git', ['-C', team.root, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') refuse(`Audit mode needs the team root ${team.root} to be a git work tree.`);
  let extra = [];
  try {
    const own = JSON.parse(fs.readFileSync(path.join(team.root, '.gstack', 'swarm-ownership.json'), 'utf8'));
    if (Array.isArray(own?._shared_writable)) extra = own._shared_writable.map(String);
  } catch { /* none */ }
  const rules = ruleFilesFor(role, team.root);
  const rulesBefore = rules.map(readOrNull);
  const head0 = gitHead(team.root);
  const hidden0 = gitHiddenFiles(team.root);
  let before;
  try { before = gitSnapshot(team.root, hidden0); } catch (err) { refuse(err.message); }
  console.error(`SWARM_SANDBOX role=${role} root=${team.root} mode=audit (no kernel sandbox on ${process.platform}: out-of-bounds changes are reported after the command, not blocked)`);
  const r = spawnSync(shell, ['-s'], { stdio: 'inherit', env });
  if (r.error) console.error(`[gstack swarm-run] shell failed to start: ${r.error.message}`);

  const problems = [];
  rules.forEach((f, k) => {
    if (readOrNull(f) === rulesBefore[k]) return;
    if (f.endsWith('swarm-ownership.json') && role === 'architect') return;
    problems.push({ file: f, reason: 'gstack rule file changed by a role (locks, freezes and the team belong to the lead; the ownership file to architect)' });
  });
  const head1 = gitHead(team.root);
  const hidden1 = gitHiddenFiles(team.root);
  if (hidden0.join('\0') !== hidden1.join('\0')) {
    const flipped = [...hidden0.filter(f => !hidden1.includes(f)), ...hidden1.filter(f => !hidden0.includes(f))];
    problems.push({ file: flipped.join(', '), reason: 'skip-worktree / assume-unchanged flags changed (that hides files from git status)' });
  }
  let after;
  try { after = gitSnapshot(team.root, [...new Set([...hidden0, ...hidden1])]); }
  catch (err) { console.error(`[gstack swarm-run] AUDIT FAILED: ${err.message}`); process.exit(96); }
  const { violations } = auditChanges(role, team.root, before, after, extra, committedChanges(team.root, head0, head1));
  const all = [...problems, ...violations];
  if (all.length) {
    console.error(`[gstack swarm-run] AUDIT: role "${role}" made ${all.length} change(s) outside its boundary:`);
    for (const v of all) console.error(`  ${v.file} -- ${v.reason}`);
    console.error('Stop and tell the lead: undo these changes or hand them to their owner.');
    try {
      fs.appendFileSync(path.join(stateRoot(), 'swarm-violations.log'),
        JSON.stringify({ at: new Date().toISOString(), role, root: team.root, files: all.map(v => v.file) }) + '\n');
    } catch { /* ignore */ }
    process.exit(96);
  }
  process.exit(sandboxExitCode(r));
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[k] = true;
      else { out[k] = next; i++; }
    }
  }
  return out;
}

const USAGE = `Commands (each takes --id/--session <conversationId> or --role <role> where it applies):
  set | clear | list | check | freeze-session | unfreeze-session
  clear --all [--cwd <dir>] [--everywhere]     delete this project's locks (all projects' with --everywhere); never the team
  unfreeze-session --all [--cwd <dir>] [--everywhere]  same scope for session / role freezes
  team-start --cwd <project root> [--force]   record this device's active swarm team (one per device)
  team-stop                                    forget it (the only command that does)
  run --role <role> [--shell <path>]          run the shell script on stdin inside the role's sandbox (also: gstack swarm-run)
  profile --role <role> [--root <dir>]         print the macOS sandbox profile a role would get`;

const isMain = process.argv[1] && (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href || process.argv[1].endsWith('gstack-swarm-lock.mjs'));
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const roleFlag = typeof flags.role === 'string' ? flags.role.replace(/^@/, '').toLowerCase() : '';
  if (cmd === 'set') {
    const id = roleFlag ? roleKey(roleFlag) : String(flags.id || process.env.ANTIGRAVITY_CONVERSATION_ID || '');
    if (!id) { console.error('Usage: gstack swarm-lock set (--id <conversationId> | --role <role>) --allow "dir1/**,dir2/**" [--deny "dir3/**"] [--worker <name>] [--cwd <dir>]'); process.exit(2); }
    const allow = flags.allow ? String(flags.allow).split(',').map(s => s.trim()).filter(Boolean) : [];
    const deny = flags.deny ? String(flags.deny).split(',').map(s => s.trim()).filter(Boolean) : [];
    const record = {
      id,
      worker: flags.worker || roleFlag || id,
      cwd: path.resolve(String(flags.cwd || process.cwd())),
      allow,
      deny,
      updatedAt: new Date().toISOString(),
    };
    const f = path.join(locksDir(), `${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
    fs.writeFileSync(f, JSON.stringify(record, null, 2));
    console.log(`SWARM_LOCK_SET: ${f} (allow=${allow.join('|') || '*'} deny=${deny.join('|') || 'none'})`);
  } else if (cmd === 'freeze-session') {
    const id = roleFlag ? roleKey(roleFlag) : String(flags.session || flags.id || '');
    const targetDir = String(flags.dir || rest[0] || process.cwd());
    if (!id) { console.error('Usage: gstack swarm-lock freeze-session (--session <conversationId> | --role <role>) --dir <path>'); process.exit(2); }
    const f = path.join(freezeSessionsDir(), `${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.txt`);
    fs.writeFileSync(f, path.resolve(targetDir) + '\n');
    console.log(`SESSION_FREEZE_SET: ${roleFlag ? `role=${roleFlag}` : `session=${id}`} dir=${path.resolve(targetDir)}`);
  } else if (cmd === 'unfreeze-session') {
    const id = roleFlag ? roleKey(roleFlag) : String(flags.session || flags.id || '');
    if (flags.all) {
      const everywhere = flags.everywhere === true;
      const root = everywhere ? null : projectRootFor(typeof flags.cwd === 'string' ? flags.cwd : process.cwd());
      const { removed, kept } = clearScoped(freezeSessionsDir(), {
        root, everywhere,
        pick: (e, all) => all || e.endsWith('.txt'),
        ownedBy: f => fs.readFileSync(f, 'utf8').trim(),
      });
      console.log(`SESSION_FREEZE_CLEARED: ${removed.length} ${everywhere ? 'in every project' : `under ${root}`}`);
      if (kept.length) console.log(`SESSION_FREEZE_KEPT: ${kept.map(e => e.replace(/\.txt$/, '')).join(', ')} (other projects; one: --session/--role, all: --all --everywhere)`);
    } else if (id) {
      const f = path.join(freezeSessionsDir(), `${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.txt`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
      console.log(`SESSION_FREEZE_CLEARED: ${id}`);
    }
  } else if (cmd === 'clear') {
    const dir = locksDir();
    if (flags.all) {
      // Never the team file: another swarm on this device (an otto team) may be relying on it. team-stop forgets it.
      const everywhere = flags.everywhere === true;
      const root = everywhere ? null : projectRootFor(typeof flags.cwd === 'string' ? flags.cwd : process.cwd());
      const { removed, kept } = clearScoped(dir, {
        root, everywhere,
        // Dot files (the role cache) are not locks; only a device-wide clear drops them.
        pick: (e, all) => e.endsWith('.json') && (all || !e.startsWith('.')),
        ownedBy: f => JSON.parse(fs.readFileSync(f, 'utf8'))?.cwd,
      });
      console.log(`SWARM_LOCK_CLEARED: ${removed.length} lock(s) ${everywhere ? 'in every project' : `under ${root}`}; team file kept (gstack swarm-lock team-stop forgets the team)`);
      if (kept.length) console.log(`SWARM_LOCK_KEPT: ${kept.map(e => e.replace(/\.json$/, '')).join(', ')} (other projects; one: --id/--role, all: --all --everywhere)`);
    } else if (flags.id || roleFlag) {
      const key = roleFlag ? roleKey(roleFlag) : String(flags.id).replace(/[^a-zA-Z0-9._-]/g, '_');
      const f = path.join(dir, `${key}.json`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
      console.log(`SWARM_LOCK_CLEARED: ${roleFlag ? `role=${roleFlag}` : flags.id}`);
    } else {
      console.error('Usage: gstack swarm-lock clear --id <id> | --role <role> | --all [--cwd <dir>] [--everywhere]'); process.exit(2);
    }
  } else if (cmd === 'list') {
    const dir = locksDir();
    const files = fs.readdirSync(dir).filter(e => e.endsWith('.json') && !e.startsWith('.'));
    if (!files.length) console.log('SWARM_LOCKS: none');
    for (const f of files) {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      console.log(`${r.id}\tworker=${r.worker}\tallow=[${(r.allow || []).join(', ')}]\tdeny=[${(r.deny || []).join(', ')}]\tcwd=${r.cwd}`);
    }
    const team = readTeam();
    console.log(team ? `SWARM_TEAM: root=${team.root} since=${team.startedAt}` : 'SWARM_TEAM: none');
  } else if (cmd === 'check') {
    const agentRole = roleFlag || roleFromAgentType(typeof flags['agent-type'] === 'string' ? flags['agent-type'] : '');
    const res = checkSwarmOwnership({
      conversationId: String(flags.id || ''),
      transcriptPath: flags.transcript ? String(flags.transcript) : undefined,
      filePath: String(flags.file || ''),
      cwd: flags.cwd ? String(flags.cwd) : process.cwd(),
      ...(agentRole ? { role: agentRole } : {}),
    });
    console.log(JSON.stringify(res));
    process.exit(res.allowed ? 0 : 1);
  } else if (cmd === 'team-start') {
    const dir = typeof flags.cwd === 'string' ? flags.cwd : (rest[0] && !rest[0].startsWith('--') ? rest[0] : '');
    if (!dir) { console.error('Usage: gstack swarm-lock team-start --cwd <project root> [--force]'); process.exit(2); }
    let root;
    try { root = realNative(path.resolve(dir)); } catch { console.error(`team-start: ${dir} does not exist.`); process.exit(2); }
    if (!fs.statSync(root).isDirectory()) { console.error(`team-start: ${root} is not a directory.`); process.exit(2); }
    if (process.platform !== 'win32' && /["\\\n\r]/.test(root)) { console.error(`team-start: ${root} contains a quote or backslash; the sandbox cannot use it.`); process.exit(2); }
    const cur = readTeam();
    if (cur && cur.root !== root && flags.force !== true) {
      console.error(`team-start: another team is active on this device (root=${cur.root}). Run "gstack swarm-lock team-stop" first, or pass --force.`);
      process.exit(2);
    }
    fs.mkdirSync(stateRoot(), { recursive: true });
    // The sandbox locks the .gstack folder itself (renames), so it has to exist before roles start.
    fs.mkdirSync(path.join(root, '.gstack'), { recursive: true });
    if (cur && cur.root !== root) console.error(`team-start: took over from the team at ${cur.root}; its roles now run against ${root}.`);
    fs.writeFileSync(teamFile(), JSON.stringify({ root, startedAt: new Date().toISOString() }, null, 2) + '\n');
    const own = fs.existsSync(path.join(root, '.gstack', 'swarm-ownership.json')) ? 'present' : 'absent';
    console.log(`SWARM_TEAM_STARTED root=${root} ownership=${own} mode=${process.platform === 'darwin' ? 'enforce' : 'audit'}`);
    for (const w of foreignRoleRules(root)) console.error(`team-start: warning: ${w}`);
  } else if (cmd === 'team-stop') {
    if (fs.existsSync(teamFile())) fs.unlinkSync(teamFile());
    console.log('SWARM_TEAM_STOPPED');
  } else if (cmd === 'profile') {
    const root = typeof flags.root === 'string' ? flags.root : readTeam()?.root;
    if (!roleFlag || !root) { console.error('Usage: gstack swarm-lock profile --role <role> [--root <dir>]  (needs team-start or --root)'); process.exit(2); }
    try { process.stdout.write(renderSandboxProfile(resolveSandboxInputs(roleFlag, { root }))); }
    catch (err) { if (err instanceof SandboxRefusal) refuse(err.message); throw err; }
  } else if (cmd === 'run') {
    runRole(roleFlag, flags);
  } else if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(USAGE);
  } else {
    console.error(`gstack swarm-lock: unknown subcommand "${cmd}".\n${USAGE}`);
    process.exit(2);
  }
}
