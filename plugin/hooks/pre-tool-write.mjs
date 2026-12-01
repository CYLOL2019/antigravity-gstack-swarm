#!/usr/bin/env node
/**
 * Antigravity PreToolUse hook for `write_file` & `edit_file`:
 *   1. Enforces Zero-Trust Swarm Role Guards, `.gstack/swarm-ownership.json`, per-worker locks, and session-scoped freeze
 *      (shared lock engine gstack-swarm-lock.mjs; role auto-detected from the worker transcript).
 *   2. Enforces global `gstack freeze` boundary (`~/.gstack/freeze-dir.txt`) via `freeze/bin/check-freeze.sh` (fail-closed).
 * Same rules as the Claude Code plugin's Write/Edit hook; only payload and answer shapes differ.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { gstackRoot, homeDir, stateRoot } from './lib-paths.mjs';
import { loadSwarmChecker, runUpstreamCheck } from './gate-rules.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', async () => {
  try {
    const payload = JSON.parse(raw || '{}');
    const filePath = payload?.toolCall?.args?.Path;
    if (typeof filePath !== 'string' || !filePath) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }

    const cwd = payload?.cwd || process.cwd();
    const conversationId = payload?.conversationId || '';
    const transcriptPath = payload?.transcriptPath || '';

    // 1. Check Swarm role ownership & session-scoped freeze
    const { checkSwarmOwnership } = await loadSwarmChecker(import.meta.dirname);
    const swarmRes = checkSwarmOwnership({ conversationId, transcriptPath, filePath, cwd });
    if (!swarmRes.allowed) {
      process.stdout.write(JSON.stringify({ decision: 'deny', reason: swarmRes.reason }) + '\n');
      return;
    }

    // 2. Fast-path allow if no global /freeze boundary file is active
    const freezeFile = path.join(stateRoot(), 'freeze-dir.txt');
    if (!fs.existsSync(freezeFile)) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }

    // Always permit Antigravity brain/artifact writes
    const brainRoot = path.join(homeDir(), '.gemini', 'antigravity', 'brain').toLowerCase();
    const resolvedTarget = path.resolve(cwd, filePath).toLowerCase();
    if (resolvedTarget.startsWith(brainRoot + path.sep)) {
      process.stdout.write('{"decision":"allow"}\n');
      return;
    }

    const checkFreeze = path.join(gstackRoot(), 'freeze', 'bin', 'check-freeze.sh');
    if (!fs.existsSync(checkFreeze)) {
      process.stdout.write('{"decision":"deny","reason":"[gstack freeze] check-freeze.sh missing while freeze-dir.txt is active (fail closed)."}\n');
      return;
    }

    const res = runUpstreamCheck(checkFreeze, {
      tool_name: payload?.toolCall?.name === 'edit_file' ? 'Edit' : 'Write',
      cwd,
      tool_input: { file_path: filePath },
    });
    if (res.decision === 'deny') {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: res.reason || '[gstack freeze] File outside frozen directory.',
      }) + '\n');
      return;
    }
    process.stdout.write('{"decision":"allow"}\n');
  } catch (err) {
    const freezeActive = fs.existsSync(path.join(stateRoot(), 'freeze-dir.txt'));
    if (freezeActive) {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: `[gstack freeze] Hook error while freeze is active (fail closed): ${err instanceof Error ? err.message : String(err)}`,
      }) + '\n');
    } else {
      process.stdout.write('{"decision":"allow"}\n');
    }
  }
});
