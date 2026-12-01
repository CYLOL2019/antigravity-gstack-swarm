// Claude Code side: same rules as the Antigravity hooks, fed with Claude Code hook payloads.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HOOKS = path.join(REPO_ROOT, 'claude-plugin', 'hooks');
const WRITE_HOOK = path.join(HOOKS, 'pre-tool-write.mjs');
const COMMAND_HOOK = path.join(HOOKS, 'pre-tool-command.mjs');
const ROUTE_HOOK = path.join(HOOKS, 'user-prompt-route.mjs');
const STOP_HOOK = path.join(HOOKS, 'stop-gate.mjs');
const SWARM_LOCK = path.join(REPO_ROOT, 'runtime', 'bin', 'gstack-swarm-lock.mjs');

function sandbox() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-claude-test-'));
  const dirs = {
    base,
    state: path.join(base, 'state'),
    root: path.join(base, 'gstack-root'),
    claude: path.join(base, 'claude-home'),
    proj: path.join(base, 'proj'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  dirs.env = { GSTACK_STATE_ROOT: dirs.state, GSTACK_ROOT: dirs.root, CLAUDE_CONFIG_DIR: dirs.claude };
  dirs.cleanup = () => fs.rmSync(base, { recursive: true, force: true });
  return dirs;
}

/** Claude Code hooks answer with JSON or stay silent (= no opinion). */
function runHook(hookPath, payload, env) {
  const r = spawnSync(process.execPath, [hookPath], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  assert.equal(r.status, 0, `Hook exited with ${r.status}: ${r.stderr}`);
  const out = r.stdout.trim();
  return out ? JSON.parse(out) : {};
}

const decision = res => res?.hookSpecificOutput?.permissionDecision;

function writePayload(sb, agentType, rel, extra = {}) {
  return {
    hook_event_name: 'PreToolUse',
    session_id: 'sess-1',
    cwd: sb.proj,
    tool_name: 'Write',
    tool_input: { file_path: path.join(sb.proj, rel), content: 'x' },
    ...(agentType ? { agent_id: `agent-${agentType}`, agent_type: agentType } : {}),
    ...extra,
  };
}

test('Claude: gstack-pm-ceo (from agent_type) cannot write code but can write the spec', () => {
  const sb = sandbox();
  try {
    const code = runHook(WRITE_HOOK, writePayload(sb, 'gstack-pm-ceo', 'src/index.ts'), sb.env);
    assert.equal(decision(code), 'deny');
    assert.match(code.hookSpecificOutput.permissionDecisionReason, /Zero-Trust Role Guard/);
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-pm-ceo', 'docs/specs/app-spec.md'), sb.env), {});
  } finally { sb.cleanup(); }
});

test('Claude: gstack-qa-lead is a verifier: tests/ yes, src/ no; NotebookEdit is covered too', () => {
  const sb = sandbox();
  try {
    assert.equal(decision(runHook(WRITE_HOOK, writePayload(sb, 'gstack-qa-lead', 'src/app/main.py'), sb.env)), 'deny');
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-qa-lead', 'tests/test_main.py'), sb.env), {});
    const nb = {
      ...writePayload(sb, 'gstack-qa-lead', 'x'),
      tool_name: 'NotebookEdit',
      tool_input: { notebook_path: path.join(sb.proj, 'src', 'app', 'analysis.ipynb') },
    };
    assert.equal(decision(runHook(WRITE_HOOK, nb, sb.env)), 'deny');
  } finally { sb.cleanup(); }
});

test('Claude: .gstack/swarm-ownership.json keeps gstack-fe-dev and gstack-be-dev apart', () => {
  const sb = sandbox();
  try {
    fs.mkdirSync(path.join(sb.proj, '.gstack'), { recursive: true });
    fs.writeFileSync(path.join(sb.proj, '.gstack', 'swarm-ownership.json'), JSON.stringify({
      'be-dev': { allow: ['src/server/**', 'tests/api/**'], deny: ['src/client/**'] },
      'fe-dev': { allow: ['src/client/**', 'tests/ui/**'], deny: ['src/server/**'] },
    }));
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-fe-dev', 'src/client/App.tsx'), sb.env), {});
    assert.equal(decision(runHook(WRITE_HOOK, writePayload(sb, 'gstack-fe-dev', 'src/server/api.ts'), sb.env)), 'deny');
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-be-dev', 'src/server/api.ts'), sb.env), {});
    assert.equal(decision(runHook(WRITE_HOOK, writePayload(sb, 'gstack-be-dev', 'README.md'), sb.env)), 'deny');
  } finally { sb.cleanup(); }
});

test('Claude: role-keyed freeze locks only the debugger; Claude plans/memory stay writable', () => {
  const sb = sandbox();
  try {
    const cli = args => spawnSync(process.execPath, [SWARM_LOCK, ...args], { encoding: 'utf8', env: { ...process.env, ...sb.env } });
    const set = cli(['freeze-session', '--role', 'debugger', '--dir', path.join(sb.proj, 'src', 'auth')]);
    assert.equal(set.status, 0, set.stderr);
    assert.match(set.stdout, /SESSION_FREEZE_SET: role=debugger/);

    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-debugger', 'src/auth/token.ts'), sb.env), {});
    const out = runHook(WRITE_HOOK, writePayload(sb, 'gstack-debugger', 'src/ui/page.tsx'), sb.env);
    assert.equal(decision(out), 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /unfreeze-session --role debugger/);
    // A teammate in another role is not frozen.
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-fe-dev', 'src/ui/page.tsx'), sb.env), {});
    // Claude Code's own plan / memory files are never blocked.
    const plan = { ...writePayload(sb, 'gstack-debugger', 'x'), tool_input: { file_path: path.join(sb.claude, 'plans', 'p.md') } };
    assert.deepEqual(runHook(WRITE_HOOK, plan, sb.env), {});

    assert.equal(cli(['unfreeze-session', '--role', 'debugger']).status, 0);
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-debugger', 'src/ui/page.tsx'), sb.env), {});
  } finally { sb.cleanup(); }
});

test('Claude: agents that are not gstack-swarm roles get no role locks', () => {
  const sb = sandbox();
  try {
    for (const t of [undefined, 'Explore', 'general-purpose', 'qa-helper', 'pm-ceo']) {
      assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, t, 'src/index.ts'), sb.env), {}, String(t));
    }
  } finally { sb.cleanup(); }
});

