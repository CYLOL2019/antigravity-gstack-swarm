#!/usr/bin/env node
/**
 * Antigravity PreInvocation hook -> gstack deterministic skill router (`lib/skill-route.ts`).
 * Routing rules live in gate-rules.mjs (shared with the Claude Code UserPromptSubmit hook).
 * Portable across Windows, macOS, and Linux (zero hardcoded user paths).
 */
import * as path from 'node:path';
import { pluginRoot } from './lib-paths.mjs';
import { routeOnce, skipRoutingPrompt, switchEnabled } from './gate-rules.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    if (!switchEnabled('skill_routing', 'GSTACK_SKILL_ROUTING')) {
      process.stdout.write('{}\n');
      return;
    }
    const payload = JSON.parse(raw || '{}');
    const prompt = typeof payload?.lastUserInput === 'string' ? payload.lastUserInput.trim() : '';
    const convId = typeof payload?.conversationId === 'string' ? payload.conversationId : 'default';
    if (skipRoutingPrompt(prompt)) {
      process.stdout.write('{}\n');
      return;
    }

    const routed = routeOnce({
      host: 'agy',
      convId,
      prompt,
      skillMdFor: skill => path.join(pluginRoot(), 'skills', skill, 'SKILL.md'),
    });
    if (!routed) {
      process.stdout.write('{}\n');
      return;
    }

    const msg = `[gstack skill routing] This request matches the "${routed.skill}" workflow. Read "${routed.skillMdPath}" with read_file and follow its procedure (disable via: gstack config set skill_routing off).`;
    process.stdout.write(JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: msg } }],
    }) + '\n');
  } catch {
    process.stdout.write('{}\n');
  }
});
