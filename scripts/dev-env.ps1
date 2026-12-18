# Dot-source from the repo root (. .\scripts\dev-env.ps1) to use the checkout-local toolchain.
# Vite+, Node, pnpm, their caches, downloaded binaries and dev state all stay inside this checkout.
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root '.tools'
$vpEnv = Join-Path $tools 'vite-plus\env.ps1'
if (-not (Test-Path -LiteralPath $vpEnv)) {
  Write-Error "Missing $vpEnv. Install Vite+ into .tools first (see AGENTS.md, Local toolchain)."
  return
}
. $vpEnv
$env:pnpm_config_store_dir = Join-Path $tools 'pnpm-store'
$env:pnpm_config_cache_dir = Join-Path $tools 'pnpm-cache'
$env:pnpm_config_state_dir = Join-Path $tools 'pnpm-state'
$env:ELECTRON_CACHE = Join-Path $tools 'electron-cache'
$env:electron_config_cache = $env:ELECTRON_CACHE
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $tools 'playwright'
$env:T3CODE_HOME = Join-Path $root '.t3'
