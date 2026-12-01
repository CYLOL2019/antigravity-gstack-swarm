#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook for `Bash` / `PowerShell` -> gstack `/careful` destructive command guard.
 * Same decisions as the Antigravity `run_command` hook (gate-rules.mjs + upstream check-careful.sh).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { gstackRoot, stateRoot } from './lib-paths.mjs';
import { WATCHED_RE, runUpstreamCheck, switchEnabled } from './gate-rules.mjs';
import { warmBrowseDaemonFor } from './win-browse-daemon.mjs';
import { errorText, preToolUse, readStdin } from './hook-io.mjs';

const raw = await readStdin();
let payload;
try {
  payload = JSON.parse(raw || '{}');
} catch (err) {
  preToolUse('ask', `[gstack careful] Could not parse command payload (${errorText(err)}). Approve only if safe.`);
  process.exit(0);
}

const cmd = payload?.tool_input?.command;
const cwd = payload?.cwd || process.cwd();
// Windows: start the browse daemon outside the command's process tree (no-op elsewhere).
await warmBrowseDaemonFor(cmd, cwd);

try {
  if (switchEnabled('destructive_guard', 'GSTACK_DESTRUCTIVE_GUARD') && typeof cmd === 'string' && cmd.trim()) {
    const customGlobal = path.join(stateRoot(), 'careful-patterns.txt');
    const checkScript = path.join(gstackRoot(), 'careful', 'bin', 'check-careful.sh');
    if ((WATCHED_RE.test(cmd) || fs.existsSync(customGlobal)) && fs.existsSync(checkScript)) {
      const res = runUpstreamCheck(checkScript, {
        tool_name: payload?.tool_name === 'PowerShell' ? 'PowerShell' : 'Bash',
        cwd,
        tool_input: { command: cmd },
      });
      const reason = res.reason || '[gstack careful] Destructive command detected.';
      if (res.decision === 'deny') preToolUse('deny', reason);
      else if (res.decision === 'ask') {
        preToolUse('ask', `${reason} (gstack /careful guard; disable via: gstack config set destructive_guard off)`);
      }
    }
  }
} catch (err) {
  preToolUse('ask', `[gstack careful] Could not check this command (${errorText(err)}). Approve only if safe.`);
}
