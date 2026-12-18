# Source from the repo root (. scripts/dev-env.sh) to use the checkout-local toolchain.
# Vite+, Node, pnpm, their caches, downloaded binaries and dev state all stay inside this checkout.
root="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
tools="$root/.tools"
if [ ! -x "$tools/vite-plus/bin/vp" ] && [ ! -f "$tools/vite-plus/bin/vp.exe" ]; then
  echo "Missing $tools/vite-plus. Install Vite+ into .tools first (see AGENTS.md, Local toolchain)." >&2
  return 1 2>/dev/null || exit 1
fi
# Native Windows tools need Windows paths in variables that are not PATH.
if command -v cygpath >/dev/null 2>&1; then native() { cygpath -w "$1"; }; else native() { printf '%s' "$1"; }; fi
export VP_HOME="$(native "$tools/vite-plus")"
export PATH="$tools/vite-plus/bin:$PATH:$tools/vite-plus/fallback-bin"
export pnpm_config_store_dir="$(native "$tools/pnpm-store")"
export pnpm_config_cache_dir="$(native "$tools/pnpm-cache")"
export pnpm_config_state_dir="$(native "$tools/pnpm-state")"
export ELECTRON_CACHE="$(native "$tools/electron-cache")"
export electron_config_cache="$ELECTRON_CACHE"
export PLAYWRIGHT_BROWSERS_PATH="$(native "$tools/playwright")"
export T3CODE_HOME="$(native "$root/.t3")"
unset -f native
hash -r 2>/dev/null || true
