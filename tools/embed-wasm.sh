#!/usr/bin/env sh
# One-time: turn the sql.js .wasm into a classic script so it loads on file:// without fetch().
# Usage: tools/embed-wasm.sh vendor/sql-wasm.wasm
set -eu
printf 'window.SQL_WASM_B64="%s";\n' "$(base64 -w0 "$1")" > vendor/sql-wasm.wasm.b64.js
