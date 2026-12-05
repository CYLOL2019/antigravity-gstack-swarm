#!/usr/bin/env node
/**
 * Antigravity `Stop` hook -> GStack Skill & Exhaustive Dual-Environment QA Contract Gate.
 *
 * Enforces (contract rules live in gate-rules.mjs, shared with the Claude Code Stop hook):
 *   1. Multi-turn safe skill detection across `swarm_wait` wakeups + `post_message` board inspection.
 *   2. `gstack-test-designer`: `.gstack/qa-matrix.json` must physically exist on disk and pass `seal` integrity.
 *   3. `gstack-qa-tester`: on `QA_VERDICT: PASS` (or completion without FAIL/escalate) 0 UNTESTED and 0 FAILED cases for
 *      its environment (`--env local` / `--env server`); on `QA_VERDICT: FAIL` at least 1 recorded FAILED case.
 *   4. `gstack-investigate` / `gstack-review` / `gstack-qa`: root cause, review verdict and QA score contracts.
 *   5. Blocks AT MOST ONCE per turn (`continuationActive` + per-wakeup `turnKey`).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  MATRIX_SKILLS, contractRecordFile, contractUnmet, loadSwarmChecker, matrixContractUnmet, skillFromSkillMdPath, switchEnabled,
} from './gate-rules.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', async () => {
  try {
    if (!switchEnabled('skill_contracts', 'GSTACK_SKILL_CONTRACTS')) {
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

    const steps = [];
    for (const line of fs.readFileSync(transcriptPath, 'utf8').trim().split('\n').filter(Boolean)) {
      try { steps.push(JSON.parse(line)); } catch { /* ignore */ }
    }
    if (steps.length === 0) {
      process.stdout.write('{}\n');
      return;
    }

    let loadedSkill = null;
    let lastWakeIdx = -1;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (st.type === 'USER_INPUT' || st.type === 'SYSTEM_MESSAGE' || st.type === 'WAKEUP') lastWakeIdx = i;
      if (Array.isArray(st.tool_calls)) {
        for (const tc of st.tool_calls) {
          if ((tc?.name || '') === 'swarm_wait' && i < steps.length - 1) lastWakeIdx = Math.max(lastWakeIdx, i);
          const skill = skillFromSkillMdPath(tc?.args?.Path || tc?.arguments?.Path || '');
          if (skill) loadedSkill = skill;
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
      trimmedLast.endsWith('?') ||
      trimmedLast.endsWith('？') ||
      /NEEDS_CONTEXT|NEEDS_INPUT|STATUS:\s*BLOCKED|\[escalate\]/i.test(combined)
    ) {
      process.stdout.write('{}\n');
      return;
    }

    const recordFile = contractRecordFile('agy', convId);
    let rec = {};
    try { rec = JSON.parse(fs.readFileSync(recordFile, 'utf8')); } catch { rec = {}; }
    const turnKey = `${lastWakeIdx}:${loadedSkill}`;
    if (rec[turnKey]) {
      process.stdout.write('{}\n');
      return;
    }

    let missingReason;
    if (MATRIX_SKILLS.has(loadedSkill)) {
      let role = '';
      if (loadedSkill === 'gstack-qa-tester') {
        try { role = (await loadSwarmChecker(import.meta.dirname)).detectSwarmWorkerRole(convId, transcriptPath) || ''; } catch { role = ''; }
      }
      const cwd = typeof payload?.cwd === 'string' && payload.cwd.trim() ? path.resolve(payload.cwd) : '';
      missingReason = await matrixContractUnmet(loadedSkill, { cwd, combinedText: combined, role });
    } else {
      missingReason = contractUnmet(loadedSkill, combined);
    }

    if (!missingReason) {
      rec[turnKey] = 'met';
      fs.writeFileSync(recordFile, JSON.stringify(rec, null, 2));
      process.stdout.write('{}\n');
      return;
    }

    rec[turnKey] = 'blocked_once';
    fs.writeFileSync(recordFile, JSON.stringify(rec, null, 2));
    process.stdout.write(JSON.stringify({
      decision: 'continue',
      reason: `${missingReason} (This gate blocks at most once per turn.)`,
    }) + '\n');
  } catch {
    process.stdout.write('{}\n');
  }
});
