// Device side of otto enforcement: team file, macOS sandbox profiles (rendered and really run), audit mode.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ENGINE = path.join(REPO_ROOT, 'runtime', 'bin', 'gstack-swarm-lock.mjs');
const DISPATCH = path.join(REPO_ROOT, 'runtime', 'bin', 'gstack-dispatch.mjs');
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

/** Fresh state root, HOME and git project (real paths), plus an engine module bound to them. */
async function setup(ownership) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-sbx-test-')));
  const d = { base, state: path.join(base, 'state'), home: path.join(base, 'home'), root: path.join(base, 'proj') };
  for (const k of ['state', 'home', 'root']) fs.mkdirSync(d[k], { recursive: true });
  for (const sub of ['src/server', 'src/client', 'tests/server', 'docs', '.gstack']) fs.mkdirSync(path.join(d.root, sub), { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: d.root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: d.root });
  if (ownership) fs.writeFileSync(path.join(d.root, '.gstack', 'swarm-ownership.json'), JSON.stringify(ownership));
  d.env = { ...process.env, GSTACK_STATE_ROOT: d.state, HOME: d.home, USERPROFILE: d.home };
  d.cli = (args, input = '', extraEnv = {}) => spawnSync(process.execPath, [ENGINE, ...args], { input, encoding: 'utf8', env: { ...d.env, ...extraEnv } });
  d.cleanup = () => fs.rmSync(base, { recursive: true, force: true });
  // Load the engine with this state root / home in place (it reads them when called).
  process.env.GSTACK_STATE_ROOT = d.state;
  process.env.HOME = d.home;
  d.engine = await import(`${pathToFileURL(ENGINE).href}?t=${Math.random()}`);
  return d;
}

const OWN = {
  'be-dev': { allow: ['src/server/**', 'tests/server/**'], deny: ['src/server/secret/**'] },
  'fe-dev': { allow: ['src/client/**'] },
  _shared_writable: ['package-lock.json'],
};

test('team-start / team-stop / run without a team (fail closed, exit 97); unknown subcommand exits 2', async () => {
  const d = await setup(OWN);
  try {
    assert.equal(d.cli(['run', '--role', 'be-dev'], 'echo hi\n').status, 97);
    let r = d.cli(['team-start', '--cwd', d.root]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /SWARM_TEAM_STARTED root=/);
    const other = path.join(d.base, 'other');
    fs.mkdirSync(other);
    assert.equal(d.cli(['team-start', '--cwd', other]).status, 2, 'one team per device');
    assert.equal(d.cli(['team-start', '--cwd', other, '--force']).status, 0);
    assert.equal(d.cli(['team-stop']).status, 0);
    assert.ok(!fs.existsSync(path.join(d.state, 'swarm-team.json')));
    assert.equal(d.cli(['no-such-subcommand']).status, 2);
    assert.equal(d.cli([]).status, 0);
  } finally { d.cleanup(); }
});

