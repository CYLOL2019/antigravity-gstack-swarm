import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const WRITE_HOOK = path.join(REPO_ROOT, 'plugin', 'hooks', 'pre-tool-write.mjs');
const STOP_HOOK = path.join(REPO_ROOT, 'plugin', 'hooks', 'stop-gate.mjs');
const SWARM_LOCK = path.join(REPO_ROOT, 'runtime', 'bin', 'gstack-swarm-lock.mjs');
const COMMAND_HOOK = path.join(REPO_ROOT, 'plugin', 'hooks', 'pre-tool-command.mjs');
const ROUTE_HOOK = path.join(REPO_ROOT, 'plugin', 'hooks', 'pre-invocation-route.mjs');
const DISPATCH_BIN = path.join(REPO_ROOT, 'runtime', 'bin', 'gstack-dispatch.mjs');
const WIN_BROWSE = path.join(REPO_ROOT, 'plugin', 'hooks', 'win-browse-daemon.mjs');
const TEST_MATRIX = path.join(REPO_ROOT, 'runtime', 'bin', 'gstack-test-matrix.mjs');

function runHook(hookPath, payloadObj, envExtra = {}) {
  const r = spawnSync(process.execPath, [hookPath], {
    input: JSON.stringify(payloadObj),
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  });
  assert.equal(r.status, 0, `Hook exited with ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout.trim() || '{}');
}

function runMatrixCli(args, cwd, envExtra = {}) {
  return spawnSync(process.execPath, [TEST_MATRIX, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  });
}

test('1. Zero-Trust Role Guard blocks @pm-ceo from editing code while allowing PRD markdown', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-proj-'));
  try {
    const pmTranscript = path.join(tmpProj, 'pm.jsonl');
    fs.writeFileSync(pmTranscript, '{"type":"USER_INPUT","content":"<swarm_worker>\\n@pm-ceo You own docs/specs/app-spec.md"}\n');

    const codeRes = runHook(WRITE_HOOK, {
      conversationId: 'conv-pm-1',
      transcriptPath: pmTranscript,
      cwd: tmpProj,
      toolCall: { name: 'write_file', args: { Path: path.join(tmpProj, 'src', 'index.ts') } },
    }, { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') });
    assert.equal(codeRes.decision, 'deny');
    assert.match(codeRes.reason, /Zero-Trust Role Guard/);

    const specRes = runHook(WRITE_HOOK, {
      conversationId: 'conv-pm-1',
      transcriptPath: pmTranscript,
      cwd: tmpProj,
      toolCall: { name: 'write_file', args: { Path: path.join(tmpProj, 'docs', 'specs', 'app-spec.md') } },
    }, { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') });
    assert.equal(specRes.decision, 'allow');
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('2. Zero-Trust Verifier Guard blocks @qa-lead / @qa-tester from editing src/ while allowing tests/', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    const qaTranscript = path.join(tmpProj, 'qa.jsonl');
    fs.writeFileSync(qaTranscript, '{"type":"USER_INPUT","content":"<swarm_worker>\\n@qa-tester [swarm:gstack-swarm] 【核心职责】：执行验收"}\n');

    const srcRes = runHook(WRITE_HOOK, {
      conversationId: 'conv-qa-1',
      transcriptPath: qaTranscript,
      cwd: tmpProj,
      toolCall: { name: 'edit_file', args: { Path: path.join(tmpProj, 'src', 'api.ts') } },
    }, env);
    assert.equal(srcRes.decision, 'deny');
    assert.match(srcRes.reason, /Zero-Trust Verifier Guard/);

    const testRes = runHook(WRITE_HOOK, {
      conversationId: 'conv-qa-1',
      transcriptPath: qaTranscript,
      cwd: tmpProj,
      toolCall: { name: 'write_file', args: { Path: path.join(tmpProj, 'tests', 'api.test.ts') } },
    }, env);
    assert.equal(testRes.decision, 'allow');
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('3. Project .gstack/swarm-ownership.json enforces non-colliding fe-dev and be-dev boundaries (+ shard fallback)', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    fs.mkdirSync(path.join(tmpProj, '.gstack'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpProj, '.gstack', 'swarm-ownership.json'),
      JSON.stringify({
        'be-dev': { allow: ['src/server/**'], deny: ['src/client/**'] },
        'fe-dev': { allow: ['src/client/**'], deny: ['src/server/**'] },
      })
    );

    const beTranscript = path.join(tmpProj, 'be.jsonl');
    fs.writeFileSync(beTranscript, '{"type":"USER_INPUT","content":"<swarm_worker>\\n@be-dev-2 You own src/server/"}\n');

    const crossEdit = runHook(WRITE_HOOK, {
      conversationId: 'conv-be-99',
      transcriptPath: beTranscript,
      cwd: tmpProj,
      toolCall: { name: 'edit_file', args: { Path: path.join(tmpProj, 'src', 'client', 'App.tsx') } },
    }, env);
    assert.equal(crossEdit.decision, 'deny');

    const ownEdit = runHook(WRITE_HOOK, {
      conversationId: 'conv-be-99',
      transcriptPath: beTranscript,
      cwd: tmpProj,
      toolCall: { name: 'edit_file', args: { Path: path.join(tmpProj, 'src', 'server', 'routes.ts') } },
    }, env);
    assert.equal(ownEdit.decision, 'allow');
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('4. Session-scoped freeze isolates @debugger without blocking concurrent @fe-dev session', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    const setRes = spawnSync(process.execPath, [SWARM_LOCK, 'freeze-session', '--session', 'dbg-1', '--dir', path.join(tmpProj, 'src', 'auth')], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    assert.equal(setRes.status, 0);

    const dbgBlocked = runHook(WRITE_HOOK, {
      conversationId: 'dbg-1',
      cwd: tmpProj,
      toolCall: { name: 'edit_file', args: { Path: path.join(tmpProj, 'src', 'ui', 'Button.tsx') } },
    }, env);
    assert.equal(dbgBlocked.decision, 'deny');

    const feAllowed = runHook(WRITE_HOOK, {
      conversationId: 'fe-1',
      cwd: tmpProj,
      toolCall: { name: 'edit_file', args: { Path: path.join(tmpProj, 'src', 'ui', 'Button.tsx') } },
    }, env);
    assert.equal(feAllowed.decision, 'allow');
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('5. Stop contract gate blocks once when gstack-investigate finishes without root cause & evidence, then never loops', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    const transcript = path.join(tmpProj, 'transcript.jsonl');
    const lines = [
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Fix the crash' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        content: 'Fixed it!',
        tool_calls: [{ name: 'read_file', args: { Path: '/plugins/gstack-swarm/skills/gstack-investigate/SKILL.md' } }],
      }),
    ];
    fs.writeFileSync(transcript, lines.join('\n') + '\n');

    const firstStop = runHook(STOP_HOOK, {
      conversationId: 'stop-conv-1',
      transcriptPath: transcript,
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      fullyIdle: true,
    }, env);
    assert.equal(firstStop.decision, 'continue');
    assert.match(firstStop.reason, /SKILL_CONTRACT_UNMET gstack-investigate/);

    const secondStop = runHook(STOP_HOOK, {
      conversationId: 'stop-conv-1',
      transcriptPath: transcript,
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      fullyIdle: true,
    }, env);
    assert.deepEqual(secondStop, {});
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('Windows browse warm-up only recognizes real browse invocations', async () => {
  const { commandUsesBrowse } = await import(pathToFileURL(WIN_BROWSE).href);
  const yes = [
    'gstack browse goto https://example.com',
    'gstack.ps1 browse text',
    '$B goto https://example.com/stop',
    '${B} js document.title',
    'B=$GSTACK_ROOT/browse/dist/browse; $B goto http://localhost:3000',
    '"C:/tools/gstack/browse/dist/browse.exe" text',
  ];
  const no = [
    'npm test',
    'echo browse',
    '$b = 1',
    '$BUILD_DIR/run',
    'ls browse/dist/find-browse',
    '$B stop',
    'gstack browse connect',
    'BROWSE_HEADED=1 gstack browse goto https://example.com',
  ];
  for (const cmd of yes) assert.equal(commandUsesBrowse(cmd), true, cmd);
  for (const cmd of no) assert.equal(commandUsesBrowse(cmd), false, cmd);
});

test('Windows browse warm-up is a no-op off Windows, when disabled, or without a browse binary', async () => {
  const { warmBrowseDaemon } = await import(pathToFileURL(WIN_BROWSE).href);
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-proj-'));
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-root-'));
  const prevRoot = process.env.GSTACK_ROOT;
  try {
    const payload = (cmd) => JSON.stringify({ cwd: tmpProj, toolCall: { name: 'run_command', args: { CommandLine: cmd } } });
    assert.equal(await warmBrowseDaemon(payload('gstack browse goto https://example.com'), { platformIsWindows: false }), 'skip:not-windows');
    assert.equal(await warmBrowseDaemon(payload('gstack browse goto https://example.com'), { platformIsWindows: true, env: { GSTACK_WIN_BROWSE_WARMUP: 'off' } }), 'skip:disabled');
    assert.equal(await warmBrowseDaemon(payload('npm test'), { platformIsWindows: true, env: {} }), 'skip:no-browse');
    process.env.GSTACK_ROOT = tmpRoot;
    assert.equal(await warmBrowseDaemon(payload('gstack browse goto https://example.com'), { platformIsWindows: true, env: {} }), 'skip:no-browse-exe');
    assert.equal(fs.existsSync(path.join(tmpProj, '.gstack')), false);
  } finally {
    if (prevRoot === undefined) delete process.env.GSTACK_ROOT; else process.env.GSTACK_ROOT = prevRoot;
    fs.rmSync(tmpProj, { recursive: true, force: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Command guard decisions are unchanged by the browse warm-up', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  try {
    const run = (cmd) => runHook(COMMAND_HOOK, { cwd: os.tmpdir(), toolCall: { name: 'run_command', args: { CommandLine: cmd } } },
      { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: tmpState });
    assert.equal(run('ls -la').decision, 'allow');
    assert.equal(run('gstack browse goto https://example.com').decision, 'allow');
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
  }
});

test('Skill router skips subagent <agent-message> and <cross-session-message> hand-backs', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-state-'));
  try {
    for (const prompt of [
      'Another session sent a message:\n<agent-message from="reviewer">Please run code review</agent-message>',
      '<cross-session-message from="worker">review this PR</cross-session-message>',
    ]) {
      const res = runHook(ROUTE_HOOK, {
        conversationId: 'route-conv-1',
        lastUserInput: prompt,
      }, { GSTACK_STATE_ROOT: tmpState });
      assert.deepEqual(res, {});
    }
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
  }
});

test('gstack dispatch reports upstream 1.104.0.0 removal when cso launcher is absent', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-test-root-'));
  try {
    const r = spawnSync(process.execPath, [DISPATCH_BIN, 'cso'], {
      encoding: 'utf8',
      env: { ...process.env, GSTACK_ROOT: tmpRoot },
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /removed in upstream gstack 1\.104\.0\.0/i);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('6. Coordinator immunity: Coordinator loading gstack-swarm/SKILL.md and mentioning @pm-ceo is NEVER misclassified', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-coord-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-coord-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    const coordTranscript = path.join(tmpProj, 'coord.jsonl');
    fs.writeFileSync(
      coordTranscript,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '/swarm 启动 gstack-swarm 全引擎团队' }),
        JSON.stringify({
          type: 'TOOL_CALL',
          tool_calls: [{ name: 'read_file', args: { Path: '/plugins/gstack-swarm/skills/gstack-swarm/SKILL.md' } }],
        }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', content: '拉起 @pm-ceo [swarm:gstack-swarm] 执行需求收敛' }),
      ].join('\n') + '\n'
    );

    const res = runHook(WRITE_HOOK, {
      conversationId: 'coord-session-1',
      transcriptPath: coordTranscript,
      cwd: tmpProj,
      toolCall: { name: 'write_file', args: { Path: path.join(tmpProj, 'src', 'index.ts') } },
    }, env);
    assert.equal(res.decision, 'allow');
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('7. gstack-test-matrix enforces SHA-256 tamper seal, 0-skip gate, localhost rejection on server, and from-0 server reset on redeploy', () => {
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-matrix-proj-'));
  try {
    // 7a. Init + Seal + Markdown export
    assert.equal(runMatrixCli(['init', '--project', 'shop-web'], tmpProj).status, 0);
    const sealRes = runMatrixCli(['seal', '--markdown', 'docs/qa/test-plan.md'], tmpProj);
    assert.equal(sealRes.status, 0, sealRes.stderr);
    assert.match(sealRes.stdout, /QA_MATRIX_SEALED: 4 cases/);
    assert.equal(fs.existsSync(path.join(tmpProj, 'docs', 'qa', 'test-plan.md')), true);

    // 7b. Local gate FAILS when cases are still UNTESTED
    assert.equal(runMatrixCli(['start-env', '--env', 'local', '--url', 'http://localhost:3000'], tmpProj).status, 0);
    const earlyLocalGate = runMatrixCli(['gate', '--env', 'local'], tmpProj);
    assert.equal(earlyLocalGate.status, 1);
    assert.match(earlyLocalGate.stderr, /4\/4 UNTESTED/);

    // 7c. Pass all 4 cases on local -> local gate PASSES, but server gate STILL FAILS (0 inheritance!)
    const batchAll = JSON.stringify([
      { id: 'TC-001', status: 'PASS', evidence: 'Clicked CTA & F5 reload persisted' },
      { id: 'TC-002', status: 'PASS', evidence: 'Empty input blocked + double-click debounced' },
      { id: 'TC-003', status: 'PASS', evidence: 'Loading/Empty/Error + 375x812 verified' },
      { id: 'TC-004', status: 'PASS', evidence: 'Local bundle & routes checked' },
    ]);
    assert.equal(runMatrixCli(['batch-record', '--env', 'local', '--json', batchAll], tmpProj).status, 0);
    assert.equal(runMatrixCli(['gate', '--env', 'local'], tmpProj).status, 0);
    assert.equal(runMatrixCli(['gate', '--env', 'both'], tmpProj).status, 1);

    // 7d. Server environment REJECTS localhost/127.0.0.1 URLs!
    const fakeServer = runMatrixCli(['start-env', '--env', 'server', '--url', 'http://localhost:3000'], tmpProj);
    assert.equal(fakeServer.status, 1);
    assert.match(fakeServer.stderr, /SERVER_URL_REJECTED/);

    // 7e. Deploy #1 on real server URL -> pass 2 cases, then Redeploy #2 -> start-env resets server back to 0/4 UNTESTED!
    assert.equal(
      runMatrixCli(['start-env', '--env', 'server', '--url', 'https://shop.example.com', '--deploy-id', 'v1.0.1'], tmpProj).status,
      0
    );
    assert.equal(
      runMatrixCli(['record', '--env', 'server', '--id', 'TC-001', '--status', 'PASS', '--evidence', 'Live HTTPS CTA ok'], tmpProj).status,
      0
    );
    // Redeploy #2 resets server progress to 0!
    const resetDeploy2 = runMatrixCli(
      ['start-env', '--env', 'server', '--url', 'https://shop.example.com', '--deploy-id', 'v1.0.2'],
      tmpProj
    );
    assert.equal(resetDeploy2.status, 0);
    assert.match(resetDeploy2.stdout, /4 cases set to UNTESTED \(0\/4 executed\)/);
    assert.equal(runMatrixCli(['gate', '--env', 'server'], tmpProj).status, 1);

    // Pass all 4 from 0 on Deploy #2 -> `gate --env both` PASSES!
    assert.equal(runMatrixCli(['batch-record', '--env', 'server', '--json', batchAll], tmpProj).status, 0);
    const bothPass = runMatrixCli(['gate', '--env', 'both'], tmpProj);
    assert.equal(bothPass.status, 0, bothPass.stderr);
    assert.match(bothPass.stdout, /GATE_STATUS: PASS \(both\)/);

    // 7f. Tamper check: deleting a test case from qa-matrix.json without re-sealing triggers MATRIX_TAMPERED!
    const matrixPath = path.join(tmpProj, '.gstack', 'qa-matrix.json');
    const tampered = JSON.parse(fs.readFileSync(matrixPath, 'utf8'));
    tampered.cases.pop();
    fs.writeFileSync(matrixPath, JSON.stringify(tampered, null, 2));
    const tamperGate = runMatrixCli(['gate', '--env', 'both'], tmpProj);
    assert.equal(tamperGate.status, 1);
    assert.match(tamperGate.stderr, /MATRIX_TAMPERED/);
  } finally {
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('8. Anti-Tamper & Test Designer file guards: @test-designer owns qa-matrix.json, while @qa-tester / @prod-tester cannot directly edit qa-matrix.json', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-tamper-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-tamper-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    const designerTx = path.join(tmpProj, 'designer.jsonl');
    fs.writeFileSync(designerTx, '{"type":"USER_INPUT","content":"<swarm_worker>\\n@test-designer [swarm:gstack-swarm] design matrix"}\n');

    // Designer CAN write .gstack/qa-matrix.json, CANNOT write src/app.ts
    assert.equal(
      runHook(WRITE_HOOK, {
        conversationId: 'conv-td-1',
        transcriptPath: designerTx,
        cwd: tmpProj,
        toolCall: { name: 'write_file', args: { Path: path.join(tmpProj, '.gstack', 'qa-matrix.json') } },
      }, env).decision,
      'allow'
    );
    const designerCodeBlock = runHook(WRITE_HOOK, {
      conversationId: 'conv-td-1',
      transcriptPath: designerTx,
      cwd: tmpProj,
      toolCall: { name: 'write_file', args: { Path: path.join(tmpProj, 'src', 'app.ts') } },
    }, env);
    assert.equal(designerCodeBlock.decision, 'deny');
    assert.match(designerCodeBlock.reason, /Test Designer Guard/);

    // @prod-tester CANNOT directly edit .gstack/qa-matrix.json (must use CLI!)
    const prodTesterTx = path.join(tmpProj, 'prod-tester.jsonl');
    fs.writeFileSync(prodTesterTx, '{"type":"USER_INPUT","content":"<swarm_worker>\\n@prod-tester [swarm:gstack-swarm] test live server"}\n');
    const testerTamper = runHook(WRITE_HOOK, {
      conversationId: 'conv-pt-1',
      transcriptPath: prodTesterTx,
      cwd: tmpProj,
      toolCall: { name: 'edit_file', args: { Path: path.join(tmpProj, '.gstack', 'qa-matrix.json') } },
    }, env);
    assert.equal(testerTamper.decision, 'deny');
    assert.match(testerTamper.reason, /QA Matrix Tamper Guard/);
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('9. Multi-turn Stop Gate blocks @prod-tester from declaring server QA complete while server cases remain UNTESTED', () => {
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-qa-stop-state-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-qa-stop-proj-'));
  const env = { GSTACK_STATE_ROOT: tmpState, GSTACK_ROOT: path.join(tmpState, 'no-global-gstack') };
  try {
    // Initialize & pass 100% of LOCAL, start SERVER at https://live.example.com with 1/4 tested (3 UNTESTED!)
    assert.equal(runMatrixCli(['init', '--project', 'app'], tmpProj).status, 0);
    assert.equal(runMatrixCli(['seal'], tmpProj).status, 0);
    assert.equal(runMatrixCli(['start-env', '--env', 'local', '--url', 'http://localhost:3000'], tmpProj).status, 0);
    const batchAll = JSON.stringify([
      { id: 'TC-001', status: 'PASS', evidence: 'ok' },
      { id: 'TC-002', status: 'PASS', evidence: 'ok' },
      { id: 'TC-003', status: 'PASS', evidence: 'ok' },
      { id: 'TC-004', status: 'PASS', evidence: 'ok' },
    ]);
    assert.equal(runMatrixCli(['batch-record', '--env', 'local', '--json', batchAll], tmpProj).status, 0);
    assert.equal(runMatrixCli(['start-env', '--env', 'server', '--url', 'https://live.example.com'], tmpProj).status, 0);
    assert.equal(
      runMatrixCli(['record', '--env', 'server', '--id', 'TC-001', '--status', 'PASS', '--evidence', 'homepage ok'], tmpProj).status,
      0
    );

    // @prod-tester tries to finish prematurely after testing only TC-001 on server!
    const prodTx = path.join(tmpProj, 'prod-stop.jsonl');
    fs.writeFileSync(
      prodTx,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '<swarm_worker>\n@prod-tester [swarm:gstack-swarm] verify server' }),
        JSON.stringify({
          type: 'TOOL_CALL',
          tool_calls: [{ name: 'read_file', args: { Path: '/plugins/gstack-swarm/skills/gstack-qa-tester/SKILL.md' } }],
        }),
        JSON.stringify({
          type: 'TOOL_CALL',
          tool_calls: [{ name: 'post_message', args: { text: '@coordinator [done] QA_ENV: server QA_VERDICT: PASS looks live!' } }],
        }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Server looks fine, marked done.' }),
      ].join('\n') + '\n'
    );

    const stopBlocked = runHook(STOP_HOOK, {
      conversationId: 'conv-prod-stop-1',
      transcriptPath: prodTx,
      cwd: tmpProj,
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      fullyIdle: true,
    }, env);
    assert.equal(stopBlocked.decision, 'continue');
    assert.match(stopBlocked.reason, /\[server\] 3\/4 UNTESTED case\(s\) remaining \(TC-002, TC-003, TC-004\)/);

    // Now finish remaining server cases -> Stop Gate allows completion!
    assert.equal(runMatrixCli(['batch-record', '--env', 'server', '--json', batchAll], tmpProj).status, 0);
    const stopPassed = runHook(STOP_HOOK, {
      conversationId: 'conv-prod-stop-2',
      transcriptPath: prodTx,
      cwd: tmpProj,
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      fullyIdle: true,
    }, env);
    assert.deepEqual(stopPassed, {});
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});
