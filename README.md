# DPUse Rust SIMD CSV Parser Tool

<!-- OPENING_START -->

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![CI](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/actions/workflows/ci.yml/badge.svg)](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/actions/workflows/ci.yml)
[![CodeQL](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/actions/workflows/codeql.yml/badge.svg)](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/security/code-scanning)
![Coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdpuse%2Fdpuse-tool-rust-simd-csv-parser%2Fmain%2Fcode-health-reports%2Fvitest%2Fbadge.json)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=dpuse_dpuse-tool-rust-simd-csv-parser&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=dpuse_dpuse-tool-rust-simd-csv-parser)
[![DPUse version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fapi.dpuse.app%2Fconfigs%2Fdpuse-tool-rust-simd-csv-parser&query=%24.data.version&prefix=v&label=DPUse&color=blue)](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/releases/latest)

CSV parser tool with a Rust/WASM core that reads with simd-csv alone

[Report a Vulnerability](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/security/advisories/new) · [Open an Issue](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/issues)

## About DPUse

DPUse (Data Positioning & Use) is a browser-based app that gathers your data and puts it in context. You can then explore it through ready-made presentations or follow recipes to build your own data apps.

Read more in [About DPUse](https://www.dpuse.app/guide/getting-started/what-is-dpuse).

## Introduction

...

<!-- OPENING_END -->

A CSV parsing tool for the Data Positioning platform that reads with [simd-csv](https://github.com/medialab/simd-csv) alone, in a Rust/WebAssembly core. It reads a stream a chunk at a time, and audits and converts its values inside WebAssembly.

## Features

- **Pure simd-csv**: Every record is split by `simd-csv`, with nothing checked or put right afterwards, so a read keeps all of its speed
- **Parse, Audit and Convert**: Records as text, a column-by-column audit, or values read as each column's type
- **Every Browser**: Reads the stream a chunk at a time, which Chromium, Firefox and Safari all support
- **Single Load**: Dynamically loaded once and shared across all connectors
- **Memory Efficient**: Streaming architecture processes large files without loading entire content into memory

## How it reads

The tool returns every record exactly as `simd-csv` splits it, so it differs from DPUse's other CSV parsers where `simd-csv` does. Choose it for well-formed files, where these differences never show, and another parser when a file needs checking.

- **Blank lines** are skipped. A blank line is not a record, and is counted as an empty line.
- **Line endings** are `\n` and `\r\n` only. A `\r` by itself is text in its value, except at the start of a record, where it is skipped.
- **A quote anywhere in a value** opens a quoted run, in which delimiters and line endings are text, up to the next quote. A stray quote therefore joins what follows to its value, to the end of the text if no quote follows.
- **Only a value that starts and ends with a quote** has its quotes removed. Any other keeps them as text.
- **No issues are reported**, and no record is left out.

`simd-csv` reads text it is handed whole, so the tool holds the record a chunk ends in until a later chunk ends it. A read gives the same records however the stream is split into chunks.

The audit and the conversion are in [dpuse-reader-shared](https://github.com/dpuse/dpuse-reader-shared), which every DPUse parser shares. In WebAssembly, `simd-csv` searches for delimiters without SIMD instructions, which it only uses on x86-64 and ARM.

## To do

- Clippy, which `npm run lint` runs after the type-check, reports no warnings today.
- Set up the Rust formatter. `npm run formatRust` runs rustfmt, but there is no `rustfmt.toml` yet, so it would use rustfmt's defaults and rewrap about 15 places. Agree the settings first, then format the code in one commit.

<!-- USAGE_START -->

## Usage

This tool is automatically uploaded to the DPUse Engine cloud once released and becomes instantly available to all new browser app instances, with existing instances notified of the update.

You may view or clone this repository for your own purposes, such as building a new, similar tool, though there is currently no process to accept third-party tools into DPUse at this stage.

```bash
git clone https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser.git
cd dpuse-tool-rust-simd-csv-parser
npm install
```

_Requires [Node.js](https://nodejs.org/) 26 or later, [npm](https://www.npmjs.com/) 12 or later, and [TypeScript](https://www.typescriptlang.org/) 6.0.3 or a later 6.0 release. Later versions, including TypeScript 7, are not supported yet._

This repository is managed using the common set of actions provided by [@dpuse/dpuse-development](https://github.com/dpuse/dpuse-development). See the `scripts` block in [package.json](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/package.json) for details.

### Release Status

DPUse is a new product, and this tool is a release candidate: complete and in use across DPUse, but not yet at its first stable release.

Every release is listed on the [Releases](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/releases) page.

<!-- USAGE_END -->

```bash
# Install dependencies
npm install

# Build Rust WASM module
npm run build:wasm

# Build TypeScript + bundle WASM
npm run build
```

Prerequisites:

- Node.js 26+
- Rust toolchain
- `wasm-pack` CLI: `curl https://rustwasm.github.io/wasm-pack/installer/init.sh -sSf | sh`

The tool encapsulates:

- **Rust Core** (`rust/dpuse_tool_rust_simd_csv_parser`): Record splitting with `simd-csv`
- **TypeScript Wrapper** (`src/index.ts`): Browser-friendly API
- **WASM Binary**: Compiled once, bundled with the tool

### Example

The tool is designed to be loaded dynamically by connectors:

```typescript
import { loadTool } from '@dpuse/dpuse-shared/component/tool';
import type { Tool as RustSimdCsvTool } from '@dpuse/dpuse-tool-rust-simd-csv-parser';

// Load the tool (loaded once, shared across all uses)
const csvTool = await loadTool<RustSimdCsvTool>(toolConfigs, 'rust-simd-csv');

// Read the stream's records, a chunk at a time.
const options = { abortSignal, chunkSize: 10_000, dataFormatId: 'dtv', encodingId: 'utf-8', valueDelimiterId: ',' };
for await (const chunk of csvTool.parseStream(readableStream, options)) console.log(`Read ${chunk.records.length} records`);
```

Structure:

```bash
dpuse-tool-rust-simd-csv-parser/
├── src/
│   └── index.ts              # TypeScript API wrapper
├── rust/
│   └── dpuse_tool_rust_simd_csv_parser/
│       ├── src/
│       │   └── lib.rs         # Rust record parser
│       ├── pkg/               # Generated WASM (gitignored)
│       └── Cargo.toml
├── dist/                      # Built package (gitignored)
├── package.json
├── tsconfig.json
└── vite.config.ts
```

<!-- DEPENDENCY_LICENSES_START -->

## Dependency Licenses

License data is updated each time `npm run document` is run, using [CycloneDX](https://github.com/CycloneDX/cyclonedx-node-npm) and [cargo tree](https://doc.rust-lang.org/cargo/commands/cargo-tree.html). The following table lists every package whose code, styles or assets are included in this project's build, as recorded by the build itself. Modules loaded at run time are not included; each documents its own. It also lists every Rust crate compiled into its WebAssembly, as resolved by Cargo; macros and other crates used only while compiling put none of their code in it, so are left out. These dependencies have been checked and confirmed to use BSD-3-Clause, MIT, or Unicode-3.0, all of which allow commercial use. All are used as published. Where the build has to adjust a dependency so it can be bundled, the adjustment only affects how its files are located and loaded, never what the code does. Developers cloning this repository should independently verify development dependencies.

| Type       | Dependency                                                                                    | Version | License(s)                          | Document                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :--------- | :-------------------------------------------------------------------------------------------- | :-----: | :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| JavaScript | [@borewit/text-codec](https://github.com/Borewit/text-codec)                                  |  1.0.0  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/@borewit/text-codec@1.0.0-LICENSE.txt)                                                                                                                                                                                                                                                                                          |
| JavaScript | [@dpuse/dpuse-reader-shared](https://github.com/dpuse/dpuse-reader-shared)                    | 1.0.102 | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/@dpuse/dpuse-reader-shared@1.0.102-LICENSE.txt)                                                                                                                                                                                                                                                                                 |
| JavaScript | [@dpuse/dpuse-shared](https://github.com/dpuse/dpuse-shared)                                  | 1.0.301 | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/@dpuse/dpuse-shared@1.0.301-LICENSE.txt)                                                                                                                                                                                                                                                                                        |
| JavaScript | [@tokenizer/inflate](https://github.com/Borewit/tokenizer-inflate)                            |  0.6.1  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/@tokenizer/inflate@0.6.1-LICENSE.txt)                                                                                                                                                                                                                                                                                           |
| JavaScript | [@tokenizer/token](https://github.com/Borewit/tokenizer-token)                                |  1.0.0  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/@tokenizer/token@1.0.0-LICENSE.txt)                                                                                                                                                                                                                                                                                             |
| JavaScript | [debug](https://github.com/debug-js/debug)                                                    |  4.4.3  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/debug@4.4.3-LICENSE.txt)                                                                                                                                                                                                                                                                                                        |
| JavaScript | [file-type](https://github.com/sindresorhus/file-type)                                        | 22.4.0  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/file-type@22.4.0-LICENSE.txt)                                                                                                                                                                                                                                                                                                   |
| JavaScript | [ieee754](https://github.com/feross/ieee754)                                                  |  1.2.1  | BSD-3-Clause                        | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/ieee754@1.2.1-LICENSE.txt)                                                                                                                                                                                                                                                                                                      |
| JavaScript | [ms](https://github.com/vercel/ms)                                                            |  2.1.3  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/ms@2.1.3-LICENSE.txt)                                                                                                                                                                                                                                                                                                           |
| JavaScript | [strtok3](https://github.com/Borewit/strtok3)                                                 | 10.11.0 | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/strtok3@10.11.0-LICENSE.txt)                                                                                                                                                                                                                                                                                                    |
| JavaScript | [token-types](https://github.com/Borewit/token-types)                                         |  6.2.2  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/token-types@6.2.2-LICENSE.txt)                                                                                                                                                                                                                                                                                                  |
| JavaScript | [uint8array-extras](https://github.com/sindresorhus/uint8array-extras)                        |  1.6.0  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/uint8array-extras@1.6.0-LICENSE.txt)                                                                                                                                                                                                                                                                                            |
| JavaScript | [valibot](https://github.com/open-circle/valibot)                                             |  1.6.0  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/valibot@1.6.0-LICENSE.txt)                                                                                                                                                                                                                                                                                                      |
| Rust       | [cfg-if](https://github.com/rust-lang/cfg-if)                                                 |  1.0.5  | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/cfg-if@1.0.5-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/cfg-if@1.0.5-LICENSE-MIT)                                                                                                                                                               |
| Rust       | [console_error_panic_hook](https://github.com/rustwasm/console_error_panic_hook)              |  0.1.7  | Apache-2.0/MIT                      | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/console_error_panic_hook@0.1.7-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/console_error_panic_hook@0.1.7-LICENSE-MIT)                                                                                                                           |
| Rust       | [dpuse-reader-shared](https://crates.io/crates/dpuse-reader-shared)                           |  0.1.0  | MIT                                 | ⚠️ No license file                                                                                                                                                                                                                                                                                                                                                                                                              |
| Rust       | [futures-core](https://github.com/rust-lang/futures-rs)                                       | 0.3.34  | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/futures-core@0.3.34-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/futures-core@0.3.34-LICENSE-MIT)                                                                                                                                                 |
| Rust       | [futures-task](https://github.com/rust-lang/futures-rs)                                       | 0.3.34  | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/futures-task@0.3.34-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/futures-task@0.3.34-LICENSE-MIT)                                                                                                                                                 |
| Rust       | [futures-util](https://github.com/rust-lang/futures-rs)                                       | 0.3.34  | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/futures-util@0.3.34-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/futures-util@0.3.34-LICENSE-MIT)                                                                                                                                                 |
| Rust       | [js-sys](https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/js-sys)              | 0.3.108 | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/js-sys@0.3.108-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/js-sys@0.3.108-LICENSE-MIT)                                                                                                                                                           |
| Rust       | [memchr](https://github.com/BurntSushi/memchr)                                                |  2.8.4  | Unlicense OR MIT                    | [COPYING](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/memchr@2.8.4-COPYING) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/memchr@2.8.4-LICENSE-MIT) [UNLICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/memchr@2.8.4-UNLICENSE)                                                   |
| Rust       | [pin-project-lite](https://github.com/taiki-e/pin-project-lite)                               | 0.2.19  | Apache-2.0 OR MIT                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/pin-project-lite@0.2.19-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/pin-project-lite@0.2.19-LICENSE-MIT)                                                                                                                                         |
| Rust       | [rustc-hash](https://github.com/rust-lang/rustc-hash)                                         |  2.1.5  | Apache-2.0 OR MIT                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/rustc-hash@2.1.5-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/rustc-hash@2.1.5-LICENSE-MIT)                                                                                                                                                       |
| Rust       | [serde](https://github.com/serde-rs/serde)                                                    | 1.0.230 | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/serde@1.0.230-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/serde@1.0.230-LICENSE-MIT)                                                                                                                                                             |
| Rust       | [serde_core](https://github.com/serde-rs/serde)                                               | 1.0.230 | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/serde_core@1.0.230-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/serde_core@1.0.230-LICENSE-MIT)                                                                                                                                                   |
| Rust       | [serde-wasm-bindgen](https://github.com/RReverser/serde-wasm-bindgen)                         |  0.6.5  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/serde-wasm-bindgen@0.6.5-LICENSE)                                                                                                                                                                                                                                                                                               |
| Rust       | [simd-csv](https://github.com/medialab/simd-csv)                                              | 0.19.0  | MIT                                 | [LICENSE.txt](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/simd-csv@0.19.0-LICENSE.txt)                                                                                                                                                                                                                                                                                                |
| Rust       | [slab](https://github.com/tokio-rs/slab)                                                      | 0.4.12  | MIT                                 | [LICENSE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/slab@0.4.12-LICENSE)                                                                                                                                                                                                                                                                                                            |
| Rust       | [unicode-ident](https://github.com/dtolnay/unicode-ident)                                     | 1.0.27  | (MIT OR Apache-2.0) AND Unicode-3.0 | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/unicode-ident@1.0.27-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/unicode-ident@1.0.27-LICENSE-MIT) [LICENSE-UNICODE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/unicode-ident@1.0.27-LICENSE-UNICODE) |
| Rust       | [wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen)                                  | 0.2.131 | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/wasm-bindgen@0.2.131-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/wasm-bindgen@0.2.131-LICENSE-MIT)                                                                                                                                               |
| Rust       | [wasm-bindgen-shared](https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/shared) | 0.2.131 | MIT OR Apache-2.0                   | [LICENSE-APACHE](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/wasm-bindgen-shared@0.2.131-LICENSE-APACHE) [LICENSE-MIT](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/blob/main/licenses/downloads/wasm-bindgen-shared@0.2.131-LICENSE-MIT)                                                                                                                                 |

### Dependency Tree

The dependency tree below shows how each package in the table above is reached — direct and transitive — along with its installed version, release date, and update status. A package that does not ship itself, such as one whose parts are bundled separately, is left out and what ships beneath it is shown in its place. Packages flagged ❗ have a newer version available; ⚠️ indicates a package that hasn't been updated in the last 6 months or longer. Neither flag necessarily indicates a problem: we let new releases stabilise before upgrading, and some packages are mature and stable (have limited or no dependencies), so they require no active development.

#### JavaScript

- **[@dpuse/dpuse-reader-shared](https://github.com/dpuse/dpuse-reader-shared)** 1.0.102 — this month: 2026-12-27
    - **[@dpuse/dpuse-shared](https://github.com/dpuse/dpuse-shared)** 1.0.301 — this month: 2026-12-27
- **[@dpuse/dpuse-shared](https://github.com/dpuse/dpuse-shared)** 1.0.301 — this month: 2026-12-27
    - **[file-type](https://github.com/sindresorhus/file-type)** 22.4.0 — this month: 2026-12-17
        - **[@tokenizer/inflate](https://github.com/Borewit/tokenizer-inflate)** 0.6.1 — 1 mth ago: 2026-11-15
            - **[debug](https://github.com/debug-js/debug)** 4.4.3 — 15 mths ago: 2025-09-13 ⚠️
            - **[strtok3](https://github.com/Borewit/strtok3)** 10.11.0 — this month: 2026-12-24
            - **[token-types](https://github.com/Borewit/token-types)** 6.2.2 — this month: 2026-12-25
        - **[strtok3](https://github.com/Borewit/strtok3)** 10.11.0 — this month: 2026-12-24
            - **[@tokenizer/token](https://github.com/Borewit/tokenizer-token)** 1.0.0 — this month: 2026-12-16
        - **[token-types](https://github.com/Borewit/token-types)** 6.2.2 — this month: 2026-12-25
            - **[@borewit/text-codec](https://github.com/Borewit/text-codec)** 1.0.0 — this month: 2026-12-25
            - **[@tokenizer/token](https://github.com/Borewit/tokenizer-token)** 1.0.0 — this month: 2026-12-16
            - **[ieee754](https://github.com/feross/ieee754)** 1.2.1 — 74 mths ago: 2020-10-27 ⚠️
        - **[uint8array-extras](https://github.com/sindresorhus/uint8array-extras)** 1.6.0 — 3 mths ago: 2026-09-26
    - **[valibot](https://github.com/open-circle/valibot)** 1.6.0 — this month: 2026-12-04

#### Rust

- **dpuse-tool-rust-simd-csv-parser** 0.1.0 — this project's Rust code, compiled into its WebAssembly
    - **[console_error_panic_hook](https://github.com/rustwasm/console_error_panic_hook)** 0.1.7 — 62 mths ago: 2021-10-11 ⚠️
        - **[cfg-if](https://github.com/rust-lang/cfg-if)** 1.0.5 — 3 mths ago: 2026-09-16
        - **[wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen)** 0.2.131 — this month: 2026-12-24
            - **[cfg-if](https://github.com/rust-lang/cfg-if)** 1.0.5 — 3 mths ago: 2026-09-16
            - **[wasm-bindgen-shared](https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/shared)** 0.2.131 — this month: 2026-12-24
                - **[unicode-ident](https://github.com/dtolnay/unicode-ident)** 1.0.27 — 2 mths ago: 2026-10-12
    - **[dpuse-reader-shared](https://crates.io/crates/dpuse-reader-shared)** 0.1.0
        - **[rustc-hash](https://github.com/rust-lang/rustc-hash)** 2.1.5 — this month: 2026-12-15
        - **[serde](https://github.com/serde-rs/serde)** 1.0.230 — this month: 2026-12-08
            - **[serde_core](https://github.com/serde-rs/serde)** 1.0.230 — this month: 2026-12-08
        - **[serde-wasm-bindgen](https://github.com/RReverser/serde-wasm-bindgen)** 0.6.5 — 34 mths ago: 2024-02-27 ⚠️
            - **[js-sys](https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/js-sys)** 0.3.108 — this month: 2026-12-24
                - **[cfg-if](https://github.com/rust-lang/cfg-if)** 1.0.5 — 3 mths ago: 2026-09-16
                - **[futures-util](https://github.com/rust-lang/futures-rs)** 0.3.34 — 4 mths ago: 2026-08-11
                    - **[futures-core](https://github.com/rust-lang/futures-rs)** 0.3.34 — 4 mths ago: 2026-08-11
                    - **[futures-task](https://github.com/rust-lang/futures-rs)** 0.3.34 — 4 mths ago: 2026-08-11
                    - **[pin-project-lite](https://github.com/taiki-e/pin-project-lite)** 0.2.19 — this month: 2026-12-02
                    - **[slab](https://github.com/tokio-rs/slab)** 0.4.12 — 10 mths ago: 2026-01-31 ⚠️
                - **[wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen)** 0.2.131 — this month: 2026-12-24
            - **[serde](https://github.com/serde-rs/serde)** 1.0.230 — this month: 2026-12-08
            - **[wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen)** 0.2.131 — this month: 2026-12-24
        - **[wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen)** 0.2.131 — this month: 2026-12-24
    - **[memchr](https://github.com/BurntSushi/memchr)** 2.8.4 — this month: 2026-12-06
    - **[simd-csv](https://github.com/medialab/simd-csv)** 0.19.0 — this month: 2026-11-30
        - **[memchr](https://github.com/BurntSushi/memchr)** 2.8.4 — this month: 2026-12-06
    - **[wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen)** 0.2.131 — this month: 2026-12-24

<!-- DEPENDENCY_LICENSES_END -->

<!-- BUNDLE_START -->

## Bundle Analysis

This report is updated with each release, from the bundle the release builds, using [Sonda](https://sonda.dev/), which analyses final source maps to reveal the actual effects of tree-shaking and minification rather than relying on pre-build estimates.

_Note: Sonda's Vite reports currently exclude CSS files, since Vite does not generate source maps for CSS._

| Chunk/Module/File                                                                                                   | Composition                                                                                     |
| :------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------- |
| **All 2 files**                                                                                                     | 597.5&nbsp;kB&nbsp;·&nbsp;gzip&nbsp;239.2&nbsp;kB                                               |
| **dist/dpuse_tool_rust_simd_csv_parser-D3kpmGZk.js**                                                                | 559.8&nbsp;kB&nbsp;·&nbsp;gzip&nbsp;230.3&nbsp;kB&nbsp;·&nbsp;93.7%&nbsp;of&nbsp;the&nbsp;build |
| &nbsp;&nbsp;&nbsp;&nbsp;(Rust WebAssembly as base64, 406.2 kB binary)                                               | `███████████████████░`&nbsp;96.7%&nbsp;·&nbsp;541.6&nbsp;kB                                     |
| &nbsp;&nbsp;&nbsp;&nbsp;wasm → ….js                                                                                 | `█░░░░░░░░░░░░░░░░░░░`&nbsp;3.0%&nbsp;·&nbsp;17.0&nbsp;kB                                       |
| &nbsp;&nbsp;&nbsp;&nbsp;(bundler output, whitespace & JSON)                                                         | `░░░░░░░░░░░░░░░░░░░░`&nbsp;0.2%&nbsp;·&nbsp;1.2&nbsp;kB                                        |
| **dist/dpuse-tool-rust-simd-csv-parser.es.js**                                                                      | 37.7&nbsp;kB&nbsp;·&nbsp;gzip&nbsp;8.8&nbsp;kB&nbsp;·&nbsp;6.3%&nbsp;of&nbsp;the&nbsp;build     |
| &nbsp;&nbsp;&nbsp;&nbsp;@dpuse/dpuse-shared → dist/dpuse-shared.es.js                                               | `██████████████░░░░░░`&nbsp;68.6%&nbsp;·&nbsp;25.9&nbsp;kB                                      |
| &nbsp;&nbsp;&nbsp;&nbsp;@dpuse/dpuse-reader-shared → <abbr title="dist/rust/index.es.js">…t/rust/index.es.js</abbr> | `████░░░░░░░░░░░░░░░░`&nbsp;19.8%&nbsp;·&nbsp;7.4&nbsp;kB                                       |
| &nbsp;&nbsp;&nbsp;&nbsp;src → index.ts                                                                              | `░░░░░░░░░░░░░░░░░░░░`&nbsp;2.4%&nbsp;·&nbsp;938&nbsp;B                                         |
| &nbsp;&nbsp;&nbsp;&nbsp;(bundler output, whitespace & JSON)                                                         | `██░░░░░░░░░░░░░░░░░░`&nbsp;9.2%&nbsp;·&nbsp;3.5&nbsp;kB                                        |

Bars show each row's share of its output file.

(Rust WebAssembly as base64…) = the compiled Rust code, embedded as base64 text, about a third larger than the binary it decodes to, which is the size given.

(bundler output, whitespace & JSON) = bytes Sonda can't trace to a source file: whitespace (indentation and line breaks), code the bundler generates (region comments, the combined import/export lines, its small runtime helper and wrappers), and imported JSON such as `config.json`, which the bundler doesn't map. The JSON and the generated code are real bytes that ship; the whitespace mostly disappears once compressed.

<!-- BUNDLE_END -->

<!-- QUALITY_SECURITY_START -->

## Quality & Security

This section is updated each time `npm run document` is run. Settings come from the repository's workflow files and GitHub. Test coverage and the Fallow score are measured at the same time.

### Testing

| Check                | Status | What it does                                                                                                                                                                                             |
| :------------------- | :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests           | ✅ On  | [Vitest](https://vitest.dev) runs the unit tests. Part of the [CI workflow](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/actions/workflows/ci.yml) on every push and pull request to `main`. |
| Property-based tests | ❌ Off | [fast-check](https://fast-check.dev) runs many random inputs per test to find edge cases, alongside the unit tests.                                                                                      |
| Test coverage        | ✅ On  | [Vitest's V8 coverage](https://vitest.dev/guide/coverage) measures the share of source lines the unit tests run.                                                                                         |

### Code Quality

| Check         | Status | What it does                                                                                                                                                                                                                                                                                                                     |
| :------------ | :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linting       | ✅ On  | [ESLint](https://eslint.org) checks the code for errors and style problems, and the [TypeScript](https://www.typescriptlang.org/) compiler type-checks the whole project. Part of the [CI workflow](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/actions/workflows/ci.yml) on every push and pull request to `main`. |
| Code analysis | ✅ On  | [SonarCloud](https://sonarcloud.io) checks every push for bugs, code smells and vulnerabilities.                                                                                                                                                                                                                                 |

### Security Analysis

| Check           | Status | What it does                                                                                                                                                                                                               |
| :-------------- | :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Push protection | ❌ Off | [GitHub push protection](https://docs.github.com/en/code-security/secret-scanning/push-protection-for-repositories-and-organizations) blocks pushes that contain credentials.                                              |
| Static analysis | ✅ On  | [GitHub CodeQL](https://codeql.github.com) scans GitHub Actions and JavaScript/TypeScript and Rust for security vulnerabilities, using the extended security queries, on every push and pull request to `main` and weekly. |
| Secret scanning | ❌ Off | [GitHub secret scanning](https://docs.github.com/en/code-security/secret-scanning) detects credentials, such as API keys and tokens, committed to the repository.                                                          |

### Dependencies

| Check               | Status | What it does                                                                                                                                                                                                                                                                                                                           |
| :------------------ | :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vulnerability audit | ✅ On  | [npm audit](https://docs.npmjs.com/cli/commands/npm-audit) fails when a shipped dependency has any known vulnerability, or a development dependency has a high or critical one. Part of the [CI workflow](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/actions/workflows/ci.yml) on every push and pull request to `main`. |
| Supply chain risk   | ✅ On  | [Socket.dev](https://socket.dev) flags malicious packages, typosquatting and suspicious behaviour that may not yet have a CVE.                                                                                                                                                                                                         |
| Security alerts     | ❌ Off | [GitHub Dependabot](https://docs.github.com/en/code-security/dependabot) alerts when a dependency has a known vulnerability, using the GitHub Advisory Database.                                                                                                                                                                       |
| Dependency updates  | ❌ Off | [GitHub Dependabot](https://docs.github.com/en/code-security/dependabot) can open pull requests for new and vulnerable dependency versions. Dependencies are updated by hand with `npm run check` instead.                                                                                                                             |

### OpenSSF 🚧

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/dpuse/dpuse-tool-rust-simd-csv-parser/badge)](https://scorecard.dev/viewer/?uri=github.com/dpuse/dpuse-tool-rust-simd-csv-parser)

This project is working towards the [OpenSSF Best Practices](https://www.bestpractices.dev) Passing badge, a self-certification covering security policy, vulnerability reporting, build processes, code quality, and more. Currently the [OpenSSF Scorecard](https://scorecard.dev) provides an independent automated assessment of the project's security practices and is an ongoing area of improvement.

### Reporting Vulnerabilities

Please do not open public GitHub issues for security vulnerabilities. See [SECURITY.md](./SECURITY.md) for how to report one privately, the full disclosure policy, and expected response times.

<!-- QUALITY_SECURITY_END -->

<!-- CONTRIBUTING_LICENSE_START -->

## Contributing

This repository is maintained solely by its owner and does not, at present, accept external contributions.

For security vulnerabilities, see [Reporting Vulnerabilities](#reporting-vulnerabilities). For bugs, inconsistencies, or other feedback, [open a GitHub issue](https://github.com/dpuse/dpuse-tool-rust-simd-csv-parser/issues) — feedback is read, but responses and fixes are at the maintainer's discretion.

## License

This project is licensed under the MIT License, permitting free use, modification, and distribution.

[MIT](./LICENSE) © 2026 Jonathan Terrell

<!-- CONTRIBUTING_LICENSE_END -->
