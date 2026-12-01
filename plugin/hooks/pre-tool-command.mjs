#!/usr/bin/env node
/**
 * Antigravity PreToolUse hook for `run_command` -> gstack `/careful` destructive command guard.
 * Decisions come from gate-rules.mjs (shared with the Claude Code plugin); this file only
 * translates Antigravity's payload and answer shapes.
 * Portable across Windows, macOS, and Linux (zero hardcoded user paths).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { IS_WIN, gstackRoot, stateRoot } from './lib-paths.mjs';
import { WATCHED_RE, runUpstreamCheck, switchEnabled } from './gate-rules.mjs';
import { warmBrowseDaemon } from './win-browse-daemon.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', async () => {
  // Windows: start the browse daemon outside Antigravity's per-command process tree (no-op elsewhere).
  await warmBrowseDaemon(raw);
  try {
    if (!switchEnabled('destructive_guard', 'GSTACK_DESTRUCTIVE_GUARD')) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }
    const payload = JSON.parse(raw || '{}');
    const cmd = payload?.toolCall?.args?.CommandLine;
    if (typeof cmd !== 'string' || !cmd.trim()) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }

    const customGlobal = path.join(stateRoot(), 'careful-patterns.txt');
    if (!WATCHED_RE.test(cmd) && !fs.existsSync(customGlobal)) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }

    const checkScript = path.join(gstackRoot(), 'careful', 'bin', 'check-careful.sh');
    if (!fs.existsSync(checkScript)) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }

    const res = runUpstreamCheck(checkScript, {
      tool_name: IS_WIN ? 'PowerShell' : 'Bash',
      cwd: payload?.cwd || process.cwd(),
      tool_input: { command: cmd },
    });
    const reason = res.reason || '[gstack careful] Destructive command detected.';
    if (res.decision === 'deny') {
      process.stdout.write(JSON.stringify({ decision: 'deny', reason }) + '\n');
      return;
    }
    if (res.decision === 'ask') {
      process.stdout.write(JSON.stringify({
        decision: 'ask',
        reason: `${reason} (gstack /careful guard; disable via: gstack config set destructive_guard off)`,
      }) + '\n');
      return;
    }
    process.stdout.write('{"decision":"allow"}\n');
  } catch (err) {
    process.stdout.write(JSON.stringify({
      decision: 'ask',
      reason: `[gstack careful] Could not parse command payload (${err instanceof Error ? err.message : String(err)}). Approve only if safe.`,
    }) + '\n');
  }
});
