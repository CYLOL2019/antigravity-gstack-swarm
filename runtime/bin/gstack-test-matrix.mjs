#!/usr/bin/env node
/**
 * gstack-test-matrix — Exhaustive Feature/Button Test Ledger & Dual-Environment (Local + Server) Gate.
 *
 * Enforces three structural guarantees:
 *   1. Separation of Design & Execution: `@test-designer` enumerates every UI button, form, state,
 *      workflow, and deployment parity check into `.gstack/qa-matrix.json` and seals it with a
 *      SHA-256 `designHash` (`gstack test-matrix seal`). Testers cannot delete or weaken cases.
 *   2. Zero-Skip Item-by-Item Execution: `@qa-tester` / `@prod-tester` must record PASS/FAIL with
 *      concrete evidence for EVERY `TC-xxx` (`UNTESTED === 0` required to pass `gate`).
 *   3. Server Zero-Base Re-Verification: `local` passes NEVER carry over to `server`. Every call to
 *      `start-env --env server --url <REMOTE_URL>` rejects `localhost`/`127.0.0.1` and resets 100%
 *      of `server` test cases back to `UNTESTED` so every deployment is tested from 0 on the server.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

export const VALID_CATEGORIES = new Set([
  'happy',
  'validation_empty_error',
  'ui_states',
  'auth_permission',
  'deploy_parity',
]);

export const REQUIRED_BASE_CATEGORIES = ['happy', 'validation_empty_error', 'ui_states', 'deploy_parity'];

const LOCALHOST_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\.local)$/i;

export function defaultMatrixPath(cwd = process.cwd()) {
  return path.join(path.resolve(cwd), '.gstack', 'qa-matrix.json');
}

export function normalizeEnvName(rawEnv) {
  const e = String(rawEnv || 'local').trim().toLowerCase();
  if (e === 'prod' || e === 'production' || e === 'staging' || e === 'remote' || e === 'server') {
    return 'server';
  }
  if (e === 'both' || e === 'all') return 'both';
  if (e === 'local' || e === 'dev') return 'local';
  throw new Error(`Invalid --env "${rawEnv}". Expected: local | server | both.`);
}

export function isLocalhostUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return true;
  const trimmed = rawUrl.trim();
  try {
    const u = new URL(trimmed);
    return LOCALHOST_HOST_RE.test(u.hostname);
  } catch {
    return /(?:^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|::1)(?::|\/|$)/i.test(trimmed);
  }
}

export function computeDesignHash(cases) {
  const canonical = (Array.isArray(cases) ? cases : []).map((c) => ({
    id: String(c.id || '').trim(),
    surface: String(c.surface || '').trim(),
    element: String(c.element || '').trim(),
    title: String(c.title || '').trim(),
    category: String(c.category || '').trim(),
    steps: Array.isArray(c.steps) ? c.steps.map((s) => String(s).trim()) : String(c.steps || '').trim(),
    expected: String(c.expected || '').trim(),
  }));
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function validateMatrixCases(cases, { allowPartialCategories = false } = {}) {
  const errors = [];
  if (!Array.isArray(cases) || cases.length === 0) {
    errors.push('Matrix "cases" must be a non-empty array of test cases.');
    return { ok: false, errors };
  }

  const seenIds = new Set();
  const seenCategories = new Set();

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const label = c?.id || `index[${i}]`;
    if (!c || typeof c !== 'object') {
      errors.push(`Case ${label} must be an object.`);
      continue;
    }
    const id = String(c.id || '').trim();
    if (!/^TC-\d{3,}$/i.test(id)) {
      errors.push(`Case "${label}" must have an ID matching TC-001, TC-002, ...`);
    } else if (seenIds.has(id.toUpperCase())) {
      errors.push(`Duplicate test case ID "${id}".`);
    } else {
      seenIds.add(id.toUpperCase());
    }

    for (const field of ['surface', 'element', 'title', 'expected']) {
      if (typeof c[field] !== 'string' || !c[field].trim()) {
        errors.push(`Case "${label}" is missing required non-empty string field "${field}".`);
      }
    }

    const hasSteps =
      (Array.isArray(c.steps) && c.steps.length > 0 && c.steps.every((s) => typeof s === 'string' && s.trim())) ||
      (typeof c.steps === 'string' && c.steps.trim().length > 0);
    if (!hasSteps) {
      errors.push(`Case "${label}" must define non-empty "steps" (array of strings or string).`);
    }

    const cat = String(c.category || '').trim();
    if (!VALID_CATEGORIES.has(cat)) {
      errors.push(
        `Case "${label}" has invalid category "${cat}". Allowed: ${Array.from(VALID_CATEGORIES).join(', ')}.`
      );
    } else {
      seenCategories.add(cat);
    }
  }

  if (!allowPartialCategories) {
    for (const reqCat of REQUIRED_BASE_CATEGORIES) {
      if (!seenCategories.has(reqCat)) {
        errors.push(
          `Exhaustive coverage incomplete: missing mandatory category "${reqCat}". Every matrix must cover happy, validation_empty_error, ui_states, and deploy_parity.`
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function renderMarkdownPlan(matrix) {
  const lines = [
    `# Exhaustive QA Test Plan — ${matrix.project || 'Project'}`,
    '',
    `- **Sealed At**: \`${matrix.sealedAt || 'UNSEALED'}\``,
    `- **Design Integrity Hash**: \`${matrix.designHash || 'NONE'}\``,
    `- **Total Test Cases**: **${(matrix.cases || []).length}**`,
    '',
    '| ID | Surface / Route | UI Button / Feature / Endpoint | Category | Expected Outcome | Local | Server |',
    '| :--- | :--- | :--- | :--- | :--- | :---: | :---: |',
  ];
  for (const c of matrix.cases || []) {
    const loc = matrix.results?.local?.[c.id]?.status || 'UNTESTED';
    const srv = matrix.results?.server?.[c.id]?.status || 'UNTESTED';
    const esc = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(
      `| \`${c.id}\` | ${esc(c.surface)} | ${esc(c.element)} — ${esc(c.title)} | \`${c.category}\` | ${esc(c.expected)} | **${loc}** | **${srv}** |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

export function loadMatrix(matrixFile) {
  if (!fs.existsSync(matrixFile)) {
    throw new Error(`QA matrix not found at ${matrixFile}. Run @test-designer to create and seal it first.`);
  }
  return JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
}

export function verifySealedIntegrity(matrix) {
  if (!matrix || typeof matrix !== 'object') {
    return { ok: false, reason: 'Matrix JSON is empty or invalid.' };
  }
  if (!matrix.sealed || !matrix.designHash) {
    return {
      ok: false,
      reason: 'Matrix is not sealed yet. Run "gstack test-matrix seal" after finalizing test cases.',
    };
  }
  const actualHash = computeDesignHash(matrix.cases);
  if (actualHash !== matrix.designHash) {
    return {
      ok: false,
      reason: `MATRIX_TAMPERED: Test case definitions do not match sealed designHash (expected ${matrix.designHash.slice(0, 12)}..., got ${actualHash.slice(0, 12)}...). Deleting or modifying test cases without @test-designer re-sealing is forbidden.`,
    };
  }
  const caseCheck = validateMatrixCases(matrix.cases, {
    allowPartialCategories: Boolean(matrix.allowPartialCategories),
  });
  if (!caseCheck.ok) {
    return { ok: false, reason: caseCheck.errors.join(' ') };
  }
  return { ok: true };
}

export function summarizeEnv(matrix, envName) {
  const cases = matrix.cases || [];
  const envMap = matrix.results?.[envName] || {};
  const counts = { total: cases.length, pass: 0, fail: 0, blocked: 0, untested: 0 };
  const untestedIds = [];
  const failedIds = [];
  const blockedIds = [];
  const missingEvidenceIds = [];

  for (const c of cases) {
    const entry = envMap[c.id];
    const st = entry?.status || 'UNTESTED';
    if (st === 'PASS') {
      counts.pass++;
      if (!entry?.evidence || !String(entry.evidence).trim()) {
        missingEvidenceIds.push(c.id);
      }
    } else if (st === 'FAIL') {
      counts.fail++;
      failedIds.push(c.id);
    } else if (st === 'BLOCKED') {
      counts.blocked++;
      blockedIds.push(c.id);
    } else {
      counts.untested++;
      untestedIds.push(c.id);
    }
  }
  return { env: envName, counts, untestedIds, failedIds, blockedIds, missingEvidenceIds };
}

export function evaluateMatrixGate(cwd, targetEnv = 'local', customMatrixPath = null) {
  const matrixFile = customMatrixPath ? path.resolve(customMatrixPath) : defaultMatrixPath(cwd);
  if (!fs.existsSync(matrixFile)) {
    return {
      ok: false,
      reason: `Missing QA matrix at "${matrixFile}". @test-designer must generate and seal .gstack/qa-matrix.json first.`,
    };
  }
  let matrix;
  try {
    matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
  } catch (err) {
    return { ok: false, reason: `Corrupt JSON in "${matrixFile}": ${err.message}` };
  }

  const integrity = verifySealedIntegrity(matrix);
  if (!integrity.ok) return integrity;

  const normEnv = normalizeEnvName(targetEnv);
  const envsToCheck = normEnv === 'both' ? ['local', 'server'] : [normEnv];
  const problems = [];

  for (const e of envsToCheck) {
    const envMeta = matrix.environments?.[e] || {};
    if (e === 'server') {
      if (!envMeta.targetUrl) {
        problems.push(
          '[server] Server environment has not been initialized with a live URL. Run: gstack test-matrix start-env --env server --url <HTTPS_SERVER_URL>'
        );
      } else if (!envMeta.allowLocalRehearsal && isLocalhostUrl(envMeta.targetUrl)) {
        problems.push(
          `[server] Invalid server URL "${envMeta.targetUrl}": server verification MUST run against the deployed remote host, never localhost/127.0.0.1!`
        );
      }
    }

    const sum = summarizeEnv(matrix, e);
    if (sum.failedIds.length > 0) {
      problems.push(`[${e}] ${sum.failedIds.length} FAILED case(s): ${sum.failedIds.join(', ')}`);
    }
    if (sum.blockedIds.length > 0) {
      problems.push(`[${e}] ${sum.blockedIds.length} BLOCKED case(s): ${sum.blockedIds.join(', ')}`);
    }
    if (sum.untestedIds.length > 0) {
      const preview = sum.untestedIds.slice(0, 12).join(', ') + (sum.untestedIds.length > 12 ? ', ...' : '');
      problems.push(
        `[${e}] ${sum.untestedIds.length}/${sum.counts.total} UNTESTED case(s) remaining (${preview}) — zero skipping allowed!`
      );
    }
    if (sum.missingEvidenceIds.length > 0) {
      problems.push(`[${e}] Missing evidence on PASS case(s): ${sum.missingEvidenceIds.join(', ')}`);
    }
  }

  if (problems.length > 0) {
    return { ok: false, reason: problems.join(' | '), matrix };
  }
  return { ok: true, matrix };
}

function parseFlags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function saveMatrix(matrixFile, matrix) {
  fs.mkdirSync(path.dirname(matrixFile), { recursive: true });
  fs.writeFileSync(matrixFile, JSON.stringify(matrix, null, 2) + '\n', 'utf8');
}

const isMain =
  process.argv[1] &&
  (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href ||
    process.argv[1].endsWith('gstack-test-matrix.mjs'));

if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const cwd = flags.cwd ? path.resolve(String(flags.cwd)) : process.cwd();
  const matrixFile = flags.matrix ? path.resolve(cwd, String(flags.matrix)) : defaultMatrixPath(cwd);

  try {
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      console.log(`gstack test-matrix — Exhaustive Feature/Button Test Ledger & Dual-Env Gate

Designer commands (@test-designer):
  gstack test-matrix init --project <slug> [--force]
  gstack test-matrix seal [--markdown docs/qa/test-plan.md] [--allow-partial-categories]
  gstack test-matrix validate

Executor commands (@qa-tester on local | @prod-tester on server):
  gstack test-matrix start-env --env <local|server> --url <targetUrl> [--deploy-id <sha>]
  gstack test-matrix next --env <local|server> [--limit 10]
  gstack test-matrix list [--env <local|server>] [--status <UNTESTED|FAIL|PASS>]
  gstack test-matrix record --env <local|server> --id <TC-001> --status <PASS|FAIL|BLOCKED> --evidence "<proof>" [--actual "<bug>"]
  gstack test-matrix batch-record --env <local|server> (--json '<array>' | --file <path>)
  gstack test-matrix invalidate --env <local|server> (--ids TC-001,TC-002 | --failed-only | --all)
  gstack test-matrix status [--env <local|server|both>]
  gstack test-matrix gate --env <local|server|both>`);
      process.exit(0);
    }

    if (cmd === 'init') {
      if (fs.existsSync(matrixFile) && !flags.force) {
        console.error(`Matrix already exists at ${matrixFile} (pass --force to overwrite).`);
        process.exit(2);
      }
      const starter = {
        version: '1.1.0',
        project: String(flags.project || path.basename(cwd)),
        sealed: false,
        sealedAt: null,
        designHash: null,
        environments: {
          local: { targetUrl: flags['local-url'] ? String(flags['local-url']) : 'http://localhost:3000', startedAt: null },
          server: { targetUrl: flags['server-url'] ? String(flags['server-url']) : null, deployId: null, startedAt: null },
        },
        cases: [
          {
            id: 'TC-001',
            surface: '/ (Home Page)',
            element: 'Primary CTA Button',
            title: 'Click primary button, verify response & survive F5 hard refresh',
            category: 'happy',
            steps: ['Open page', 'Click primary CTA button', 'Press F5 reload and verify state persists'],
            expected: 'Action succeeds, UI updates with 0 console errors, state persists after reload',
          },
          {
            id: 'TC-002',
            surface: '/ (Form Validation)',
            element: 'Submit Button with Empty/Invalid Inputs',
            title: 'Reject empty and malformed input + double-click debounce',
            category: 'validation_empty_error',
            steps: ['Leave required fields empty and click Submit', 'Enter invalid/oversized payload and double-click Submit'],
            expected: 'Clear validation message shown, no duplicate requests or unhandled exceptions',
          },
          {
            id: 'TC-003',
            surface: 'Global UI States & Mobile Viewport',
            element: 'Loading / Empty / Error States + 375x812 Layout',
            title: 'Verify Loading, Empty, Error states and 375px mobile responsiveness',
            category: 'ui_states',
            steps: ['Inspect loading skeleton, empty list state, and simulated API error state', 'Resize viewport to 375x812'],
            expected: 'All states render cleanly; no clipped or unreachable buttons on mobile',
          },
          {
            id: 'TC-004',
            surface: 'Remote Server Deployment Parity',
            element: 'HTTPS / CORS / Zero-Localhost Leak / Deep-Link F5 Refresh',
            title: 'Verify zero localhost leaks, zero asset 404s, CORS/HTTPS clean, and sub-route F5 reload on server',
            category: 'deploy_parity',
            steps: [
              'Open deployed server URL and inspect Network tab for any localhost/127.0.0.1 requests or 404 assets',
              'Navigate to a sub-route and trigger hard browser reload (F5)',
              'Verify real server database write & read round-trip',
            ],
            expected: 'Zero localhost references, zero 404/CORS/Mixed-Content errors, sub-route F5 returns 200, DB persists',
          },
        ],
        results: { local: {}, server: {} },
        history: [],
      };
      saveMatrix(matrixFile, starter);
      console.log(`QA_MATRIX_INITIALIZED: ${matrixFile}`);
      process.exit(0);
    }

    if (cmd === 'seal') {
      const matrix = loadMatrix(matrixFile);
      if (flags['allow-partial-categories']) matrix.allowPartialCategories = true;
      const check = validateMatrixCases(matrix.cases, {
        allowPartialCategories: Boolean(matrix.allowPartialCategories),
      });
      if (!check.ok) {
        console.error(`QA_MATRIX_INVALID:\n  - ${check.errors.join('\n  - ')}`);
        process.exit(1);
      }

      const prevCaseHashes = matrix._caseHashes || {};
      const nextCaseHashes = {};
      matrix.results = matrix.results || { local: {}, server: {} };
      matrix.results.local = matrix.results.local || {};
      matrix.results.server = matrix.results.server || {};

      const validIds = new Set();
      for (const c of matrix.cases) {
        c.id = c.id.trim().toUpperCase();
        validIds.add(c.id);
        const h = computeDesignHash([c]);
        nextCaseHashes[c.id] = h;
        const changed = prevCaseHashes[c.id] && prevCaseHashes[c.id] !== h;
        if (!matrix.results.local[c.id] || changed) {
          matrix.results.local[c.id] = { status: 'UNTESTED' };
        }
        if (!matrix.results.server[c.id] || changed) {
          matrix.results.server[c.id] = { status: 'UNTESTED' };
        }
      }

      // Prune orphan result keys if designer removed obsolete draft cases before sealing
      for (const envKey of ['local', 'server']) {
        for (const k of Object.keys(matrix.results[envKey])) {
          if (!validIds.has(k)) delete matrix.results[envKey][k];
        }
      }

      matrix._caseHashes = nextCaseHashes;
      matrix.designHash = computeDesignHash(matrix.cases);
      matrix.sealed = true;
      matrix.sealedAt = new Date().toISOString();
      matrix.environments = matrix.environments || { local: {}, server: {} };
      saveMatrix(matrixFile, matrix);

      if (flags.markdown) {
        const mdPath = path.resolve(cwd, flags.markdown === true ? 'docs/qa/test-plan.md' : String(flags.markdown));
        fs.mkdirSync(path.dirname(mdPath), { recursive: true });
        fs.writeFileSync(mdPath, renderMarkdownPlan(matrix), 'utf8');
        console.log(`QA_PLAN_MARKDOWN_WRITTEN: ${mdPath}`);
      }
      console.log(`QA_MATRIX_SEALED: ${matrix.cases.length} cases | designHash=${matrix.designHash}`);
      process.exit(0);
    }

    if (cmd === 'validate') {
      const matrix = loadMatrix(matrixFile);
      const res = verifySealedIntegrity(matrix);
      if (!res.ok) {
        console.error(`QA_MATRIX_VALIDATION_FAILED: ${res.reason}`);
        process.exit(1);
      }
      console.log(`QA_MATRIX_VALID: ${matrix.cases.length} cases | designHash=${matrix.designHash}`);
      process.exit(0);
    }

    if (cmd === 'start-env') {
      const matrix = loadMatrix(matrixFile);
      const integrity = verifySealedIntegrity(matrix);
      if (!integrity.ok) {
        console.error(integrity.reason);
        process.exit(1);
      }
      const envName = normalizeEnvName(flags.env);
      if (envName === 'both') {
        console.error('start-env requires a single --env (local or server).');
        process.exit(2);
      }
      const url = String(flags.url || '').trim();
      if (!url) {
        console.error(`Usage: gstack test-matrix start-env --env ${envName} --url <targetUrl> [--deploy-id <id>]`);
        process.exit(2);
      }
      const allowLocalRehearsal = Boolean(flags['allow-local-rehearsal']);
      if (envName === 'server' && !allowLocalRehearsal && isLocalhostUrl(url)) {
        console.error(
          `SERVER_URL_REJECTED: "${url}" points to localhost/127.0.0.1. "--env server" MUST test the real deployed server URL from 0!`
        );
        process.exit(1);
      }

      // Archive previous run snapshot if any case was executed
      matrix.history = Array.isArray(matrix.history) ? matrix.history : [];
      const prevSum = summarizeEnv(matrix, envName);
      if (prevSum.counts.untested < prevSum.counts.total) {
        matrix.history.push({
          env: envName,
          archivedAt: new Date().toISOString(),
          targetUrl: matrix.environments?.[envName]?.targetUrl || null,
          deployId: matrix.environments?.[envName]?.deployId || null,
          counts: prevSum.counts,
        });
        if (matrix.history.length > 20) matrix.history = matrix.history.slice(-20);
      }

      // Reset 100% of cases in this environment to UNTESTED (enforces zero-base full test!)
      matrix.results[envName] = {};
      for (const c of matrix.cases) {
        matrix.results[envName][c.id] = { status: 'UNTESTED' };
      }
      matrix.environments = matrix.environments || {};
      matrix.environments[envName] = {
        targetUrl: url,
        deployId: flags['deploy-id'] ? String(flags['deploy-id']) : null,
        allowLocalRehearsal,
        startedAt: new Date().toISOString(),
      };
      saveMatrix(matrixFile, matrix);
      console.log(
        `ENV_RESET_FROM_ZERO [${envName}]: url=${url} | ${matrix.cases.length} cases set to UNTESTED (0/${matrix.cases.length} executed)`
      );
      process.exit(0);
    }

    if (cmd === 'record' || cmd === 'batch-record') {
      const matrix = loadMatrix(matrixFile);
      const integrity = verifySealedIntegrity(matrix);
      if (!integrity.ok) {
        console.error(integrity.reason);
        process.exit(1);
      }
      const envName = normalizeEnvName(flags.env);
      if (envName === 'both') {
        console.error('record requires a specific --env (local or server).');
        process.exit(2);
      }
      const envMeta = matrix.environments?.[envName] || {};
      if (envName === 'server' && (!envMeta.targetUrl || (!envMeta.allowLocalRehearsal && isLocalhostUrl(envMeta.targetUrl)))) {
        console.error(
          'SERVER_ENV_NOT_STARTED: Run "gstack test-matrix start-env --env server --url <REMOTE_SERVER_URL>" before recording server results.'
        );
        process.exit(1);
      }

      let entries = [];
      if (cmd === 'record') {
        entries = [
          {
            id: flags.id,
            status: flags.status,
            evidence: flags.evidence,
            actual: flags.actual,
          },
        ];
      } else {
        const rawJson = flags.file
          ? fs.readFileSync(path.resolve(cwd, String(flags.file)), 'utf8')
          : String(flags.json || '');
        entries = JSON.parse(rawJson);
        if (!Array.isArray(entries) || entries.length === 0) {
          throw new Error('batch-record expects a non-empty JSON array of { id, status, evidence, actual }.');
        }
      }

      const validIds = new Set(matrix.cases.map((c) => c.id));
      matrix.results[envName] = matrix.results[envName] || {};

      for (const item of entries) {
        const id = String(item.id || '').trim().toUpperCase();
        const status = String(item.status || '').trim().toUpperCase();
        if (!validIds.has(id)) {
          throw new Error(`Unknown test case ID "${id}". Check "gstack test-matrix list".`);
        }
        if (!['PASS', 'FAIL', 'BLOCKED'].includes(status)) {
          throw new Error(`Invalid status "${status}" for ${id}. Expected PASS | FAIL | BLOCKED.`);
        }
        const evidence = String(item.evidence || '').trim();
        const actual = String(item.actual || '').trim();
        if (status === 'PASS' && !evidence) {
          throw new Error(`Case ${id} marked PASS requires non-empty --evidence (screenshot path, response, or DOM proof).`);
        }
        if ((status === 'FAIL' || status === 'BLOCKED') && !evidence && !actual) {
          throw new Error(`Case ${id} marked ${status} requires --actual or --evidence describing the failure.`);
        }
        matrix.results[envName][id] = {
          status,
          evidence: evidence || null,
          actual: actual || null,
          targetUrl: envMeta.targetUrl || null,
          testedAt: new Date().toISOString(),
        };
      }

      saveMatrix(matrixFile, matrix);
      const sum = summarizeEnv(matrix, envName);
      console.log(
        `RECORDED [${envName}]: updated ${entries.length} case(s) -> PASS=${sum.counts.pass}/${sum.counts.total}, FAIL=${sum.counts.fail}, UNTESTED=${sum.counts.untested}`
      );
      process.exit(0);
    }

    if (cmd === 'invalidate') {
      const matrix = loadMatrix(matrixFile);
      const envName = normalizeEnvName(flags.env);
      if (envName === 'both') throw new Error('Specify --env local or --env server.');
      matrix.results[envName] = matrix.results[envName] || {};
      let count = 0;
      if (flags.all) {
        for (const c of matrix.cases) {
          matrix.results[envName][c.id] = { status: 'UNTESTED' };
          count++;
        }
      } else if (flags['failed-only']) {
        for (const c of matrix.cases) {
          const st = matrix.results[envName][c.id]?.status;
          if (st === 'FAIL' || st === 'BLOCKED') {
            matrix.results[envName][c.id] = { status: 'UNTESTED' };
            count++;
          }
        }
      } else if (flags.ids) {
        const ids = String(flags.ids)
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        for (const id of ids) {
          if (matrix.results[envName][id]) {
            matrix.results[envName][id] = { status: 'UNTESTED' };
            count++;
          }
        }
      } else {
        throw new Error('Pass --failed-only, --ids TC-001,TC-002, or --all.');
      }
      saveMatrix(matrixFile, matrix);
      console.log(`INVALIDATED [${envName}]: ${count} case(s) reset to UNTESTED.`);
      process.exit(0);
    }

    if (cmd === 'next') {
      const matrix = loadMatrix(matrixFile);
      const envName = normalizeEnvName(flags.env || 'local');
      if (envName === 'both') throw new Error('Specify --env local or --env server.');
      const limit = Number(flags.limit || 10);
      const pending = matrix.cases.filter((c) => {
        const st = matrix.results?.[envName]?.[c.id]?.status || 'UNTESTED';
        return st === 'UNTESTED' || st === 'FAIL';
      });
      if (pending.length === 0) {
        console.log(`ALL_CLEAR [${envName}]: 0 untested or failed cases remaining.`);
        process.exit(0);
      }
      console.log(`NEXT_CASES [${envName}] (showing ${Math.min(limit, pending.length)} of ${pending.length} remaining):`);
      for (const c of pending.slice(0, limit)) {
        const st = matrix.results?.[envName]?.[c.id]?.status || 'UNTESTED';
        const stepsStr = Array.isArray(c.steps) ? c.steps.join(' -> ') : c.steps;
        console.log(`- [${st}] ${c.id} (${c.category}) | ${c.surface} :: ${c.element}\n    Title: ${c.title}\n    Steps: ${stepsStr}\n    Expected: ${c.expected}`);
      }
      process.exit(0);
    }

    if (cmd === 'list') {
      const matrix = loadMatrix(matrixFile);
      const filterStatus = flags.status ? String(flags.status).trim().toUpperCase() : null;
      const filterEnv = flags.env ? normalizeEnvName(flags.env) : 'both';
      for (const c of matrix.cases) {
        const loc = matrix.results?.local?.[c.id]?.status || 'UNTESTED';
        const srv = matrix.results?.server?.[c.id]?.status || 'UNTESTED';
        if (filterStatus) {
          const targetSt = filterEnv === 'server' ? srv : loc;
          if (targetSt !== filterStatus) continue;
        }
        console.log(`${c.id}\tlocal=${loc}\tserver=${srv}\t[${c.category}]\t${c.surface} :: ${c.element} — ${c.title}`);
      }
      process.exit(0);
    }

    if (cmd === 'status') {
      const matrix = loadMatrix(matrixFile);
      const normEnv = normalizeEnvName(flags.env || 'both');
      const envs = normEnv === 'both' ? ['local', 'server'] : [normEnv];
      for (const e of envs) {
        const sum = summarizeEnv(matrix, e);
        const url = matrix.environments?.[e]?.targetUrl || '(not set)';
        console.log(
          `STATUS [${e}] url=${url} | total=${sum.counts.total} pass=${sum.counts.pass} fail=${sum.counts.fail} blocked=${sum.counts.blocked} untested=${sum.counts.untested}`
        );
      }
      process.exit(0);
    }

    if (cmd === 'gate') {
      const normEnv = normalizeEnvName(flags.env || 'local');
      const res = evaluateMatrixGate(cwd, normEnv, matrixFile);
      if (!res.ok) {
        console.error(`GATE_STATUS: FAIL (${normEnv}) — ${res.reason}`);
        process.exit(1);
      }
      const envs = normEnv === 'both' ? ['local', 'server'] : [normEnv];
      const summaryParts = envs.map((e) => {
        const s = summarizeEnv(res.matrix, e);
        return `${e}=${s.counts.pass}/${s.counts.total} PASS (${res.matrix.environments?.[e]?.targetUrl || 'verified'})`;
      });
      console.log(`GATE_STATUS: PASS (${normEnv}) — ${summaryParts.join(' | ')}`);
      process.exit(0);
    }

    console.error(`Unknown test-matrix command "${cmd}". Run "gstack test-matrix --help".`);
    process.exit(2);
  } catch (err) {
    console.error(`test-matrix error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
