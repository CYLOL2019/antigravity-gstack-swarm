#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook for `Write` / `Edit` / `NotebookEdit`:
 *   1. Swarm role locks: the shared engine (gstack-swarm-lock.mjs) with the role taken from the
 *      hook's `agent_type` (`gstack-<role>` role definitions) instead of Antigravity's transcript sniffing;
 *      `.gstack/swarm-ownership.json`, zero-trust role invariants, role-/agent-keyed locks and freezes.
 *   2. Global `gstack freeze` boundary (`~/.gstack/freeze-dir.txt`) via upstream check-freeze.sh (fail closed).
 * Same rules as the Antigravity write_file/edit_file hook.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { claudeHome, gstackRoot, stateRoot } from './lib-paths.mjs';
import { loadSwarmChecker, runUpstreamCheck } from './gate-rules.mjs';
import { errorText, preToolUse, readStdin } from './hook-io.mjs';

/** Claude Code's own scratch areas (plans, per-project memory) stay writable under any lock. */
function claudeAllowedRoots() {
  return [path.join(claudeHome(), 'plans'), path.join(claudeHome(), 'projects')];
}

const raw = await readStdin();
try {
  const payload = JSON.parse(raw || '{}');
  const filePath = payload?.tool_input?.file_path || payload?.tool_input?.notebook_path;
  if (typeof filePath === 'string' && filePath) {
    const cwd = payload?.cwd || process.cwd();
    const lock = await loadSwarmChecker(import.meta.dirname);
    const role = typeof lock.roleFromAgentType === 'function' ? lock.roleFromAgentType(payload?.agent_type) : null;
    const swarmRes = lock.checkSwarmOwnership({
      conversationId: payload?.agent_id || payload?.session_id || '',
      filePath,
      cwd,
      role,
      extraAllowedRoots: claudeAllowedRoots(),
    });
    if (!swarmRes.allowed) {
      preToolUse('deny', swarmRes.reason);
    } else if (fs.existsSync(path.join(stateRoot(), 'freeze-dir.txt'))) {
      const resolved = path.resolve(cwd, filePath).toLowerCase();
      const exempt = claudeAllowedRoots().some(r => resolved.startsWith(r.toLowerCase() + path.sep));
      if (!exempt) {
        const checkFreeze = path.join(gstackRoot(), 'freeze', 'bin', 'check-freeze.sh');
        if (!fs.existsSync(checkFreeze)) {
          preToolUse('deny', '[gstack freeze] check-freeze.sh missing while freeze-dir.txt is active (fail closed).');
        } else {
          const res = runUpstreamCheck(checkFreeze, {
            tool_name: payload?.tool_name || 'Write',
            cwd,
            tool_input: { file_path: filePath },
          });
          if (res.decision === 'deny') preToolUse('deny', res.reason || '[gstack freeze] File outside frozen directory.');
        }
      }
    }
  }
} catch (err) {
  if (fs.existsSync(path.join(stateRoot(), 'freeze-dir.txt'))) {
    preToolUse('deny', `[gstack freeze] Hook error while freeze is active (fail closed): ${errorText(err)}`);
  }
}
