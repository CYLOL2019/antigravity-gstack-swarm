#!/usr/bin/env pwsh
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$PluginDest = Join-Path $HomeDir ".gemini\config\plugins\gstack-swarm"
$GstackDest = Join-Path $HomeDir ".gemini\gstack"
$NpmPrefix = (npm config get prefix).Trim()

# Claude Code side first (it only removes what gstack-swarm installed: marked skills, listed agents, its plugin).
node (Join-Path $RepoRoot "scripts\install-claude.mjs") --uninstall
if (Test-Path $PluginDest) { Remove-Item -Recurse -Force $PluginDest; Write-Host "Removed $PluginDest" }
if (Test-Path $GstackDest) { Remove-Item -Recurse -Force $GstackDest; Write-Host "Removed $GstackDest" }
foreach ($f in @("gstack.ps1", "gstack.cmd", "gstack")) {
  $p = Join-Path $NpmPrefix $f
  if (Test-Path $p) { Remove-Item -Force $p; Write-Host "Removed $p" }
}
Write-Host "Uninstalled Antigravity GStack Swarm cleanly (Antigravity + Claude Code)." -ForegroundColor Green