test('Claude: explicit role lock set from the CLI is enforced; check --role mirrors the hook', () => {
  const sb = sandbox();
  try {
    const cli = args => spawnSync(process.execPath, [SWARM_LOCK, ...args], { encoding: 'utf8', env: { ...process.env, ...sb.env }, cwd: sb.proj });
    assert.equal(cli(['set', '--role', 'fe-dev', '--allow', 'web/**', '--cwd', sb.proj]).status, 0);
    assert.equal(decision(runHook(WRITE_HOOK, writePayload(sb, 'gstack-fe-dev', 'api/x.ts'), sb.env)), 'deny');
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-fe-dev', 'web/x.ts'), sb.env), {});
    assert.equal(cli(['check', '--role', 'fe-dev', '--file', path.join(sb.proj, 'api', 'x.ts'), '--cwd', sb.proj]).status, 1);
    assert.equal(cli(['check', '--agent-type', 'gstack-fe-dev', '--file', path.join(sb.proj, 'web', 'x.ts'), '--cwd', sb.proj]).status, 0);
    assert.equal(cli(['clear', '--role', 'fe-dev']).status, 0);
    assert.deepEqual(runHook(WRITE_HOOK, writePayload(sb, 'gstack-fe-dev', 'api/x.ts'), sb.env), {});
  } finally { sb.cleanup(); }
});

test('Claude: global freeze fails closed when check-freeze.sh is missing', () => {
  const sb = sandbox();
  try {
    fs.writeFileSync(path.join(sb.state, 'freeze-dir.txt'), path.join(sb.proj, 'src') + '\n');
    const out = runHook(WRITE_HOOK, writePayload(sb, undefined, 'src/a.ts'), sb.env);
    assert.equal(decision(out), 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /fail closed/);
  } finally { sb.cleanup(); }
});

test('Claude: command guard stays silent when it has nothing to say, asks on unreadable input', () => {
  const sb = sandbox();
  try {
    const run = cmd => runHook(COMMAND_HOOK, { hook_event_name: 'PreToolUse', cwd: sb.proj, tool_name: 'Bash', tool_input: { command: cmd } }, sb.env);
    assert.deepEqual(run('ls -la'), {});
    assert.deepEqual(run('gstack browse goto https://example.com'), {});
    // No upstream check-careful.sh under GSTACK_ROOT -> nothing to check against.
    assert.deepEqual(run('git push --force'), {});
    assert.equal(decision(runHook(COMMAND_HOOK, 'not json', sb.env)), 'ask');
    assert.deepEqual(runHook(COMMAND_HOOK, { tool_name: 'Bash', tool_input: { command: 'git push --force' } },
      { ...sb.env, GSTACK_DESTRUCTIVE_GUARD: 'off' }), {});
  } finally { sb.cleanup(); }
});

