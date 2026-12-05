#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook for otto / CC Desk Tunnel (Claude Code runs on a server and changes the project
 * on your computers through `ssh device-… <<'SH' … SH`, so the Write/Edit file hook never sees those writes).
 *
 * For gstack-swarm roles only (hook input `agent_type` = `gstack-<role>`): every command that reaches a device
 * must hand its script to that device's sandbox, in exactly this shape:
 *
 *   ssh device-zsh <<'SH'
 *   exec gstack swarm-run --role <role> <<'ROLE'
 *   …the role's commands…
 *   ROLE
 *   SH
 *
 * The device (`gstack-swarm-lock.mjs run`) then enforces the role's file boundary with a macOS sandbox, or audits
 * it from `git status` elsewhere. This hook only checks the shape and that `--role` is the caller's own role, so
 * nothing can run on the device outside the wrapper. It only ever answers `deny` (silence = no opinion) and never
 * rewrites the command: auto mode reviews the command Claude wrote, and would reject a rewritten one.
 * Write / Edit / NotebookEdit from a role are denied too (outside the temp folder): on otto they would land on the server,
 * where the project is not, and could reach the hook files and settings themselves.
 * Main session and other agents: silent. Off switch: environment only (GSTACK_OTTO_GUARD=off on the Claude Code process),
 * never a file a role could edit.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorText, preToolUse, readStdin } from './hook-io.mjs';

export function roleOf(agentType) {
  if (typeof agentType !== 'string') return null;
  const m = /^gstack-([a-z0-9][a-z0-9_-]{1,40})$/i.exec(agentType.trim());
  return m ? m[1].toLowerCase() : null;
}

const HOST = 'device(?:-[A-Za-z0-9._-]+)?';
const DELIM = "'([A-Za-z_][A-Za-z0-9_]*)'";
const OUTER_RE = new RegExp(`^[ \\t]*ssh(?:[ \\t]+-T)?[ \\t]+(${HOST})[ \\t]+<<[ \\t]*${DELIM}[ \\t]*$`);
const INNER_RE = new RegExp(
  `^[ \\t]*exec[ \\t]+(?:gstack[ \\t]+swarm-run|node[ \\t]+~/\\.gemini/gstack/bin/gstack-swarm-lock\\.mjs[ \\t]+run)`
  + `[ \\t]+--role[ \\t]+([a-z0-9][a-z0-9_-]*)[ \\t]+<<[ \\t]*${DELIM}[ \\t]*$`);
const SCP_SRC_RE = new RegExp(`^${HOST}:[A-Za-z0-9._/~@%+=,-]+$`);
/** A command word that can reach a device. */
const DEVICE_WORD = /(^|[\s;&|(`"'])(ssh|scp|sftp|rsync)(?=[\s"';&|)]|$)/m;
// Control characters other than tab and newline (a CR would make the shell and this check disagree on lines).
const CONTROL_RE = new RegExp(`[\\x00-\\x08\\x0b-\\x1f\\x7f${String.fromCharCode(0x2028, 0x2029)}]`);
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export function template(role) {
  return [
    "ssh device-zsh <<'SH'",
    `exec gstack swarm-run --role ${role} <<'ROLE'`,
    "cd -- '<项目根>'",
    '<你的命令>',
    'ROLE',
    'SH',
  ].join('\n');
}

function reason(role, why) {
  return `[gstack-swarm otto] 已拦下：岗位 ${role} 在用户电脑上执行的命令，必须整条写成下面这样`
    + '（换成你的项目根和命令；主机用会话说明里的 device-zsh、device-<名字>-zsh 或 Windows 的 device-<名字>-bash）：\n\n'
    + `${template(role)}\n\n`
    + `Windows 的 Git Bash 里找不到 gstack 时，第二行换成：exec node ~/.gemini/gstack/bin/gstack-swarm-lock.mjs run --role ${role} <<'ROLE'\n`
    + `这次不合格的地方：${why}。不要换别的写法绕开；做不到就停下，把情况交回总控。`;
}

/** Splits one command line into words (single/double quotes, no expansion); null when it has shell operators. */
function words(line) {
  const out = [];
  let cur = '';
  let quote = '';
  let any = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = '';
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (any) { out.push(cur); cur = ''; any = false; } continue; }
    if (/[;&|<>$`(){}\\]/.test(ch)) return null;
    cur += ch;
    any = true;
  }
  if (quote) return null;
  if (any) out.push(cur);
  return out;
}

