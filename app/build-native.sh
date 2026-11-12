#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd .. && pwd -W)
LLVM_BIN=$(cd ../tools/llvm/bin && pwd)
export PATH="$USERPROFILE/.cargo/bin:$LLVM_BIN:$PATH"
export INCLUDE="$ROOT\\.xwin-cache\\xwin\\crt\\include;$ROOT\\.xwin-cache\\xwin\\sdk\\include\\ucrt;$ROOT\\.xwin-cache\\xwin\\sdk\\include\\um;$ROOT\\.xwin-cache\\xwin\\sdk\\include\\shared;$ROOT\\.xwin-cache\\xwin\\sdk\\include\\winrt;$ROOT\\.xwin-cache\\xwin\\sdk\\include\\cppwinrt"
export LIB="$ROOT\\.xwin-cache\\xwin\\crt\\lib\\x86_64;$ROOT\\.xwin-cache\\xwin\\sdk\\lib\\ucrt\\x86_64;$ROOT\\.xwin-cache\\xwin\\sdk\\lib\\um\\x86_64"
export CC=clang-cl
export CXX=clang-cl
export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER=lld-link
if [[ "${1:-}" == "--test" ]]; then
  cd src-tauri
  export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=/MANIFEST:EMBED -C link-arg=/MANIFESTINPUT:$(pwd -W)\\test.manifest"
  cargo test --lib
else
  npm run build
  if [[ "${1:-}" == "--installer" ]]; then
    cargo tauri build --bundles nsis
  elif [[ "${1:-}" == "--diagnostic" ]]; then
    cargo tauri build --no-bundle --config src-tauri/tauri.diagnostic.conf.json
  else
    cargo tauri build --no-bundle
  fi
fi