test('clear --all / unfreeze-session --all touch only this project; the team file only goes with team-stop', async () => {
  const d = await setup(OWN);
  try {
    // Another swarm's project on the same device holds the team (e.g. an otto team).
    const other = path.join(d.base, 'other');
    fs.mkdirSync(path.join(other, '.git'), { recursive: true });
    assert.equal(d.cli(['team-start', '--cwd', other]).status, 0);
    assert.equal(d.cli(['set', '--role', 'be-dev', '--cwd', d.root, '--allow', 'src/server/**']).status, 0);
    assert.equal(d.cli(['set', '--id', 'conv-1', '--cwd', path.join(d.root, 'src'), '--allow', '**']).status, 0);
    assert.equal(d.cli(['set', '--role', 'fe-dev', '--cwd', other, '--allow', '**']).status, 0);
    assert.equal(d.cli(['freeze-session', '--session', 'conv-1', '--dir', path.join(d.root, 'docs')]).status, 0);
    assert.equal(d.cli(['freeze-session', '--role', 'qa-lead', '--dir', other]).status, 0);
    fs.writeFileSync(path.join(d.state, 'swarm-locks', '.role-cache.json'), '{}');

    // Run from a subfolder: the project root is found by walking up to .git.
    let r = spawnSync(process.execPath, [ENGINE, 'clear', '--all'], { cwd: path.join(d.root, 'src', 'server'), encoding: 'utf8', env: d.env });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /SWARM_LOCK_CLEARED: 2 lock\(s\) under /);
    assert.match(r.stdout, /SWARM_LOCK_KEPT: role-fe-dev /);
    assert.deepEqual(fs.readdirSync(path.join(d.state, 'swarm-locks')).sort(), ['.role-cache.json', 'role-fe-dev.json']);
    assert.ok(fs.existsSync(path.join(d.state, 'swarm-team.json')), 'the other team keeps its team file');

    r = d.cli(['unfreeze-session', '--all', '--cwd', d.root]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /SESSION_FREEZE_CLEARED: 1 under /);
    assert.deepEqual(fs.readdirSync(path.join(d.state, 'freeze-sessions')), ['role-qa-lead.txt']);

    // The device-wide cleanup is still there, and still keeps the team.
    assert.equal(d.cli(['clear', '--all', '--everywhere']).status, 0);
    assert.deepEqual(fs.readdirSync(path.join(d.state, 'swarm-locks')), []);
    assert.equal(d.cli(['unfreeze-session', '--all', '--everywhere']).status, 0);
    assert.deepEqual(fs.readdirSync(path.join(d.state, 'freeze-sessions')), []);
    assert.ok(fs.existsSync(path.join(d.state, 'swarm-team.json')));
    assert.equal(d.cli(['team-stop']).status, 0);
    assert.ok(!fs.existsSync(path.join(d.state, 'swarm-team.json')));
  } finally { d.cleanup(); }
});

test('team-start names role locks and freezes another project left behind', async () => {
  const d = await setup(OWN);
  try {
    const other = path.join(d.base, 'other');
    fs.mkdirSync(other);
    assert.equal(d.cli(['set', '--role', 'be-dev', '--cwd', other, '--allow', '**']).status, 0);
    assert.equal(d.cli(['freeze-session', '--role', 'fe-dev', '--dir', other]).status, 0);
    assert.equal(d.cli(['set', '--role', 'qa-lead', '--cwd', d.root, '--allow', 'tests/**']).status, 0);
    const r = d.cli(['team-start', '--cwd', d.root]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /SWARM_TEAM_STARTED root=/);
    assert.match(r.stderr, /role lock "be-dev" is rooted at .*clear --role be-dev/);
    assert.match(r.stderr, /role freeze "fe-dev" points at .*unfreeze-session --role fe-dev/);
    assert.doesNotMatch(r.stderr, /qa-lead/);
  } finally { d.cleanup(); }
});

