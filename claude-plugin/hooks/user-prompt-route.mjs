#!/usr/bin/env node
/**
 * Claude Code UserPromptSubmit hook -> gstack deterministic skill router (`lib/skill-route.ts`).
 * Same routing rules as the Antigravity PreInvocation hook (gate-rules.mjs); the hint is added
 * as context next to the prompt instead of an injected system step.
 */
import * as path from 'node:path';
import { claudeSkillsRoot } from './lib-paths.mjs';
import { routeOnce, skipRoutingPrompt, switchEnabled } from './gate-rules.mjs';
import { readStdin } from './hook-io.mjs';

const raw = await readStdin();
try {
  if (switchEnabled('skill_routing', 'GSTACK_SKILL_ROUTING')) {
    const payload = JSON.parse(raw || '{}');
    const prompt = typeof payload?.prompt === 'string' ? payload.prompt.trim() : '';
    const convId = typeof payload?.session_id === 'string' && payload.session_id ? payload.session_id : 'default';
    if (!skipRoutingPrompt(prompt)) {
      const routed = routeOnce({
        host: 'claude',
        convId,
        prompt,
        skillMdFor: skill => path.join(claudeSkillsRoot(), skill, 'SKILL.md'),
      });
      if (routed) {
        process.stdout.write(JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'UserPromptSubmit',
            additionalContext: `gstack skill routing: this request matches the "${routed.skill}" skill (${routed.skillMdPath}). Loading it with the Skill tool before starting gives its full procedure. Turn this hint off with: gstack config set skill_routing off`,
          },
        }) + '\n');
      }
    }
  }
} catch { /* routing is advisory: never block a prompt */ }
