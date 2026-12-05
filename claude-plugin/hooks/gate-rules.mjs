/**
 * Host-neutral gate rules shared by the Antigravity plugin (plugin/hooks) and the
 * Claude Code plugin (claude-plugin/hooks). Each host hook only translates its own
 * payload in and its own answer out; every decision is made here (or by the shared
 * swarm lock engine / upstream gstack scripts), so both hosts behave the same.
 *
 * Canonical copy: shared/hooks/ -- edit there, then run `node scripts/sync-shared.mjs`.
 */
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IS_WIN, buildCleanEnv, gstackRoot, resolveBash, resolveBun, stateRoot, toMsysPath } from './lib-paths.mjs';

const OFF = ['off', 'no', 'false', '0'];
const ON = ['on', 'yes', 'true', '1'];

/**
 * One switch, same answer on every host: the env var wins, then `<configKey>: off` in
 * ~/.gstack/config.yaml (what `gstack config set <key> off` writes), default on.
 * Keys: destructive_guard / GSTACK_DESTRUCTIVE_GUARD, skill_routing / GSTACK_SKILL_ROUTING,
 * skill_contracts / GSTACK_SKILL_CONTRACTS.
 */
export function switchEnabled(configKey, envVar) {
  const envVal = (process.env[envVar] || '').trim().toLowerCase();
  if (OFF.includes(envVal)) return false;
  if (ON.includes(envVal)) return true;
  try {
    const cfg = fs.readFileSync(path.join(stateRoot(), 'config.yaml'), 'utf8');
    const m = new RegExp(`^${configKey}:\\s*(\\S+)`, 'm').exec(cfg);
    if (m && OFF.includes(m[1].toLowerCase())) return false;
  } catch { /* default is on */ }
  return true;
}

/** Cheap pre-filter: only commands mentioning one of these reach upstream check-careful.sh. */
export const WATCHED_RE = /\b(rm|del|erase|rd|rmdir|remove-item|ri|shred|unlink|rsync|find|drop|truncate|delete|flushall|prisma|dropdb|push|reset|checkout|restore|clean|stash|worktree|filter-branch|bfg|reflog|terraform|aws|gcloud|az|kubectl|docker|format-volume|clear-disk|clear-content|encodedcommand|enc|iex|invoke-expression|start-process|mkfs|dd|base64)\b|\[io\.(directory|file)\]|[$]\{?ifs\}?/i;

/**
 * Runs an upstream gstack check script (careful/freeze), which speaks the Claude Code hook
 * protocol, and normalises its answer to { decision: 'allow' | 'ask' | 'deny', reason }.
 * Throws when the script prints something that is not JSON (callers decide fail-open/closed).
 */
export function runUpstreamCheck(scriptPath, claudeShapedPayload) {
  const r = spawnSync(resolveBash(), [toMsysPath(scriptPath)], {
    input: JSON.stringify(claudeShapedPayload),
    encoding: 'utf8',
    timeout: 8000,
    env: buildCleanEnv(),
  });
  const out = (r.stdout || '').trim();
  if (!out || out === '{}') return { decision: 'allow' };
  const parsed = JSON.parse(out);
  const dec = parsed?.hookSpecificOutput?.permissionDecision;
  const reason = parsed?.hookSpecificOutput?.permissionDecisionReason;
  if (dec === 'deny') return { decision: 'deny', reason };
  if (dec === 'ask') return { decision: 'ask', reason };
  return { decision: 'allow' };
}

/**
 * Loads the shared swarm lock engine: the installed runtime copy first
 * (~/.gemini/gstack/bin), then the repo checkout (tests, Antigravity from a clone),
 * then a copy bundled next to the hook (Claude Code installs plugins into a cache dir).
 * A copy older than ENGINE_VERSION 2 (no role keys) is skipped in favour of the next one.
 */
export async function loadSwarmChecker(hooksDir) {
  const candidates = [
    path.join(gstackRoot(), 'bin', 'gstack-swarm-lock.mjs'),
    path.resolve(hooksDir, '..', '..', 'runtime', 'bin', 'gstack-swarm-lock.mjs'),
    path.join(hooksDir, 'gstack-swarm-lock.mjs'),
  ].filter(c => fs.existsSync(c));
  let fallback = null;
  for (const c of candidates) {
    const mod = await import(pathToFileURL(c).href);
    if ((mod.ENGINE_VERSION || 1) >= 2) return mod;
    fallback = fallback || mod;
  }
  if (fallback) return fallback;
  throw new Error('gstack-swarm-lock.mjs not found (installed runtime, repo checkout or bundled copy)');
}

/* ------------------------------------------------------------------ */
/* Skill contract gate (Stop)                                          */
/* ------------------------------------------------------------------ */