test('profile: rule precedence matches checkSwarmOwnership (lock > ownership > invariants)', { skip: IS_WIN }, async () => {
  const d = await setup(OWN);
  try {
    const { resolveSandboxInputs, renderSandboxProfile, SandboxRefusal } = d.engine;
    const be = renderSandboxProfile(resolveSandboxInputs('be-dev', { root: d.root }));
    assert.match(be, /rules=ownership /);
    assert.ok(be.includes(`(deny file-write* (subpath "${d.root}"))`));
    assert.ok(be.includes('/src/server(/.*)?$"'), 'dir/** covers the dir itself');
    assert.ok(be.includes('/src/server/secret(/.*)?$"'));
    assert.ok(be.includes('package-lock\\.json$"'), '_shared_writable');
    assert.ok(be.includes(`(literal "${d.root}/.gstack/swarm-ownership.json")`));
    assert.match(be, /\(deny network-outbound \(remote unix-socket/);

    // Role lock replaces the ownership entry.
    fs.mkdirSync(path.join(d.state, 'swarm-locks'), { recursive: true });
    fs.writeFileSync(path.join(d.state, 'swarm-locks', 'role-be-dev.json'), JSON.stringify({ cwd: d.root, allow: ['docs/**'], deny: [] }));
    const locked = renderSandboxProfile(resolveSandboxInputs('be-dev', { root: d.root }));
    assert.match(locked, /rules=lock /);
    assert.ok(locked.includes('/docs(/.*)?$"') && !locked.includes('/src/server(/.*)?$"'));
    // A lock rooted outside the team root is refused.
    fs.writeFileSync(path.join(d.state, 'swarm-locks', 'role-be-dev.json'), JSON.stringify({ cwd: d.home, allow: ['x/**'] }));
    assert.throws(() => resolveSandboxInputs('be-dev', { root: d.root }), SandboxRefusal);
    fs.rmSync(path.join(d.state, 'swarm-locks', 'role-be-dev.json'));

    // No entry -> built-in invariants; architect may edit the ownership file.
    const pm = renderSandboxProfile(resolveSandboxInputs('pm-ceo', { root: d.root }));
    assert.match(pm, /rules=invariants/);
    assert.match(pm, /\[tT\]\[sS\]/);
    const qa = renderSandboxProfile(resolveSandboxInputs('qa-lead', { root: d.root }));
    assert.match(qa, /\[sS\]\[rR\]\[cC\]/);
    assert.match(qa, /require-not/);
    const arch = renderSandboxProfile(resolveSandboxInputs('architect', { root: d.root }));
    assert.ok(!arch.includes('swarm-ownership.json")'));
    assert.ok(!arch.includes(`(deny file-write* (subpath "${d.root}"))`));

    // Empty allow = everything but the denies.
    fs.writeFileSync(path.join(d.root, '.gstack', 'swarm-ownership.json'), JSON.stringify({ 'be-dev': { deny: ['src/client/**'] }, _allow_docker: ['be-dev'] }));
    const denyOnly = renderSandboxProfile(resolveSandboxInputs('be-dev', { root: d.root }));
    assert.ok(!denyOnly.includes(`(deny file-write* (subpath "${d.root}"))`));
    assert.ok(!denyOnly.includes('network-outbound'), '_allow_docker');

    // Freeze keeps shared paths writable.
    fs.mkdirSync(path.join(d.state, 'freeze-sessions'), { recursive: true });
    fs.writeFileSync(path.join(d.state, 'freeze-sessions', 'role-debugger.txt'), path.join(d.root, 'src', 'server') + '\n');
    const dbg = renderSandboxProfile(resolveSandboxInputs('debugger', { root: d.root }));
    assert.ok(dbg.includes(`(require-not (subpath "${d.root}/src/server"))`));

    // Corrupt ownership fails closed.
    fs.writeFileSync(path.join(d.root, '.gstack', 'swarm-ownership.json'), '{ nope');
    assert.throws(() => resolveSandboxInputs('be-dev', { root: d.root }), SandboxRefusal);
  } finally { d.cleanup(); }
});

test('profile: a root with a quote cannot become a profile', { skip: IS_WIN }, async () => {
  const d = await setup(null);
  try {
    const weird = path.join(d.base, 'a"b');
    fs.mkdirSync(weird);
    const { resolveSandboxInputs, renderSandboxProfile, SandboxRefusal } = d.engine;
    assert.throws(() => renderSandboxProfile(resolveSandboxInputs('be-dev', { root: weird })), SandboxRefusal);
    assert.equal(d.cli(['team-start', '--cwd', weird]).status, 2);
  } finally { d.cleanup(); }
});

test('macOS sandbox: real writes agree with checkSwarmOwnership for every role and path', { skip: !IS_MAC }, async () => {
  const d = await setup(OWN);
  try {
    const { resolveSandboxInputs, renderSandboxProfile, checkSwarmOwnership } = d.engine;
    const paths = [
      'src/server/a.ts', 'src/server/deep/b.ts', 'src/server/secret/k.ts', 'src/client/c.tsx', 'src/client/c.test.tsx',
      'tests/server/t.test.ts', 'tests/e2e.spec.ts', 'docs/spec.md', 'README.md', 'lib.py', 'package-lock.json',
      'node_modules/pkg/index.js', 'src/client/build/out.js', '.gstack/report.md', '.gstack/swarm-ownership.json',
      'tsconfig.tsbuildinfo', 'SRC/upper.ts', '.gstack/qa-matrix.json', 'docs/qa/plan.md', 'docs/test-plan.md',
    ];
    for (const role of ['be-dev', 'fe-dev', 'fe-dev-1', 'qa-lead', 'qa-tester', 'prod-tester-2', 'test-designer', 'pm-ceo', 'architect', 'reviewer-cso']) {
      const sb = path.join(d.base, `${role}.sb`);
      fs.writeFileSync(sb, renderSandboxProfile(resolveSandboxInputs(role, { root: d.root })));
      for (const rel of paths) {
        const abs = path.join(d.root, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const existed = fs.existsSync(abs);
        const before = existed ? fs.readFileSync(abs, 'utf8') : null;
        // Ask the engine first: an allowed write to the ownership file would otherwise corrupt what it reads.
        const expected = checkSwarmOwnership({ filePath: abs, cwd: d.root, role, deviceScope: { root: d.root, extra: OWN._shared_writable } }).allowed;
        const r = spawnSync('/usr/bin/sandbox-exec', ['-f', sb, '/bin/sh', '-c', 'printf x >> "$1"', 'sh', abs], { encoding: 'utf8' });
        const actual = r.status === 0;
        assert.equal(actual, expected, `${role} writing ${rel}: sandbox=${actual} engine=${expected} ${r.stderr}`);
        if (existed) fs.writeFileSync(abs, before); else fs.rmSync(abs, { force: true });
      }
    }
  } finally { d.cleanup(); }
});

test('macOS sandbox: everyday work still works, escapes do not', { skip: !IS_MAC }, async () => {
  const d = await setup(OWN);
  try {
    assert.equal(d.cli(['team-start', '--cwd', d.root]).status, 0);
    fs.writeFileSync(path.join(d.root, 'src', 'server', 'cfg.ts'), 'a=1\n');
    const script = [
      `cd -- '${d.root}'`,
      'mkdir -p src/server/newdir && echo ok-mkdir',
      "sed -i '' 's/1/2/' src/server/cfg.ts && echo ok-sed",
      'git add -A && git -c user.email=t@t -c user.name=t commit -qm wip && echo ok-commit',
      'git stash list >/dev/null && echo ok-stash',
      'echo x > /dev/null && echo ok-devnull',
      'f=$(mktemp) && echo x > "$f" && rm "$f" && echo ok-tmp',
      'echo x > src/client/no.ts 2>/dev/null || echo blocked-client',
      'echo x >> "$HOME/.zshenv" 2>/dev/null || echo blocked-zshenv',
      'mkdir -p "$HOME/Library/LaunchAgents" 2>/dev/null; echo x > "$HOME/Library/LaunchAgents/a.plist" 2>/dev/null || echo blocked-launchagents',
      'echo x > .git/hooks/pre-commit 2>/dev/null || echo blocked-githook',
      'git config core.hooksPath /tmp 2>/dev/null || echo blocked-gitconfig',
      'echo x > "$GSTACK_STATE_ROOT/swarm-team.json" 2>/dev/null || echo blocked-team',
      'mkdir -p "$GSTACK_STATE_ROOT/swarm-locks" 2>/dev/null; echo "{}" > "$GSTACK_STATE_ROOT/swarm-locks/role-be-dev.json" 2>/dev/null || echo blocked-lock',
      "osascript -e 'return 1' >/dev/null 2>&1 || echo blocked-osascript",
      'echo "role=$GSTACK_SWARM_ROLE chromium=$GSTACK_CHROMIUM_NO_SANDBOX"',
      'exit 5',
    ].join('\n') + '\n';
    const r = d.cli(['run', '--role', 'be-dev'], script);
    assert.equal(r.status, 5, `exit code passes through: ${r.stderr}`);
    assert.match(r.stderr, /SWARM_SANDBOX role=be-dev root=.* mode=enforce/);
    for (const want of ['ok-mkdir', 'ok-sed', 'ok-commit', 'ok-stash', 'ok-devnull', 'ok-tmp', 'blocked-client', 'blocked-zshenv',
      'blocked-launchagents', 'blocked-githook', 'blocked-gitconfig', 'blocked-team', 'blocked-lock', 'blocked-osascript',
      'role=be-dev chromium=1']) {
      assert.ok(r.stdout.includes(want), `${want} missing in:\n${r.stdout}\n${r.stderr}`);
    }
    assert.ok(!fs.existsSync(path.join(d.home, '.zshenv')));
    const sig = d.cli(['run', '--role', 'architect'], 'kill -TERM $$\n');
    assert.equal(sig.status, 143, 'killed by a signal is never success');
  } finally { d.cleanup(); }
});

test('gstack swarm-run via the dispatcher hands the caller PATH back to the sandboxed shell', { skip: !IS_MAC }, async () => {
  const d = await setup(OWN);
  try {
    const fakeRoot = path.join(d.base, 'gstack-root');
    fs.mkdirSync(path.join(fakeRoot, 'bin'), { recursive: true });
    fs.copyFileSync(ENGINE, path.join(fakeRoot, 'bin', 'gstack-swarm-lock.mjs'));
    assert.equal(d.cli(['team-start', '--cwd', d.root]).status, 0);
    const callerPath = `/usr/bin:/bin:${path.dirname(process.execPath)}`;
    const r = spawnSync(process.execPath, [DISPATCH, 'swarm-run', '--role', 'be-dev'], {
      input: 'echo "PATH=$PATH"\n',
      encoding: 'utf8',
      env: { ...d.env, GSTACK_ROOT: fakeRoot, PATH: callerPath },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(`PATH=${callerPath}\n`), r.stdout);
  } finally { d.cleanup(); }
});

test('audit mode: reports out-of-bounds changes made by the command (exit 96), ignores earlier ones', { skip: IS_WIN }, async () => {
  const d = await setup(OWN);
  try {
    fs.writeFileSync(path.join(d.root, 'src', 'client', 'dirty.ts'), 'before\n');
    assert.equal(d.cli(['team-start', '--cwd', d.root]).status, 0);
    const bad = d.cli(['run', '--role', 'be-dev', '--audit'],
      `cd -- '${d.root}'\necho a > src/server/ok.ts\necho b > src/client/new.ts\nmkdir -p node_modules/q && echo c > node_modules/q/i.js\n`);
    assert.equal(bad.status, 96, bad.stderr);
    assert.match(bad.stderr, /mode=audit/);
    assert.match(bad.stderr, /src\/client\/new\.ts/);
    assert.ok(!/dirty\.ts|ok\.ts|node_modules/.test(bad.stderr.split('AUDIT:')[1] || ''), bad.stderr);
    assert.match(fs.readFileSync(path.join(d.state, 'swarm-violations.log'), 'utf8'), /src\/client\/new\.ts/);
    const ok = d.cli(['run', '--role', 'be-dev', '--audit'], `cd -- '${d.root}'\necho z > src/server/ok2.ts\nexit 4\n`);
    assert.equal(ok.status, 4, ok.stderr);
  } finally { d.cleanup(); }
});

test('auditChanges agrees with the engine on every platform', async () => {
  const d = await setup(OWN);
  try {
    const { gitSnapshot, auditChanges } = d.engine;
    const before = gitSnapshot(d.root);
    fs.writeFileSync(path.join(d.root, 'src', 'server', 'x.ts'), '1');
    fs.writeFileSync(path.join(d.root, 'src', 'client', 'y.ts'), '1');
    fs.writeFileSync(path.join(d.root, 'package-lock.json'), '{}');
    const after = gitSnapshot(d.root);
    const { violations } = auditChanges('be-dev', fs.realpathSync.native(d.root), before, after, OWN._shared_writable);
    assert.deepEqual(violations.map(v => v.file.replace(/\\/g, '/')), ['src/client/y.ts']);
  } finally { d.cleanup(); }
});

test('macOS sandbox: renaming folders cannot get around the rules; the home folder is read-only except caches', { skip: !IS_MAC }, async () => {
  const d = await setup(OWN);
  try {
    assert.equal(d.cli(['team-start', '--cwd', d.root]).status, 0);
    fs.mkdirSync(path.join(d.state, 'swarm-locks'), { recursive: true });
    fs.mkdirSync(path.join(d.home, '.local', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(d.home, 'other-project'), { recursive: true });
    const script = [
      `cd -- '${d.root}'`,
      'mv .gstack src/server/g 2>/dev/null && echo ESCAPE-gstack || echo blocked-mv-gstack',
      'mv .git src/server/gx 2>/dev/null && echo ESCAPE-git || echo blocked-mv-git',
      'mv "$GSTACK_STATE_ROOT" "$GSTACK_STATE_ROOT.x" 2>/dev/null && echo ESCAPE-state || echo blocked-mv-state',
      'mv "$GSTACK_STATE_ROOT/swarm-locks" "$GSTACK_STATE_ROOT/l2" 2>/dev/null && echo ESCAPE-locks || echo blocked-mv-locks',
      'mv "$HOME/.local" "$HOME/.lx" 2>/dev/null && echo ESCAPE-local || echo blocked-mv-local',
      `mv '${d.root}' '${d.root}.moved' 2>/dev/null && echo ESCAPE-root || echo blocked-mv-root`,
      'echo x > "$HOME/other-project/a.ts" 2>/dev/null && echo ESCAPE-home || echo blocked-home',
      'mkdir -p "$HOME/.cache/tool" && echo x > "$HOME/.cache/tool/c" && echo ok-cache',
      'echo x > "$GSTACK_STATE_ROOT/evidence.json" && echo ok-state',
      'echo x > src/server/fine.ts && echo ok-own',
    ].join('\n') + '\n';
    const r = d.cli(['run', '--role', 'be-dev'], script);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes('ESCAPE'), r.stdout);
    for (const want of ['blocked-mv-gstack', 'blocked-mv-git', 'blocked-mv-state', 'blocked-mv-locks', 'blocked-mv-local',
      'blocked-mv-root', 'blocked-home', 'ok-cache', 'ok-state', 'ok-own']) {
      assert.ok(r.stdout.includes(want), `${want} missing in:\n${r.stdout}`);
    }
    // A role with no rules inside the project still cannot move the project or its .git away.
    const arch = d.cli(['run', '--role', 'architect'], `cd -- '${d.root}'\nmv .git .git2 2>/dev/null && echo ESCAPE || echo blocked\n`);
    assert.match(arch.stdout, /^blocked/m);
  } finally { d.cleanup(); }
});

test('audit mode: committing, hiding files from git and editing your own lock are all reported', { skip: IS_WIN }, async () => {
  const d = await setup(OWN);
  try {
    fs.writeFileSync(path.join(d.root, 'src', 'client', 'c.ts'), 'v1\n');
    spawnSync('git', ['add', '-A'], { cwd: d.root });
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'c'], { cwd: d.root });
    assert.equal(d.cli(['team-start', '--cwd', d.root]).status, 0);
    const run = s => d.cli(['run', '--role', 'be-dev', '--audit'], `cd -- '${d.root}'\n${s}\n`);
    const commit = run("echo v2 > src/client/c.ts\ngit -c user.email=t@t -c user.name=t commit -qam sneaky");
    assert.equal(commit.status, 96, commit.stderr);
    assert.match(commit.stderr, /src\/client\/c\.ts/);
    const hide = run('git update-index --skip-worktree src/client/c.ts\necho v3 > src/client/c.ts');
    assert.equal(hide.status, 96, hide.stderr);
    assert.match(hide.stderr, /skip-worktree/);
    spawnSync('git', ['update-index', '--no-skip-worktree', 'src/client/c.ts'], { cwd: d.root });
    spawnSync('git', ['checkout', '--', 'src/client/c.ts'], { cwd: d.root });
    const lock = run('mkdir -p "$GSTACK_STATE_ROOT/swarm-locks"\necho \'{"allow":["**"]}\' > "$GSTACK_STATE_ROOT/swarm-locks/role-be-dev.json"\necho x > src/client/d.ts');
    assert.equal(lock.status, 96, lock.stderr);
    assert.match(lock.stderr, /rule file changed/);
  } finally { d.cleanup(); }
});
