#!/usr/bin/env pwsh
<#
.SYNOPSIS
  One-command Windows installer for Antigravity GStack Swarm (Full Runtime Edition) — Antigravity and/or Claude Code.
  Clones garrytan/gstack at the pinned version (runtime/GSTACK_VERSION), installs Bun & jq if missing, compiles native
  binaries + upstream skills with the 9-specialist Review Army unlocked, then deploys:
    - agy:    the global Antigravity plugin & enforced hooks (~/.gemini/config/plugins/gstack-swarm)
    - claude: gstack-<name> skills + gstack-<role> agents in ~/.claude, and the Claude Code hooks plugin
  Both hosts share one runtime (~/.gemini/gstack). Runs the test suite and `gstack doctor` at the end.
.PARAMETER Target
  agy | claude | both (default). Claude is skipped with a warning when Claude Code is not installed.
.PARAMETER GstackRef
  gstack tag/branch to install. Default: runtime/GSTACK_VERSION. "latest" follows upstream main.
.PARAMETER SkipRuntime
  Reuse the existing ~/.gemini/gstack as it is (no clone, pull or build); only refresh the shims and deploy the hosts.
#>
param(
  [ValidateSet('agy', 'claude', 'both')]
  [string]$Target = 'both',
  [string]$GstackRef = '',
  [string]$GstackRepoUrl = "https://github.com/garrytan/gstack.git",
  [switch]$SkipRuntime,
  [switch]$SkipBrowserDownload
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$GstackDest = Join-Path $HomeDir ".gemini\gstack"
$PluginDest = Join-Path $HomeDir ".gemini\config\plugins\gstack-swarm"
$DoAgy = $Target -in @('agy', 'both')
$DoClaude = $Target -in @('claude', 'both')
if (-not $GstackRef) {
  $pin = Join-Path $RepoRoot "runtime\GSTACK_VERSION"
  $GstackRef = if (Test-Path $pin) { (Get-Content -Raw $pin).Trim() } else { 'latest' }
}

Write-Host "==> [1/7] Checking Windows prerequisites (Node.js, Git Bash, Bun, jq)... target=$Target gstack=$GstackRef" -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js (>= 20) is required. Install from https://nodejs.org/"
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git for Windows (with Git Bash) is required. Install from https://git-scm.com/"
}

$GitExe = (Get-Command git).Source
$GitRoot = Split-Path -Parent (Split-Path -Parent $GitExe)
$GitBash = Join-Path $GitRoot "bin\bash.exe"
if (-not (Test-Path $GitBash)) {
  foreach ($cand in @("C:\Program Files\Git\bin\bash.exe", "D:\Program Files\Git\bin\bash.exe")) {
    if (Test-Path $cand) { $GitBash = $cand; break }
  }
}
if (-not (Test-Path $GitBash)) {
  throw "Could not find Git Bash (bash.exe). Ensure Git for Windows is installed."
}
Write-Host "    Found Git Bash: $GitBash"

$NpmPrefix = (npm config get prefix).Trim()
$env:PATH = "$NpmPrefix;$HomeDir\.bun\bin;$env:PATH"
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  Write-Host "    Installing Bun via npm..."
  npm install -g bun
}
Write-Host "    Bun version: $(bun --version)"
$msysRoot = "/" + ($GstackDest.Substring(0,1).ToLower()) + ($GstackDest.Substring(2) -replace '\\','/')
$msysNpm  = "/" + ($NpmPrefix.Substring(0,1).ToLower()) + ($NpmPrefix.Substring(2) -replace '\\','/')

if ($SkipRuntime) {
  Write-Host "==> [2/7] -SkipRuntime: reusing $GstackDest as it is." -ForegroundColor Cyan
  if (-not (Test-Path (Join-Path $GstackDest "SKILL.md"))) { throw "-SkipRuntime given but no gstack runtime at $GstackDest" }
} else {
  Write-Host "==> [2/7] Cloning or updating garrytan/gstack ($GstackRef) in $GstackDest..." -ForegroundColor Cyan
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $GstackDest) | Out-Null
  if (Test-Path (Join-Path $GstackDest ".git")) {
    # Reset installer-managed tracked files so upstream edits never block the update.
    $managedPaths = @("hosts/agy.ts", "lib/diagram-render/dist") | Where-Object { Test-Path (Join-Path $GstackDest $_) }
    if ($managedPaths.Count -gt 0) {
      git -C $GstackDest checkout -- @managedPaths
    }
    if ($GstackRef -eq 'latest') {
      git -C $GstackDest checkout -q main 2>$null
      git -C $GstackDest pull --ff-only
      if ($LASTEXITCODE -ne 0) { throw "git pull --ff-only failed in $GstackDest" }
    } else {
      $want = git -C $GstackDest rev-parse -q --verify "$GstackRef^{commit}" 2>$null
      $head = git -C $GstackDest rev-parse HEAD
      if (-not $want -or $want -ne $head) {
        git -C $GstackDest fetch --depth 1 origin "refs/tags/${GstackRef}:refs/tags/${GstackRef}" 2>$null
        if ($LASTEXITCODE -ne 0) { git -C $GstackDest fetch --depth 1 origin $GstackRef; $want = 'FETCH_HEAD' } else { $want = $GstackRef }
        if ($LASTEXITCODE -ne 0) { throw "could not fetch gstack $GstackRef" }
        git -C $GstackDest checkout -q --detach $want
        if ($LASTEXITCODE -ne 0) { throw "git checkout $GstackRef failed in $GstackDest" }
      } else {
        Write-Host "    already at $GstackRef"
      }
    }
  } else {
    if (Test-Path $GstackDest) { Remove-Item -Recurse -Force $GstackDest }
    if ($GstackRef -eq 'latest') { git clone --depth 1 $GstackRepoUrl $GstackDest }
    else { git clone --depth 1 --branch $GstackRef $GstackRepoUrl $GstackDest }
    if ($LASTEXITCODE -ne 0) { throw "git clone failed for $GstackRepoUrl ($GstackRef)" }
  }
}

