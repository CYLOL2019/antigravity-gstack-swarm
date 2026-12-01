#!/usr/bin/env node
/**
 * Claude Code Stop / SubagentStop hook -> gstack Skill Contract Gate.
 * Blocks at most ONCE per turn (stop_hook_active + per-turn record) when the turn loaded
 * `gstack-review`, `gstack-qa` or `gstack-investigate` and is finishing without the report /
 * evidence that skill promises. Contract rules are shared with the Antigravity Stop hook
 * (gate-rules.mjs); only the transcript format differs.
 */
import * as fs from 'node:fs';
import {
  CONTRACT_SKILLS, contractRecordFile, contractUnmet, endsAsQuestionOrBlocked, skillFromSkillMdPath, switchEnabled,
} from './gate-rules.mjs';
import { readStdin } from './hook-io.mjs';

const WAITING_TOOLS = new Set(['AskUserQuestion']);

function blocksOf(entry) {
  const c = entry?.message?.content;
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  return Array.isArray(c) ? c : [];
}

/** A prompt the user typed (or a slash command), not a tool result / meta / injected message. */
function isUserPrompt(entry) {
  if (entry?.type !== 'user' || entry?.isMeta || entry?.isSidechain) return false;
  if (entry?.message?.role && entry.message.role !== 'user') return false;
  const blocks = blocksOf(entry);
  if (!blocks.length || blocks.some(b => b?.type === 'tool_result')) return false;
  return blocks.some(b => b?.type === 'text' && typeof b.text === 'string' && b.text.trim());
}

function skillFromSlashCommand(text) {
  const m = /<command-name>\/?(gstack-[a-z0-9-]+)<\/command-name>/i.exec(text || '');
  return m ? m[1].toLowerCase() : null;
}

function skillFromToolUse(block) {
  if (block?.type !== 'tool_use') return null;
  if (block.name === 'Skill') {
    const s = String(block.input?.skill || block.input?.command || '').replace(/^\//, '').split(/\s/)[0].toLowerCase();
    const name = s.includes(':') ? s.split(':').pop() : s;
    return name.startsWith('gstack-') ? name : null;
  }
  if (block.name === 'Read') return skillFromSkillMdPath(block.input?.file_path);
  return null;
}

const raw = await readStdin();
try {
  if (switchEnabled('skill_contracts', 'GSTACK_SKILL_CONTRACTS')) {
    const payload = JSON.parse(raw || '{}');
    const isSubagent = payload?.hook_event_name === 'SubagentStop';
    const transcriptPath = isSubagent ? payload?.agent_transcript_path : payload?.transcript_path;
    if (payload?.stop_hook_active !== true && typeof transcriptPath === 'string' && fs.existsSync(transcriptPath)) {
      const entries = [];
      for (const line of fs.readFileSync(transcriptPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { entries.push(JSON.parse(line)); } catch { /* partial line */ }
      }
      let lastUserIdx = -1;
      entries.forEach((e, i) => { if (isUserPrompt(e)) lastUserIdx = i; });

      if (lastUserIdx >= 0) {
        const userEntry = entries[lastUserIdx];
        let loadedSkill = skillFromSlashCommand(blocksOf(userEntry).map(b => b.text || '').join('\n'));
        let waiting = false;
        const texts = [];
        let lastText = '';
        for (const e of entries.slice(lastUserIdx + 1)) {
          if (e?.type !== 'assistant' || e?.isSidechain) continue;
          for (const b of blocksOf(e)) {
            if (b?.type === 'text' && b.text) { texts.push(b.text); lastText = b.text; }
            const s = skillFromToolUse(b);
            if (s) loadedSkill = s;
            if (b?.type === 'tool_use' && WAITING_TOOLS.has(b.name)) waiting = true;
          }
        }
        if (typeof payload?.last_assistant_message === 'string' && payload.last_assistant_message.trim()) {
          lastText = payload.last_assistant_message;
          if (!texts.includes(lastText)) texts.push(lastText);
        }

        if (!waiting && loadedSkill && CONTRACT_SKILLS.has(loadedSkill) && !endsAsQuestionOrBlocked(lastText)) {
          const convId = (isSubagent ? payload?.agent_id : '') || payload?.session_id || 'unknown';
          const recordFile = contractRecordFile('claude', convId);
          let rec = {};
          try { rec = JSON.parse(fs.readFileSync(recordFile, 'utf8')); } catch { rec = {}; }
          const turnKey = `${userEntry?.uuid || lastUserIdx}:${loadedSkill}`;
          if (!rec[turnKey]) {
            const missingReason = contractUnmet(loadedSkill, texts.join('\n'));
            rec[turnKey] = missingReason ? 'blocked_once' : 'met';
            fs.writeFileSync(recordFile, JSON.stringify(rec, null, 2));
            if (missingReason) {
              process.stdout.write(JSON.stringify({
                decision: 'block',
                reason: `${missingReason} (This gate blocks at most once per turn.)`,
              }) + '\n');
            }
          }
        }
      }
    }
  }
} catch { /* the gate never traps a session on its own errors */ }
