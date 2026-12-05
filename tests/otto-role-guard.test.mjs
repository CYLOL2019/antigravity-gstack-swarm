// otto / CC Desk Tunnel: server-side PreToolUse guard for gstack-<role> agents, and its settings installer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const GUARD = path.join(REPO_ROOT, 'claude-plugin', 'hooks', 'otto-role-guard.mjs');
const INSTALLER = path.join(REPO_ROOT, 'scripts', 'install-otto-hooks.mjs');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-otto-test-'));
}

function guard(command, agentType = 'gstack-be-dev', { tool = 'Bash', env = {} } = {}) {
  const state = tmp();
  try {
    const payload = {
      hook_event_name: 'PreToolUse',
      session_id: 's1',
      tool_name: tool,
      tool_input: { command },
      ...(agentType ? { agent_id: 'a1', agent_type: agentType } : {}),
    };
    const r = spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      env: { ...process.env, GSTACK_STATE_ROOT: state, GSTACK_OTTO_GUARD: '', ...env },
    });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trim();
    return out ? JSON.parse(out) : {};
  } finally {
    fs.rmSync(state, { recursive: true, force: true });
  }
}

const denied = res => res?.hookSpecificOutput?.permissionDecision === 'deny';
const wrap = (role, body = "cd -- '/proj'\necho hi", { host = 'device-zsh', d1 = 'SH', d2 = 'ROLE', first } = {}) =>
  [`ssh ${host} <<'${d1}'`, first || `exec gstack swarm-run --role ${role} <<'${d2}'`, body, d2, d1].join('\n');

test('otto guard: silent for the main session and non-gstack agents, whatever the command', () => {
  assert.deepEqual(guard("ssh device 'rm -rf /proj/src'", null), {});
  assert.deepEqual(guard("ssh device 'rm -rf /proj/src'", 'Explore'), {});
  assert.deepEqual(guard("ssh device 'rm -rf /proj/src'", 'general-purpose'), {});
});

test('otto guard: the wrapped shape passes (zsh/bash hosts, -T, node form, trailing newline)', () => {
  assert.deepEqual(guard(wrap('be-dev')), {});
  assert.deepEqual(guard(wrap('be-dev', 'x', { host: 'device-macbook-air-4-local-zsh', d1: 'EOF', d2: 'INNER' })), {});
  assert.deepEqual(guard(wrap('be-dev', 'x', { host: 'device-cy-home-bash' })), {});
  assert.deepEqual(guard(wrap('qa-lead').replace('ssh device-zsh', 'ssh -T device-zsh'), 'gstack-qa-lead'), {});
  assert.deepEqual(guard(wrap('be-dev', 'x', { host: 'device-pc-bash', first: "exec node ~/.gemini/gstack/bin/gstack-swarm-lock.mjs run --role be-dev <<'ROLE'" })), {});
  assert.deepEqual(guard(wrap('be-dev') + '\n'), {});
  assert.deepEqual(guard(wrap('be-dev', 'cat <<\'X\'\nnested here-doc is fine\nX\necho "tab\there"')), {});
});

test('otto guard: commands that never reach a device stay silent; copies off a device are fine', () => {
  assert.deepEqual(guard('devices'), {});
  assert.deepEqual(guard('rm -f /tmp/ssh-key-copy.png'), {});
  assert.deepEqual(guard('scp device-zsh:/proj/out.png /tmp/out.png'), {});
  assert.deepEqual(guard("scp -q 'device-macbook-air-4-local:/proj/a_b.png' /tmp/ab.png"), {});
});

