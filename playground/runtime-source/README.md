# Playground browser runtime

Existing corrected Zig lexer/parser/Z80 code generator compiled to WebAssembly, followed by an MIT-licensed browser assembler and Z80 CPU emulator. This is actual generated Z80 machine-code execution, not a JavaScript language interpreter. A minimal CP/M BDOS console shim handles calls 2 and 9. CHUKEI and 8888 share the assembler and emulator, with their own Z80 lowering in `z80-targets.js`.

## Build
- Install Zig 0.14.1 (build-only).
- `npm ci`
- `zig build`
- `cp zig-out/bin/yanbarukuina.wasm ../dist/`
- `node_modules/.bin/esbuild worker.js --bundle --format=esm --platform=browser --target=es2020 --outfile=../dist/runtime-worker.js`
- `node test.mjs` and `node extended-test.mjs`

Deploy `../dist/runtime-worker.js`, `../dist/yanbarukuina.wasm`, and `dist/THIRD-PARTY-LICENSES.txt` in one directory. The UI creates a module Worker at `runtime-worker.js` and posts `{language, source, debug?, target?}`. The worker returns `{ok, output, error?, assembly, binary?, loader?, binary_bytes, elapsed_ms, instructions?}`. `binary` is a `Uint8Array` with origin `0100h` for `cpm` (the default), `D800h` for `pc8001`, and `D000h` for `pc8001-resident`. `pc8001` also returns the `.BAS` text in `loader`. The worker returns the binary when linking succeeds even if execution fails. CHUKEI and 8888 debug runs replay language-level instructions. Terminate the worker after each result and provide a UI watchdog (15 seconds) and Cancel button.

The worker supports up to 16 KiB of UTF-8 source, 16 KiB of output, 5 million instructions, a 2.5 second internal execution deadline, and 32 MiB of WASM memory. CP/M code ends below `7000h`. See the Playground README for the PC-8001 memory limits. Each run starts with a fresh WASM instance and CPU memory. The worker fetches the static WASM from the same origin and keeps source on the device.

Dependencies: @fugloy/asm 1.3.0 (with @fugloy/disasm and @fugloy/z80); z80-emulator 2.3.0 and z80-base 2.0.1. See THIRD-PARTY-LICENSES.txt. These differ from the local Python-based test tools. Twenty-one browser-runtime pipeline tests pass on Node WebAssembly, separately from earlier native tests. Browser UI QA belongs to the hosting layer.

## AST visualization

Successful parsing now returns `ast` alongside all results, including later code-generation or execution failures. Syntax errors return `ast: null` plus the existing line/column diagnostic. This is JSON serialized directly from the existing Zig parser's `Node` graph, not another parser or a reconstruction of the input text. WASM exports `ast_ptr()` / `ast_length()` in addition to the original compiler interface.

Each node is `{id, kind, label, role, line, column, children}`. `label` already includes the role for display (e.g. `condition · Binary: <`); `children` are nested AST nodes. Missing source locations are null rather than invented. The parser lowers `mata` to nested `if_stmt` nodes in `else`; `hoka` is an `else` block. Comments and punctuation not retained in the compiler AST are not represented as nodes. Labels are plain strings: render via `textContent`, never HTML.

AST JSON has a 2 MiB serialization limit; exhaustion yields a clear error rather than a partial tree. Runtime CPU instruction/time/output limits retain the parsed tree. Host watchdog termination during compilation may not return a tree. Clear or mark displayed AST stale when source changes. `node ast-test.mjs` adds 13 tests for operators, branch chains, loop roles, parser errors, retained trees on runtime and code-generation errors, and clearing a prior tree on parse failure.

## Lexical token visualization

`result.tokens` is an array in source order from the same Zig `Lexer.nextToken`
used by the compiler, collected in a separate lexer pass before parsing. Every
record has `{kind, lexeme, line, column}`. EOF is included; whitespace and comments
are not returned by the original lexer. Positions are exactly the original lexer
positions (1-based, byte-oriented columns), not a new source map. The complete
stream remains available on ordinary parse errors, codegen errors and execution
errors. Before compilation (input validation or WASM load failure) it is `[]`.
A compiler trap or host worker timeout may prevent returning the stream.

The lexer operates on bytes. An invalid non-ASCII byte may be its own `invalid`
token; when such a lexeme is not valid UTF-8, it is shown losslessly as `\\xHH`
escapes and adds `lexeme_encoding: "escaped-bytes"`. Other lexemes are the exact
original token text. Token JSON is capped at 2 MiB. Render lexemes with textContent,
never as HTML. Tokens do not imply syntax or code generation support: for example,
the lexer recognizes strings even though this compiler cannot execute them.

Run `node token-test.mjs` for 10 additional lexer-export regression tests.

## Debugger

With `debug: true` the worker records the first 4,096 completed Z80 instructions, the loaded bytes, the actual PC and registers, and changed memory bytes. The displayed source position refers to the generated assembly, not the original high-level code. The browser replays snapshots rather than starting the emulator again per step.