/** `scp device…:<path> /tmp/<file>` copies off a device and is fine; a copy ONTO a device bypasses the sandbox. */
function checkScp(line, role) {
  const w = words(line);
  if (!w || w[0] !== 'scp') return reason(role, '一行里有 ssh/scp/sftp/rsync，但不是上面的写法');
  const flags = w.slice(1).filter(a => a.startsWith('-'));
  if (flags.some(a => !/^-[qr3p]+$/.test(a))) {
    return reason(role, 'scp 只许 -q/-r/-3/-p（-O 走老协议，会让电脑上的 shell 执行路径里的命令）');
  }
  const pos = w.slice(1).filter(a => !a.startsWith('-'));
  if (pos.length !== 2) return reason(role, 'scp 只能是「scp device…:<文件> /tmp/<文件>」');
  const [src, dst] = pos;
  if (!SCP_SRC_RE.test(src)) return reason(role, 'scp 的来源必须是 device…:<路径>，路径只用字母、数字和 ._/~@%+=,- 这些字符');
  if (/^[^/]*:/.test(dst)) return reason(role, 'scp 往电脑上拷文件会绕过沙箱，改在包装里写文件');
  return null;
}

/** Role file writes on the server: only inside the temp folder. null = fine. */
export function checkRoleFileWrite(filePath, role) {
  if (typeof filePath !== 'string' || !filePath) return null;
  const abs = path.resolve(filePath);
  const tmpRoots = [...new Set([os.tmpdir(), '/tmp'].map(t => { try { return fs.realpathSync(t); } catch { return t; } }))];
  let real = abs;
  try { real = path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch { /* parent missing */ }
  if (tmpRoots.some(t => real.startsWith(t + path.sep))) return null;
  return `[gstack-swarm otto] 已拦下：岗位 ${role} 不在服务器上写文件（${filePath}）。otto 的项目在用户电脑上，改动要写进 `
    + `exec gstack swarm-run --role ${role} 的包装里，在电脑上做；临时文件只能放 ${os.tmpdir()}。`;
}

/** null = acceptable (stay silent); otherwise the deny reason. */
export function checkRoleCommand(command, role) {
  if (typeof command !== 'string' || !DEVICE_WORD.test(command)) return null;
  if (CONTROL_RE.test(command)) return reason(role, '命令里有回车（\\r）或其他控制字符');
  const lines = command.replace(/\n+$/, '').split('\n');
  if (lines.length === 1) return checkScp(lines[0], role);

  const m0 = OUTER_RE.exec(lines[0]);
  if (!m0) return reason(role, "第一行必须正好是 ssh <主机> <<'定界符'（定界符带单引号；不许 <<-、别的参数或同一行再接命令）");
  const [, host, d1] = m0;
  if (/-(pwsh|powershell|cmd)$/i.test(host)) return reason(role, `${host} 是 PowerShell 主机，沙箱包装要用同一台电脑的 -bash 主机`);
  if (!/-(zsh|bash|sh)$/.test(host)) return reason(role, `${host} 不是 shell 主机，用 device-zsh 或 device-<名字>-zsh / -bash`);
  const n = lines.length;
  if (lines[n - 1] !== d1 || lines.slice(1).filter(l => l === d1).length !== 1) {
    return reason(role, `外层定界符 ${d1} 必须只出现一次，而且是最后一行`);
  }
  if (n < 4) return reason(role, '缺少沙箱包装那一层');
  const m1 = INNER_RE.exec(lines[1]);
  if (!m1) return reason(role, `第二行必须正好是 exec gstack swarm-run --role ${role} <<'定界符'`);
  const [, r, d2] = m1;
  if (r !== role) return reason(role, `--role 写的是 ${r}，只能写你自己的岗位 ${role}`);
  if (d2 === d1) return reason(role, '内外两层的定界符不能一样');
  if (lines[n - 2] !== d2 || lines.slice(2).filter(l => l === d2).length !== 1) {
    return reason(role, `内层定界符 ${d2} 必须只出现一次，而且是倒数第二行（包装之后不能再有命令）`);
  }
  return null;
}

// Node runs the entry module from its real path, so compare real paths (the hooks folder may sit behind a symlink).
let isMain = false;
try { isMain = Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { isMain = false; }
if (isMain) {
  const raw = await readStdin();
  let payload = null;
  try { payload = JSON.parse(raw || '{}'); } catch { payload = null; }
  const role = roleOf(payload?.agent_type);
  const off = ['off', '0', 'false', 'no'].includes(String(process.env.GSTACK_OTTO_GUARD || '').trim().toLowerCase());
  if (role && !off) {
    try {
      const why = FILE_TOOLS.has(payload?.tool_name)
        ? checkRoleFileWrite(payload?.tool_input?.file_path || payload?.tool_input?.notebook_path, role)
        : checkRoleCommand(payload?.tool_input?.command, role);
      if (why) preToolUse('deny', why);
    } catch (err) {
      preToolUse('deny', `[gstack-swarm otto] 检查命令时出错，按拒绝处理：${errorText(err)}`);
    }
  }
}