test('Claude: skill router skips slash commands and messages from other agents', () => {
  const sb = sandbox();
  try {
    for (const prompt of [
      '/gstack-review',
      '<teammate-message teammate_id="qa-lead">please review</teammate-message>',
      'Another session sent a message:\n<agent-message from="reviewer">Please run code review</agent-message>',
      '<cross-session-message from="worker">review this PR</cross-session-message>',
    ]) {
      assert.deepEqual(runHook(ROUTE_HOOK, { hook_event_name: 'UserPromptSubmit', session_id: 's', prompt }, sb.env), {});
    }
  } finally { sb.cleanup(); }
});

function transcript(sb, entries) {
  const p = path.join(sb.proj, 'transcript.jsonl');
  fs.writeFileSync(p, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
  return p;
}
const userMsg = (text, uuid = 'u1') => ({ type: 'user', uuid, message: { role: 'user', content: text } });
const assistant = content => ({ type: 'assistant', message: { role: 'assistant', content } });
const skillUse = skill => ({ type: 'tool_use', id: 't1', name: 'Skill', input: { skill } });

test('Claude: Stop contract gate blocks once when gstack-investigate ends without root cause, never loops', () => {
  const sb = sandbox();
  try {
    const tp = transcript(sb, [
      userMsg('Fix the crash'),
      assistant([skillUse('gstack-investigate')]),
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Root cause Evidence regression' }] } },
      assistant([{ type: 'text', text: 'Fixed it!' }]),
    ]);
    const stop = extra => runHook(STOP_HOOK, { hook_event_name: 'Stop', session_id: 'stop-1', transcript_path: tp, stop_hook_active: false, ...extra }, sb.env);
    const first = stop();
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /SKILL_CONTRACT_UNMET gstack-investigate/);
    assert.deepEqual(stop(), {}, 'second stop on the same turn never blocks');
    assert.deepEqual(stop({ session_id: 'stop-2', stop_hook_active: true }), {}, 'stop_hook_active short-circuits');
  } finally { sb.cleanup(); }
});

test('Claude: Stop gate passes met contracts, questions, other skills and slash-invoked skills correctly', () => {
  const sb = sandbox();
  try {
    const run = (entries, extra = {}) => runHook(STOP_HOOK,
      { hook_event_name: 'Stop', session_id: `s-${Math.random()}`, transcript_path: transcript(sb, entries), ...extra }, sb.env);
    // Contract met.
    assert.deepEqual(run([userMsg('review'), assistant([skillUse('gstack-review'), { type: 'text', text: 'Pre-Landing Review: 2 issues' }])]), {});
    // Ends with a question.
    assert.deepEqual(run([userMsg('qa'), assistant([skillUse('gstack-qa'), { type: 'text', text: 'Which URL should I test?' }])]), {});
    // A skill without a contract.
    assert.deepEqual(run([userMsg('ship'), assistant([skillUse('gstack-ship'), { type: 'text', text: 'Done.' }])]), {});
    // Skill typed as a slash command by the user; last text from last_assistant_message.
    const slash = run([userMsg('<command-name>/gstack-review</command-name>'), assistant([{ type: 'text', text: 'Looks fine.' }])],
      { last_assistant_message: 'Looks fine.' });
    assert.equal(slash.decision, 'block');
    // SubagentStop without its own transcript is ignored.
    assert.deepEqual(runHook(STOP_HOOK, { hook_event_name: 'SubagentStop', session_id: 'x', transcript_path: transcript(sb, [userMsg('a')]) }, sb.env), {});
  } finally { sb.cleanup(); }
});

test('Claude: skill contracts switch turns the gate off', () => {
  const sb = sandbox();
  try {
    const tp = transcript(sb, [userMsg('r'), assistant([skillUse('gstack-review'), { type: 'text', text: 'ok' }])]);
    const res = runHook(STOP_HOOK, { hook_event_name: 'Stop', session_id: 'off-1', transcript_path: tp },
      { ...sb.env, GSTACK_SKILL_CONTRACTS: 'off' });
    assert.deepEqual(res, {});
  } finally { sb.cleanup(); }
});

test('Shared hook modules are identical in both plugins and hooks.json points at real files', () => {
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'sync-shared.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const hooksJson = JSON.parse(fs.readFileSync(path.join(HOOKS, 'hooks.json'), 'utf8'));
  for (const groups of Object.values(hooksJson.hooks)) {
    for (const g of groups) {
      for (const h of g.hooks) {
        const rel = h.args[0].replace('${CLAUDE_PLUGIN_ROOT}/', '');
        assert.ok(fs.existsSync(path.join(REPO_ROOT, 'claude-plugin', rel)), rel);
      }
    }
  }
});
