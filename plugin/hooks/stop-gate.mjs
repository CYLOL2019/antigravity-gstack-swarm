#!/usr/bin/env node
/**
 * Antigravity `Stop` hook -> GStack Skill & Exhaustive Dual-Environment QA Contract Gate (v1.1.0).
 *
 * Enforces:
 *   1. Multi-turn safe skill detection across `swarm_wait` wakeups + `post_message` board inspection.
 *   2. `gstack-test-designer`: `.gstack/qa-matrix.json` must physically exist on disk and pass `seal` integrity!
 *   3. `gstack-qa-tester`:
 *      - On `QA_VERDICT: PASS` (or completion without FAIL/escalate): runs `evaluateMatrixGate(cwd, env)` to ensure
 *        0 UNTESTED and 0 FAILED test cases in `.gstack/qa-matrix.json` (for `--env local` or `--env server`).
 *      - On `QA_VERDICT: FAIL`: verifies at least 1 FAILED case was recorded in `.gstack/qa-matrix.json`.
 *   4. `gstack-investigate` / `gstack-review` / `gstack-qa`: enforces root cause, review verdict, and QA score contracts.
 *   5. Blocks AT MOST ONCE per turn (`continuationActive` + per-wakeup `turnKey`).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gstackRoot, stateRoot } from './lib-paths.mjs';

async function loadMatrixModule() {
  const installed = path.join(gstackRoot(), 'bin', 'gstack-test-matrix.mjs');
  const repoFallback = path.resolve(import.meta.dirname, '..', '..', 'runtime', 'bin', 'gstack-test-matrix.mjs');
  const target = fs.existsSync(installed) ? installed : repoFallback;
  return import(pathToFileURL(target).href);
}

async function loadSwarmLockModule() {
  const installed = path.join(gstackRoot(), 'bin', 'gstack-swarm-lock.mjs');
  const repoFallback = path.resolve(import.meta.dirname, '..', '..', 'runtime', 'bin', 'gstack-swarm-lock.mjs');
  const target = fs.existsSync(installed) ? installed : repoFallback;
  return import(pathToFileURL(target).href);
}

function isContractsEnabled() {
  const envVal = (process.env.GSTACK_SKILL_CONTRACTS || '').trim().toLowerCase();
  if (['off', 'no', 'false', '0'].includes(envVal)) return false;
  if (['on', 'yes', 'true', '1'].includes(envVal)) return true;
  try {
    const cfg = fs.readFileSync(path.join(stateRoot(), 'config.yaml'), 'utf8');
    const m = /^skill_contracts:\s*(\S+)/m.exec(cfg);
    if (m && ['off', 'no', 'false', '0'].includes(m[1].toLowerCase())) return false;
  } catch {
    /* default is on */
  }
  return true;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});