Write-Host "==> [3/7] Injecting Antigravity Full-Tier Host, Swarm Lock Engine & Windows Shims..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path (Join-Path $GstackDest "bin-shim") | Out-Null
Copy-Item -Force (Join-Path $RepoRoot "runtime\hosts\agy.ts") (Join-Path $GstackDest "hosts\agy.ts")
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin\gstack-swarm-lock.mjs") (Join-Path $GstackDest "bin\gstack-swarm-lock.mjs")
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin\gstack-test-matrix.mjs") (Join-Path $GstackDest "bin\gstack-test-matrix.mjs")
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin\gstack-dispatch.mjs") (Join-Path $GstackDest "bin\gstack-dispatch.mjs")
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin-shim\bun") (Join-Path $GstackDest "bin-shim\bun")

# Global `gstack` launchers on PATH (npm global prefix): PowerShell, CMD, and POSIX for Git Bash
# (Claude Code's Bash tool and otto's `ssh device-bash` run Git Bash, which does not run .cmd files).
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin\gstack.ps1") (Join-Path $NpmPrefix "gstack.ps1")
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin\gstack.cmd") (Join-Path $NpmPrefix "gstack.cmd")
$posixShim = (Get-Content -Raw (Join-Path $RepoRoot "runtime\bin\gstack.sh")) -replace "`r`n", "`n"
[System.IO.File]::WriteAllText((Join-Path $NpmPrefix "gstack"), $posixShim, (New-Object System.Text.UTF8Encoding($false)))

# Ensure jq.exe is available in bin-shim if not already on PATH
if (-not (Get-Command jq -ErrorAction SilentlyContinue)) {
  $jqDest = Join-Path $GstackDest "bin-shim\jq.exe"
  if (-not (Test-Path $jqDest)) {
    Write-Host "    Downloading jq-1.7.1 for Git Bash JSON pipelines..."
    Invoke-WebRequest -Uri "https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-windows-amd64.exe" -OutFile $jqDest
  }
}

# Shim real python3 if python.exe exists (avoids Microsoft Store python3 stub in Git Bash)
$realPy = (Get-Command python -ErrorAction SilentlyContinue)?.Source
if ($realPy -and ($realPy -notmatch "WindowsApps")) {
  $msysPy = "/" + ($realPy.Substring(0,1).ToLower()) + ($realPy.Substring(2) -replace '\\','/')
  Set-Content -Path (Join-Path $GstackDest "bin-shim\python3") -Value "#!/usr/bin/env bash`nexec `"$msysPy`" `"`$@`"`n" -NoNewline
}

if ($SkipRuntime) {
  Write-Host "==> [4/7] -SkipRuntime: skipping dependency install and native build." -ForegroundColor Cyan
} else {
  Write-Host "==> [4/7] Installing gstack dependencies & compiling native binaries + upstream skills..." -ForegroundColor Cyan
  Push-Location $GstackDest
  try {
    bun install
    $env:GSTACK_GIT_BASH = $GitBash
    $env:GSTACK_SETUP_RUNNING = "1"

    & $GitBash -lc "
      set -e
      export PATH='$msysRoot/bin-shim:${msysNpm}:$msysRoot/bin:'`$PATH
      cd '$msysRoot'
      # Clean up retired /cso native helper leftovers removed in upstream gstack 1.104.0.0.
      rm -rf bin/gstack-cso-launcher bin/gstack-cso-launcher.exe \
        bin/gstack-cso-core bin/gstack-cso-core.exe \
        bin/gstack-cso-watchdog bin/gstack-cso-watchdog.exe \
        bin/.gstack-cso-generation bin/.gstack-cso-generation.lock \
        bin/.gstack-cso-build-result bin/.gstack-cso-build.log \
        bin/.gstack-cso-build.lock bin/.gstack-cso-evaluation \
        bin/.gstack-cso-stage.* \
        lib/cso/images/gstack-cso-verifier lib/cso/images/gstack-cso-preparation 2>/dev/null || true
      rmdir lib/cso/images lib/cso 2>/dev/null || true
      echo 'agy' > .gstack-installed-hosts
      bash scripts/build.sh
      bun run build:diagram-render
    "
    if ($LASTEXITCODE -ne 0) { throw "gstack native build failed" }
    if (-not $SkipBrowserDownload) {
      # npx evaluates gstack's package.json overrides and fails with EOVERRIDE on Windows npm.
      node node_modules/playwright/cli.js install chromium
    }
  } finally {
    Pop-Location
  }
}