export const CONTRACT_SKILLS = new Set(['gstack-investigate', 'gstack-review', 'gstack-qa']);

/** Last answer is a question / explicit block -> the agent is waiting, do not gate. */
export function endsAsQuestionOrBlocked(lastText) {
  const t = (lastText || '').trim();
  return !t || t.endsWith('?') || t.endsWith('？') || /NEEDS_CONTEXT|STATUS:\s*BLOCKED/i.test(t);
}

/** Returns the SKILL_CONTRACT_UNMET reason for a finished turn, or '' when the contract is met. */
export function contractUnmet(loadedSkill, combinedText) {
  if (loadedSkill === 'gstack-investigate') {
    const ok = /(根因|Root\s*cause)/i.test(combinedText) && /(验证|Evidence|regression|回归测试)/i.test(combinedText);
    return ok ? '' : 'SKILL_CONTRACT_UNMET gstack-investigate: Before finishing, include explicit Root Cause (file:line), Hypothesis verification trail, and Regression Test execution evidence.';
  }
  if (loadedSkill === 'gstack-review') {
    const ok = /(Pre-Landing Review:|NO FINDINGS|Nothing to review|AUTO-FIXED|NEEDS INPUT)/i.test(combinedText);
    return ok ? '' : 'SKILL_CONTRACT_UNMET gstack-review: Missing structured Pre-Landing Review verdict (Pre-Landing Review: N issues / No issues found, plus Specialist Review summary when diff >= 50 lines).';
  }
  if (loadedSkill === 'gstack-qa') {
    const ok = /(Health Score|健康度|qa-report|Functional|Console)/i.test(combinedText);
    return ok ? '' : 'SKILL_CONTRACT_UNMET gstack-qa: Missing QA verification evidence and Health Score / contract test summary.';
  }
  return '';
}