test('otto guard: every way out of the wrapper is denied with the template', () => {
  const bad = {
    'plain ssh line': "ssh device-zsh 'echo hi > /proj/src/x'",
    'unwrapped here-doc': "ssh device-zsh <<'SH'\ncd -- '/proj'\necho hi\nSH",
    'other role': wrap('fe-dev'),
    'inner delimiter twice': wrap('be-dev', "echo a\nROLE\necho escaped > /proj/src/x"),
    'command after wrapper': ["ssh device-zsh <<'SH'", "exec gstack swarm-run --role be-dev <<'ROLE'", 'echo a', 'ROLE', 'echo b', 'SH'].join('\n'),
    'outer delimiter early': wrap('be-dev', 'echo a\nSH\necho b'),
    'carriage return': wrap('be-dev').replace('ROLE\nSH', 'ROLE\r\nSH'),
    'tab-strip outer': wrap('be-dev').replace("<<'SH'", "<<-'SH'"),
    'tab-strip inner': wrap('be-dev').replace("<<'ROLE'", "<<-'ROLE'"),
    'unquoted outer': wrap('be-dev').replace("<<'SH'", '<<SH'),
    'unquoted inner': wrap('be-dev').replace("<<'ROLE'", '<<ROLE'),
    'same delimiters': wrap('be-dev', 'x', { d1: 'SH', d2: 'SH' }),
    'no exec': wrap('be-dev', 'x', { first: "gstack swarm-run --role be-dev <<'ROLE'" }),
    'ssh -n': wrap('be-dev').replace('ssh device-zsh', 'ssh -n device-zsh'),
    'extra on first line': wrap('be-dev').replace("<<'SH'", "<<'SH' && ssh device 'rm x'"),
    'powershell host': wrap('be-dev', 'x', { host: 'device-cy-home-pwsh' }),
    'command-line host': wrap('be-dev', 'x', { host: 'device-macbook-air-4-local' }),
    'scp onto a device': 'scp /tmp/patch.ts device-zsh:/proj/src/client/x.ts',
    'device to device': 'scp device-a:/x device-b:/y',
    'bash -c': 'bash -c "ssh device-zsh true"',
    'rsync': 'rsync -a /tmp/x device-zsh:/proj/',
  };
  for (const [name, cmd] of Object.entries(bad)) {
    const res = guard(cmd);
    assert.ok(denied(res), `${name} should be denied`);
    assert.match(res.hookSpecificOutput.permissionDecisionReason, /exec gstack swarm-run --role be-dev <<'ROLE'/, name);
  }
});

test('otto guard: Monitor and PowerShell tool calls get the same check', () => {
  assert.ok(denied(guard("ssh device-zsh 'tail -f /proj/log'", 'gstack-qa-lead', { tool: 'Monitor' })));
  assert.deepEqual(guard(wrap('qa-lead', 'tail -f log'), 'gstack-qa-lead', { tool: 'Monitor' }), {});
  assert.ok(denied(guard("ssh device-zsh 'x'", 'gstack-be-dev', { tool: 'PowerShell' })));
});

test('otto guard: switch off with GSTACK_OTTO_GUARD=off', () => {
  assert.deepEqual(guard("ssh device 'x'", 'gstack-be-dev', { env: { GSTACK_OTTO_GUARD: 'off' } }), {});
});