if ($DoAgy) {
  Write-Host "==> [5/7] Deploying global Antigravity plugin to $PluginDest..." -ForegroundColor Cyan
  Push-Location $GstackDest
  try {
    bun --no-env-file --config=NUL scripts/gen-skill-docs.ts --host agy
    if ($LASTEXITCODE -ne 0) { throw "gen-skill-docs.ts failed" }
  } finally {
    Pop-Location
  }
  if (Test-Path $PluginDest) { Remove-Item -Recurse -Force $PluginDest }
  Copy-Item -Recurse -Force (Join-Path $RepoRoot "plugin") $PluginDest

  $PluginSkillsDir = Join-Path $PluginDest "skills"
  Get-ChildItem (Join-Path $GstackDest ".agy\skills") -Directory | ForEach-Object {
    $skillName = $_.Name
    $dst = Join-Path $PluginSkillsDir $skillName
    if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
    Copy-Item -Recurse -Force $_.FullName $dst

    $baseName = $skillName -replace '^gstack-', ''
    $srcSkill = Join-Path $GstackDest $baseName
    if (Test-Path $srcSkill) {
      foreach ($sub in @("references", "templates", "specialists", "sections")) {
        $srcSub = Join-Path $srcSkill $sub
        if (Test-Path $srcSub) {
          $dstSub = Join-Path $dst $sub
          New-Item -ItemType Directory -Force -Path $dstSub | Out-Null
          Get-ChildItem $srcSub -File | Where-Object { $_.Extension -ne ".tmpl" } | ForEach-Object {
            $f = Join-Path $dstSub $_.Name
            if (-not (Test-Path $f)) { Copy-Item -Force $_.FullName $f }
          }
        }
      }
    }
    Set-Content -Path (Join-Path $dst ".gstack-owned") -Value "gstack-swarm" -NoNewline
  }

  # Register in ~/.gstack/installs.tsv
  $msysPluginSkills = "/" + ($PluginSkillsDir.Substring(0,1).ToLower()) + ($PluginSkillsDir.Substring(2) -replace '\\','/')
  & $GitBash -lc "
    set -e
    cd '$msysRoot'
    . bin/gstack-state-root.sh
    . bin/gstack-install-registry.sh
    gstack_state_root_select
    GSTACK_STATE_ROOT=`"`$_gstack_sr_root`"
    VER=`"`$(tr -d '\r\n' < VERSION)`"
    gstack_install_registry_upsert 'agy' 'global' '-' '$msysPluginSkills' '$msysRoot' '$msysRoot' `"`$VER`" 'true' 'committed'
  "
} else {
  Write-Host "==> [5/7] Antigravity: skipped (target=$Target)." -ForegroundColor Cyan
}

if ($DoClaude) {
  Write-Host "==> [6/7] Deploying Claude Code skills, role agents and hooks plugin..." -ForegroundColor Cyan
  if ((Get-Command claude -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $HomeDir ".claude"))) {
    node (Join-Path $RepoRoot "scripts\install-claude.mjs") --gstack-root $GstackDest
    if ($LASTEXITCODE -eq 3) { Write-Warning "Some same-named skills/agents were left alone (see above)." }
    elseif ($LASTEXITCODE -ne 0) { throw "Claude Code deployment failed" }
  } else {
    Write-Warning "Claude Code not found (no claude command, no ~/.claude): skipped."
  }
} else {
  Write-Host "==> [6/7] Claude Code: skipped (target=$Target)." -ForegroundColor Cyan
}

Write-Host "==> [7/7] Running verification tests & gstack doctor..." -ForegroundColor Cyan
Push-Location $RepoRoot
try {
  node --test tests/*.test.mjs
} finally {
  Pop-Location
}
& (Join-Path $NpmPrefix "gstack.ps1") doctor
$parts = @()
if ($DoAgy) { $parts += "Antigravity: $((Get-ChildItem (Join-Path $PluginDest 'skills') -Directory).Count) skills" }
if ($DoClaude -and (Test-Path (Join-Path $HomeDir ".claude\skills"))) {
  $owned = (Get-ChildItem (Join-Path $HomeDir ".claude\skills") -Directory | Where-Object { Test-Path (Join-Path $_.FullName ".gstack-swarm-owned") }).Count
  $parts += "Claude Code: $owned skills + role agents + hooks plugin"
}
Write-Host "`nSUCCESS! GStack Swarm ($($parts -join '; ')) is live on one shared runtime ($GstackDest)." -ForegroundColor Green
