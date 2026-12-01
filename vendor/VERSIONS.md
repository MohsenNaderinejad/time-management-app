# Vendored libraries

| Library | Version | Source | Files |
|---|---|---|---|
| sql.js | 1.10.3 | https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/ | `sql-wasm.js`, `sql-wasm.wasm.b64.js` |

- `sql-wasm.wasm` sha256: `d7e61b828523001f26ce0b3f88dabcf6c12e5e6edf80eb4f08b26ac7b946ff88`
- `sql-wasm.js` sha256: `558a72c3ab3415d0e6d243cfd23f9d61543600d59054b4b7b8da3cd65f6b9fd4`

The raw `.wasm` is not committed. To regenerate `sql-wasm.wasm.b64.js`, download the `.wasm`
from the URL above, check the sha256, then run `tools/embed-wasm.sh path/to/sql-wasm.wasm`.