test('otto hook installer: adds, replaces and removes only its own entries; keeps everything else', () => {
  const base = tmp();
  try {
    const claudeHome = path.join(base, 'claude');
    const dest = path.join(base, 'hooks-dest');
    fs.mkdirSync(claudeHome, { recursive: true });
    const settingsFile = path.join(claudeHome, 'settings.json');
    const foreign = { type: 'command', command: 'node /opt/other/hook.mjs' };
    fs.writeFileSync(settingsFile, JSON.stringify({ model: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [foreign] }] } }));
    const run = (...a) => spawnSync(process.execPath, [INSTALLER, '--claude-home', claudeHome, '--hooks-dest', dest, ...a], { encoding: 'utf8' });

    assert.equal(run().status, 0);
    assert.equal(run().status, 0); // idempotent
    let s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.equal(s.model, 'x');
    const ours = g => g.hooks.some(h => h.command.includes(dest));
    assert.equal(s.hooks.PreToolUse.filter(ours).length, 1);
    assert.equal(s.hooks.PreToolUse.find(ours).matcher, 'Bash|Monitor|PowerShell|Write|Edit|MultiEdit|NotebookEdit');
    assert.ok(s.hooks.PreToolUse.some(g => g.hooks.some(h => h.command === foreign.command)));
    assert.equal(s.hooks.Stop.filter(ours).length, 1);
    assert.equal(s.hooks.SubagentStop.filter(ours).length, 1);
    for (const f of ['otto-role-guard.mjs', 'hook-io.mjs', 'gate-rules.mjs', 'lib-paths.mjs', 'stop-gate.mjs']) {
      assert.ok(fs.existsSync(path.join(dest, f)), f);
    }
    // The installed copy works on its own.
    const r = spawnSync(process.execPath, [path.join(dest, 'otto-role-guard.mjs')], {
      input: JSON.stringify({ agent_type: 'gstack-be-dev', tool_name: 'Bash', tool_input: { command: "ssh device 'x'" } }),
      encoding: 'utf8',
      env: { ...process.env, GSTACK_STATE_ROOT: base },
    });
    assert.match(r.stdout, /"deny"/);

    assert.equal(run('--uninstall').status, 0);
    s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.deepEqual(s, { model: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [foreign] }] } });
    assert.ok(!fs.existsSync(dest));

    // A symlinked settings.json stays a symlink and keeps its mode.
    const realFile = path.join(base, 'real-settings.json');
    fs.writeFileSync(realFile, '{}', { mode: 0o600 });
    fs.rmSync(settingsFile);
    fs.symlinkSync(realFile, settingsFile);
    assert.equal(run().status, 0);
    assert.ok(fs.lstatSync(settingsFile).isSymbolicLink());
    assert.match(fs.readFileSync(realFile, 'utf8'), /otto-role-guard/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(realFile).mode & 0o777, 0o600);
    fs.rmSync(settingsFile);

    fs.writeFileSync(settingsFile, '{ not json');
    assert.equal(run().status, 1);
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), '{ not json');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('otto guard: scp -O and odd source paths are denied (legacy scp runs the path through a shell)', () => {
  assert.ok(denied(guard("scp -O 'device-zsh:/nonexistent;touch /tmp/x' /tmp/y")));
  assert.ok(denied(guard('scp -qO device-zsh:/a /tmp/b')));
  assert.ok(denied(guard("scp 'device-zsh:/a b' /tmp/b")));
  assert.deepEqual(guard('scp -q device-zsh:/proj/a.png /tmp/a.png'), {});
});

test('otto guard: roles do not write files on the server (Write/Edit/NotebookEdit), except in the temp folder', () => {
  const write = (fp, tool = 'Write', agent = 'gstack-be-dev') => {
    const state = tmp();
    try {
      const r = spawnSync(process.execPath, [GUARD], {
        input: JSON.stringify({ agent_type: agent, tool_name: tool, tool_input: { file_path: fp, content: 'x' } }),
        encoding: 'utf8',
        env: { ...process.env, GSTACK_STATE_ROOT: state },
      });
      return r.stdout.trim() ? JSON.parse(r.stdout) : {};
    } finally { fs.rmSync(state, { recursive: true, force: true }); }
  };
  assert.ok(denied(write(path.join(os.homedir(), '.gstack', 'config.yaml'))));
  assert.ok(denied(write(path.join(os.homedir(), '.claude', 'settings.json'), 'Edit')));
  assert.ok(denied(write('/srv/project/src/x.ts', 'NotebookEdit')));
  assert.deepEqual(write(path.join(os.tmpdir(), 'scratch-note.md')), {});
  assert.deepEqual(write(path.join(os.homedir(), '.claude', 'settings.json'), 'Write', null), {}, 'main session untouched');
});
