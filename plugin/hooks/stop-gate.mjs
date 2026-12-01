#!/usr/bin/env node
/**
 * Antigravity Stop hook -> gstack Skill Contract Gate.
 * Blocks at most ONCE per turn (`continuationActive` check) when a session loaded
 * `gstack-review`, `gstack-qa`, or `gstack-investigate` and attempted to finish without its required report/evidence.
 * Contract rules live in gate-rules.mjs (shared with the Claude Code Stop hook).
 */
import * as fs from 'node:fs';
import { contractRecordFile, contractUnmet, endsAsQuestionOrBlocked, skillFromSkillMdPath, switchEnabled } from './gate-rules.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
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

    const lines = fs.readFileSync(transcriptPath, 'utf8').trim().split('\n');
    let lastUserIdx = -1;
    const steps = [];
    for (let i = 0; i < lines.length; i++) {
      try {
        const obj = JSON.parse(lines[i]);
        steps.push(obj);
        if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT') {
          lastUserIdx = steps.length - 1;
        }
      } catch { /* ignore */ }
    }
    if (lastUserIdx < 0) {
      process.stdout.write('{}\n');
      return;
    }

    const turnSteps = steps.slice(lastUserIdx + 1);
    let loadedSkill = null;
    let lastPlannerText = '';
    const allTexts = [];

    for (const st of turnSteps) {
      if (typeof st.content === 'string' && st.content) {
        allTexts.push(st.content);
        if (st.type === 'PLANNER_RESPONSE') lastPlannerText = st.content;
      }
      if (Array.isArray(st.tool_calls)) {
        for (const tc of st.tool_calls) {
          const skill = skillFromSkillMdPath(tc?.args?.Path || tc?.arguments?.Path || '');
          if (skill) loadedSkill = skill;
          const tName = tc?.name || '';
          if (tName === 'ask_question' || tName === 'swarm_wait') {
            process.stdout.write('{}\n');
            return;
          }
        }
      }
    }

    if (!loadedSkill) {
      process.stdout.write('{}\n');
      return;
    }

    if (endsAsQuestionOrBlocked(lastPlannerText)) {
      process.stdout.write('{}\n');
      return;
    }

    const recordFile = contractRecordFile('agy', convId);
    let rec = {};
    try { rec = JSON.parse(fs.readFileSync(recordFile, 'utf8')); } catch { rec = {}; }
    const turnKey = `${lastUserIdx}:${loadedSkill}`;
    if (rec[turnKey]) {
      process.stdout.write('{}\n');
      return;
    }

    const missingReason = contractUnmet(loadedSkill, allTexts.join('\n'));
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