process.stdin.on('end', async () => {
  try {
    if (!isContractsEnabled()) {
      process.stdout.write('{}\n');
      return;
    }
    const payload = JSON.parse(raw || '{}');

    if (
      payload?.continuationActive === true ||
      payload?.terminationReason !== 'NO_TOOL_CALL' ||
      payload?.fullyIdle === false
    ) {
      process.stdout.write('{}\n');
      return;
    }

    const transcriptPath = payload?.transcriptPath;
    const convId = payload?.conversationId || 'unknown';
    if (typeof transcriptPath !== 'string' || !fs.existsSync(transcriptPath)) {
      process.stdout.write('{}\n');
      return;
    }

    const lines = fs.readFileSync(transcriptPath, 'utf8').trim().split('\n').filter(Boolean);
    const steps = [];
    for (const line of lines) {
      try {
        steps.push(JSON.parse(line));
      } catch {
        /* ignore */
      }
    }
    if (steps.length === 0) {
      process.stdout.write('{}\n');
      return;
    }

    let loadedSkill = null;
    let lastWakeIdx = -1;

    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (st.type === 'USER_INPUT' || st.type === 'SYSTEM_MESSAGE' || st.type === 'WAKEUP') {
        lastWakeIdx = i;
      }
      if (Array.isArray(st.tool_calls)) {
        for (const tc of st.tool_calls) {
          const tName = tc?.name || '';
          if (tName === 'swarm_wait' && i < steps.length - 1) {
            lastWakeIdx = Math.max(lastWakeIdx, i);
          }
          const p = tc?.args?.Path || tc?.arguments?.Path || '';
          if (typeof p === 'string') {
            const m = /[/\\]skills[/\\](gstack-[a-z0-9-]+)[/\\]SKILL\.md$/i.exec(p);
            if (m) loadedSkill = m[1].toLowerCase();
          }
        }
      }
    }

    if (!loadedSkill) {
      process.stdout.write('{}\n');
      return;
    }

    const turnSteps = lastWakeIdx >= 0 ? steps.slice(lastWakeIdx + 1) : steps;
    let lastPlannerText = '';
    let lastBoardText = '';
    const allTexts = [];

    for (const st of turnSteps) {
      if (typeof st.content === 'string' && st.content) {
        allTexts.push(st.content);
        if (st.type === 'PLANNER_RESPONSE') lastPlannerText = st.content;
      }
      if (Array.isArray(st.tool_calls)) {
        for (const tc of st.tool_calls) {
          const tName = tc?.name || '';
          if (tName === 'ask_question' || tName === 'swarm_wait') {
            process.stdout.write('{}\n');
            return;
          }
          if (tName === 'post_message') {
            const boardMsg = tc?.args?.text || tc?.args?.message || tc?.arguments?.text || tc?.arguments?.message || '';
            if (typeof boardMsg === 'string' && boardMsg) {
              allTexts.push(boardMsg);
              lastBoardText = boardMsg;
            }
          }
        }
      }
    }

    const combined = allTexts.join('\n');
    const trimmedLast = (lastPlannerText || lastBoardText).trim();
    if (
      !trimmedLast ||
      lastPlannerText.trim().endsWith('?') ||
      lastPlannerText.trim().endsWith('？') ||
      /NEEDS_CONTEXT|NEEDS_INPUT|STATUS:\s*BLOCKED|\[escalate\]/i.test(combined)
    ) {
      process.stdout.write('{}\n');
      return;
    }

    const contractsDir = path.join(stateRoot(), 'skill-contracts');
    fs.mkdirSync(contractsDir, { recursive: true });
    const recordFile = path.join(contractsDir, `agy-${convId.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
    let rec = {};
    try {
      rec = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    } catch {
      rec = {};
    }
    const turnKey = `${lastWakeIdx}:${loadedSkill}`;
    if (rec[turnKey]) {
      process.stdout.write('{}\n');
      return;
    }

    const hasExplicitCwd = typeof payload?.cwd === 'string' && payload.cwd.trim().length > 0;
    const cwd = hasExplicitCwd ? path.resolve(payload.cwd) : process.cwd();
    let missingReason = '';

    if (loadedSkill === 'gstack-test-designer') {
      const { defaultMatrixPath, verifySealedIntegrity } = await loadMatrixModule();
      const matrixFile = defaultMatrixPath(cwd);
      if (hasExplicitCwd) {
        if (!fs.existsSync(matrixFile)) {
          missingReason =
            'SKILL_CONTRACT_UNMET gstack-test-designer: ".gstack/qa-matrix.json" does not exist on disk. Enumerate all UI buttons, forms, states, and server parity checks, write .gstack/qa-matrix.json, and run "gstack test-matrix seal" before finishing.';
        } else {
          const matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
          const integrity = verifySealedIntegrity(matrix);
          if (!integrity.ok) {
            missingReason = `SKILL_CONTRACT_UNMET gstack-test-designer: ${integrity.reason}`;
          }
        }
      } else if (!/QA_MATRIX_SEALED|qa-matrix\.json/i.test(combined)) {
        missingReason =
          'SKILL_CONTRACT_UNMET gstack-test-designer: Confirm sealed .gstack/qa-matrix.json path and total test case count before finishing.';
      }
    } else if (loadedSkill === 'gstack-qa-tester') {
      const { detectSwarmWorkerRole } = await loadSwarmLockModule();
      const { defaultMatrixPath, evaluateMatrixGate, summarizeEnv } = await loadMatrixModule();
      const role = detectSwarmWorkerRole(convId, transcriptPath) || '';
      const targetEnv =
        role.startsWith('prod-tester') || /QA_ENV:\s*(server|prod|staging)/i.test(combined) ? 'server' : 'local';

      const isReportingFailure = /QA_VERDICT:\s*FAIL|VERDICT:\s*REVISE/i.test(combined);
      if (hasExplicitCwd) {
        const matrixFile = defaultMatrixPath(cwd);
        if (!fs.existsSync(matrixFile)) {
          missingReason = `SKILL_CONTRACT_UNMET gstack-qa-tester: Missing ".gstack/qa-matrix.json". Request @test-designer to generate and seal the test matrix first.`;
        } else if (isReportingFailure) {
          const matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
          const sum = summarizeEnv(matrix, targetEnv);
          if (sum.counts.fail === 0 && sum.counts.blocked === 0) {
            missingReason = `SKILL_CONTRACT_UNMET gstack-qa-tester (${targetEnv}): You reported QA_VERDICT: FAIL in text, but 0 failed cases are recorded in .gstack/qa-matrix.json. Record each failing TC-xxx via "gstack test-matrix record --env ${targetEnv} --id <TC-ID> --status FAIL --actual ..." first.`;
          }
        } else {
          const gateRes = evaluateMatrixGate(cwd, targetEnv, matrixFile);
          if (!gateRes.ok) {
            missingReason = `SKILL_CONTRACT_UNMET gstack-qa-tester (${targetEnv} zero-skip gate): Cannot declare QA complete — ${gateRes.reason}`;
          }
        }
      } else if (!/QA_VERDICT:\s*(PASS|FAIL)/i.test(combined)) {
        missingReason =
          'SKILL_CONTRACT_UNMET gstack-qa-tester: Include explicit "QA_VERDICT: PASS" (after 100% of TC-xxx pass) or "QA_VERDICT: FAIL" (with failing TC-xxx IDs).';
      }
    } else if (loadedSkill === 'gstack-investigate') {
      const hasRootCause = /(根因|Root\s*cause)/i.test(combined) && /(验证|Evidence|regression|回归测试)/i.test(combined);
      if (!hasRootCause) {
        missingReason =
          'SKILL_CONTRACT_UNMET gstack-investigate: Before finishing, include explicit Root Cause (file:line), Hypothesis verification trail, and Regression Test execution evidence.';
      }
    } else if (loadedSkill === 'gstack-review') {
      const hasReviewVerdict = /(Pre-Landing Review:|NO FINDINGS|Nothing to review|AUTO-FIXED|NEEDS INPUT)/i.test(combined);
      if (!hasReviewVerdict) {
        missingReason =
          'SKILL_CONTRACT_UNMET gstack-review: Missing structured Pre-Landing Review verdict (Pre-Landing Review: N issues / No issues found, plus Specialist Review summary when diff >= 50 lines).';
      }
    } else if (loadedSkill === 'gstack-qa') {
      const hasQaScore = /(Health Score|健康度|qa-report|Functional|Console)/i.test(combined);
      if (!hasQaScore) {
        missingReason = 'SKILL_CONTRACT_UNMET gstack-qa: Missing QA verification evidence and Health Score / contract test summary.';
      }
    }

    if (!missingReason) {
      rec[turnKey] = 'met';
      fs.writeFileSync(recordFile, JSON.stringify(rec, null, 2));
      process.stdout.write('{}\n');
      return;
    }

    rec[turnKey] = 'blocked_once';
    fs.writeFileSync(recordFile, JSON.stringify(rec, null, 2));
    process.stdout.write(
      JSON.stringify({
        decision: 'continue',
        reason: `${missingReason} (This gate blocks at most once per turn.)`,
      }) + '\n'
    );
  } catch {
    process.stdout.write('{}\n');
  }
});