/** Per-session record so the gate blocks at most once per turn. host: 'agy' | 'claude'. */
export function contractRecordFile(host, convId) {
  const dir = path.join(stateRoot(), 'skill-contracts');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${host}-${String(convId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
}

/** Skill names a transcript path points at: .../skills/gstack-<name>/SKILL.md */
export function skillFromSkillMdPath(p) {
  if (typeof p !== 'string') return null;
  const m = /[/\\]skills[/\\](gstack-[a-z0-9-]+)[/\\]SKILL\.md$/i.exec(p);
  return m ? m[1].toLowerCase() : null;
}

/* ------------------------------------------------------------------ */
/* Deterministic skill routing (Antigravity PreInvocation / Claude UserPromptSubmit) */
/* ------------------------------------------------------------------ */

/** Slash commands, system/hand-back messages from other agents are never routed. */
export function skipRoutingPrompt(prompt) {
  return !prompt
    || prompt.startsWith('/')
    || prompt.startsWith('<SYSTEM_MESSAGE>')
    || prompt.includes('<cross-session-message')
    || prompt.includes('<agent-message')
    || prompt.includes('<teammate-message');
}

/**
 * Asks upstream `gstack-skill-route` which gstack skill fits the prompt, at most once per
 * (session, prompt). `skillMdFor(name)` maps a `gstack-<name>` to this host's SKILL.md path.
 * Returns { skill, skillMdPath, trigger } or null. host: 'agy' | 'claude' (state file + log tag).
 */
export function routeOnce({ host, convId, prompt, skillMdFor }) {
  const root = gstackRoot();
  const routeBin = path.join(root, 'bin', 'gstack-skill-route');
  if (!fs.existsSync(routeBin)) return null;

  const hooksDir = path.join(stateRoot(), 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const seenFile = path.join(hooksDir, `${host}-routed-turns.json`);
  const hash = crypto.createHash('sha1').update(`${convId}:${prompt}`).digest('hex').slice(0, 16);
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')); } catch { seen = {}; }
  if (seen[convId] === hash) return null;

  const bunCfg = IS_WIN ? 'NUL' : '/dev/null';
  const r = spawnSync(resolveBun(), ['--no-env-file', `--config=${bunCfg}`, routeBin, '--explain', prompt, '--json'], {
    encoding: 'utf8',
    timeout: 3000,
    env: buildCleanEnv({ GSTACK_INSTALLED_SKILLS_DIR: root }),
  });
  if (r.status !== 0 || !r.stdout) return null;
  const res = JSON.parse(r.stdout);
  const routeName = res?.route?.skill || res?.route;
  if (!routeName || typeof routeName !== 'string') return null;

  const normalized = routeName.replace(/^\//, '');
  const skill = normalized.startsWith('gstack-') ? normalized : `gstack-${normalized}`;
  const skillMdPath = skillMdFor(skill);
  if (!skillMdPath || !fs.existsSync(skillMdPath)) return null;

  seen[convId] = hash;
  const keys = Object.keys(seen);
  if (keys.length > 100) delete seen[keys[0]];
  fs.writeFileSync(seenFile, JSON.stringify(seen));

  const trigger = typeof res?.route?.trigger === 'string' ? res.route.trigger : '-';
  const hostTag = host === 'agy' ? 'antigravity' : host;
  fs.appendFileSync(
    path.join(hooksDir, 'skill-route.log'),
    `${new Date().toISOString()} session=${convId} event=routed skill=${skill} trigger=${JSON.stringify(trigger)} chars=${prompt.length} host=${hostTag}\n`,
  );
  return { skill, skillMdPath, trigger };
}

/* ------------------------------------------------------------------ */
/* Exhaustive QA matrix contracts (Antigravity test-designer / qa-tester) */
/* ------------------------------------------------------------------ */

export const MATRIX_SKILLS = new Set(['gstack-test-designer', 'gstack-qa-tester']);

async function loadMatrixModule() {
  const installed = path.join(gstackRoot(), 'bin', 'gstack-test-matrix.mjs');
  const repoFallback = path.resolve(import.meta.dirname, '..', '..', 'runtime', 'bin', 'gstack-test-matrix.mjs');
  return import(pathToFileURL(fs.existsSync(installed) ? installed : repoFallback).href);
}

/**
 * SKILL_CONTRACT_UNMET reason for `gstack-test-designer` / `gstack-qa-tester`, or '' when met.
 * `cwd` = project root the host reported ('' when it did not: then only the reported text is checked);
 * `role` = the worker's role (`prod-tester*` tests the server environment).
 */
export async function matrixContractUnmet(loadedSkill, { cwd = '', combinedText = '', role = '' } = {}) {
  if (loadedSkill === 'gstack-test-designer') {
    if (!cwd) {
      return /QA_MATRIX_SEALED|qa-matrix\.json/i.test(combinedText) ? ''
        : 'SKILL_CONTRACT_UNMET gstack-test-designer: Confirm sealed .gstack/qa-matrix.json path and total test case count before finishing.';
    }
    const { defaultMatrixPath, verifySealedIntegrity } = await loadMatrixModule();
    const matrixFile = defaultMatrixPath(cwd);
    if (!fs.existsSync(matrixFile)) {
      return 'SKILL_CONTRACT_UNMET gstack-test-designer: ".gstack/qa-matrix.json" does not exist on disk. Enumerate all UI buttons, forms, states, and server parity checks, write .gstack/qa-matrix.json, and run "gstack test-matrix seal" before finishing.';
    }
    const integrity = verifySealedIntegrity(JSON.parse(fs.readFileSync(matrixFile, 'utf8')));
    return integrity.ok ? '' : `SKILL_CONTRACT_UNMET gstack-test-designer: ${integrity.reason}`;
  }
  if (loadedSkill === 'gstack-qa-tester') {
    const targetEnv = String(role).startsWith('prod-tester') || /QA_ENV:\s*(server|prod|staging)/i.test(combinedText) ? 'server' : 'local';
    if (!cwd) {
      return /QA_VERDICT:\s*(PASS|FAIL)/i.test(combinedText) ? ''
        : 'SKILL_CONTRACT_UNMET gstack-qa-tester: Include explicit "QA_VERDICT: PASS" (after 100% of TC-xxx pass) or "QA_VERDICT: FAIL" (with failing TC-xxx IDs).';
    }
    const { defaultMatrixPath, evaluateMatrixGate, summarizeEnv } = await loadMatrixModule();
    const matrixFile = defaultMatrixPath(cwd);
    if (!fs.existsSync(matrixFile)) {
      return 'SKILL_CONTRACT_UNMET gstack-qa-tester: Missing ".gstack/qa-matrix.json". Request @test-designer to generate and seal the test matrix first.';
    }
    if (/QA_VERDICT:\s*FAIL|VERDICT:\s*REVISE/i.test(combinedText)) {
      const sum = summarizeEnv(JSON.parse(fs.readFileSync(matrixFile, 'utf8')), targetEnv);
      return sum.counts.fail === 0 && sum.counts.blocked === 0
        ? `SKILL_CONTRACT_UNMET gstack-qa-tester (${targetEnv}): You reported QA_VERDICT: FAIL in text, but 0 failed cases are recorded in .gstack/qa-matrix.json. Record each failing TC-xxx via "gstack test-matrix record --env ${targetEnv} --id <TC-ID> --status FAIL --actual ..." first.`
        : '';
    }
    const gateRes = evaluateMatrixGate(cwd, targetEnv, matrixFile);
    return gateRes.ok ? '' : `SKILL_CONTRACT_UNMET gstack-qa-tester (${targetEnv} zero-skip gate): Cannot declare QA complete — ${gateRes.reason}`;
  }
  return '';
}
