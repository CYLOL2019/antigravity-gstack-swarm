/**
 * Claude Code hook I/O helpers (stdin JSON in, hook-protocol JSON out).
 * "No opinion" is an empty stdout: unlike Antigravity's {"decision":"allow"}, an explicit
 * Claude Code `allow` would skip the user's normal permission prompt, so these hooks only
 * ever speak up to ask or deny.
 */
export function readStdin() {
  return new Promise(resolve => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { raw += chunk; });
    process.stdin.on('end', () => resolve(raw));
  });
}

export function preToolUse(decision, reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason },
  }) + '\n');
}

export function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}
