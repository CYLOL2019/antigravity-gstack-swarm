// install-claude-skills.mjs: one shared runtime, gstack-<name> skills, safe ownership, deterministic output.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const mod = await import(pathToFileURL(path.join(REPO_ROOT, 'scripts', 'install-claude-skills.mjs')).href);

function fakeRuntime() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-skills-test-'));
  const root = path.join(base, 'gstack');
  const home = path.join(base, 'claude');
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  w('SKILL.md', '---\nname: gstack\ndescription: router\n---\nRun ~/.claude/skills/gstack/bin/x\n');
  w('review/SKILL.md', '---\nname: review\ndescription: "review (gstack)"\nhooks:\n  PreToolUse:\n    - command: \'bash "$HOME/.claude/skills/gstack/careful/bin/check-careful.sh"\'\n---\r\nRead `~/.claude/skills/gstack/review/sections/a.md`; vendored: .claude/skills/gstack/bin; ${HOME}/.claude/skills/gstack/lib\r\nkeep ~/.claude/skills/gstack-upgrade as is\n');
  w('review/sections/a.md', 'section ~/.claude/skills/gstack/bin/y\n');
  w('review/sections/a.md.tmpl', 'template');
  w('review/checklist.md', 'checklist');
  w('review/src/huge.bin', 'not copied');
  w('claude-code/SKILL.md', '---\nname: claude-code\n---\n');
  w('gstack-upgrade/SKILL.md', '---\nname: gstack-upgrade\n---\n');
  w('node_modules/x/SKILL.md', '---\nname: x\n---\n');
  w('notaskill/readme.md', 'x');
  return { base, root, home, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('Claude skills: gstack-<name> dirs, runtime paths point at the shared runtime, LF only', () => {
  const rt = fakeRuntime();
  try {
    const r = mod.installSkills({ gstackRoot: rt.root, claudeHome: rt.home, repoRoot: REPO_ROOT });
    const skills = fs.readdirSync(path.join(rt.home, 'skills')).sort();
    for (const want of ['gstack', 'gstack-review', 'gstack-upgrade', 'gstack-swarm', 'gstack-investigate']) assert.ok(skills.includes(want), want);
    for (const never of ['gstack-claude-code', 'gstack-node_modules', 'gstack-notaskill', 'gstack-gstack-upgrade']) assert.ok(!skills.includes(never), never);
    const review = fs.readFileSync(path.join(rt.home, 'skills', 'gstack-review', 'SKILL.md'), 'utf8');
    assert.match(review, /^---\nname: gstack-review\n/);
    assert.ok(!review.includes('\r'));
    assert.ok(review.includes('$HOME/.gemini/gstack/careful/bin/check-careful.sh'));
    assert.ok(review.includes('~/.gemini/gstack/review/sections/a.md'));
    assert.ok(review.includes('${HOME}/.gemini/gstack/lib'));
    assert.ok(review.includes(' .claude/skills/gstack/bin'), 'relative vendored path untouched');
    assert.ok(review.includes('~/.claude/skills/gstack-upgrade'), 'prefixed skill names untouched');
    assert.equal(fs.readFileSync(path.join(rt.home, 'skills', 'gstack-review', 'sections', 'a.md'), 'utf8'), 'section ~/.gemini/gstack/bin/y\n');
    assert.ok(fs.existsSync(path.join(rt.home, 'skills', 'gstack-review', 'checklist.md')));
    assert.ok(!fs.existsSync(path.join(rt.home, 'skills', 'gstack-review', 'sections', 'a.md.tmpl')));
    assert.ok(!fs.existsSync(path.join(rt.home, 'skills', 'gstack-review', 'src')));
    assert.match(fs.readFileSync(path.join(rt.home, 'skills', 'gstack', 'SKILL.md'), 'utf8'), /^---\nname: gstack\n/);
    assert.ok(fs.existsSync(path.join(rt.home, 'skills', 'gstack-review', mod.MARKER)));
    // Second run changes nothing.
    const again = mod.installSkills({ gstackRoot: rt.root, claudeHome: rt.home, repoRoot: REPO_ROOT });
    assert.equal(again.installed.length, 0);
    assert.equal(again.unchanged.length, r.installed.length);
  } finally { rt.cleanup(); }
});

test('Claude skills: never overwrite a same-named skill or agent we do not own; prune only our leftovers', () => {
  const rt = fakeRuntime();
  try {
    const foreign = path.join(rt.home, 'skills', 'gstack-review');
    fs.mkdirSync(foreign, { recursive: true });
    fs.writeFileSync(path.join(foreign, 'SKILL.md'), 'mine');
    const stale = path.join(rt.home, 'skills', 'gstack-retired');
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, mod.MARKER), 'gstack-swarm\n');
    const userSkill = path.join(rt.home, 'skills', 'my-own');
    fs.mkdirSync(userSkill, { recursive: true });

    const r = mod.installSkills({ gstackRoot: rt.root, claudeHome: rt.home, repoRoot: REPO_ROOT });
    assert.deepEqual(r.skippedForeign, ['gstack-review']);
    assert.equal(fs.readFileSync(path.join(foreign, 'SKILL.md'), 'utf8'), 'mine');
    assert.deepEqual(r.pruned, ['gstack-retired']);
    assert.ok(!fs.existsSync(stale));
    assert.ok(fs.existsSync(userSkill));

    fs.mkdirSync(path.join(rt.home, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(rt.home, 'agents', 'gstack-qa-lead.md'), 'my own qa agent');
    const a = mod.installAgents({ claudeHome: rt.home, repoRoot: REPO_ROOT });
    assert.deepEqual(a.skippedForeign, ['gstack-qa-lead.md']);
    assert.equal(fs.readFileSync(path.join(rt.home, 'agents', 'gstack-qa-lead.md'), 'utf8'), 'my own qa agent');
    assert.ok(a.installed.includes('gstack-pm-ceo.md'));
    const manifest = JSON.parse(fs.readFileSync(path.join(rt.home, 'agents', mod.AGENTS_MANIFEST), 'utf8'));
    assert.ok(!manifest.includes('gstack-qa-lead.md'));
  } finally { rt.cleanup(); }
});

test('Claude role agents and swarm skill agree: every role in the skill has a gstack-<role> agent', () => {
  const skill = fs.readFileSync(path.join(REPO_ROOT, 'claude', 'skills', 'gstack-swarm', 'SKILL.md'), 'utf8');
  const roles = [...skill.matchAll(/\| `([a-z-]+)`(?: \/ `([a-z-]+)`)? \| `gstack-/g)].flatMap(m => [m[1], m[2]]).filter(Boolean);
  assert.ok(roles.length >= 9, roles.join(','));
  for (const role of roles) {
    const p = path.join(REPO_ROOT, 'claude', 'agents', `gstack-${role}.md`);
    assert.ok(fs.existsSync(p), p);
    assert.match(fs.readFileSync(p, 'utf8'), new RegExp(`^---\\nname: gstack-${role}\\n`));
  }
});
