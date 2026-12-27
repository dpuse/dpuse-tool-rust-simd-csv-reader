// ── DPUse Framework
import type { RustCore } from '@dpuse/dpuse-reader-shared/rust';
import { auditStream, convertStream, parsePreview, parseStream } from '@dpuse/dpuse-reader-shared/rust';
import type { AuditStreamOptions, ConvertedRecordsChunk, ConvertStreamOptions, ParsedRecordsChunk, ParsePreviewOptions } from '@dpuse/dpuse-shared';
import type { ParsePreviewResult, ParserInterface, ParseStreamOptions, ParseStreamSummary, StreamAudit, ToolConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import type * as RustModule from '../rust/dpuse_tool_rust_simd_csv_parser/pkg/dpuse_tool_rust_simd_csv_parser.js';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

type RustBindings = typeof RustModule;

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const config = {
    id: 'rust-simd-csv',
    name: 'Rust SIMD CSV',
    version: '0.1.0'
} as const;

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const state: { rustBindingsPromise: Promise<RustBindings> | undefined } = {
    rustBindingsPromise: undefined
};

// ── Tools ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Parses delimited text with a Rust core compiled to WebAssembly, which splits the text into records with the
 * 'simd-csv' crate alone. The text is read exactly as 'simd-csv' reads it, so the read is as fast as 'simd-csv' is, and
 * differs from DPUse's other delimited text parsers in the same ways: a blank line is skipped, a '\r' by itself is text,
 * a quote anywhere in a value opens a quoted run, and no issue is ever reported. The stream's bytes are handed over a
 * slice at a time, which every browser supports. Handing the bytes to the core and unpacking what it hands back is
 * 'dpuse-reader-shared', which every Rust parser tool shares.
 */
export class Tool implements ParserInterface {
    private readonly toolConfigs;
    readonly config = config;

    constructor(toolConfigs: ToolConfig[]) {
        this.toolConfigs = toolConfigs;
    }

    /**
     * Parse stream. Reads delimited text from the stream. The caller owns the stream and its fetch, so a failed fetch is
     * the caller's to report. Aborting the signal stops the read and rejects with the signal's reason.
     */
    async *parseStream(stream: ReadableStream<Uint8Array>, options: ParseStreamOptions): AsyncGenerator<ParsedRecordsChunk, ParseStreamSummary, undefined> {
        return yield* parseStream(await loadRustCore(), this.toolConfigs, stream, options);
    }

    /**
     * Parse preview. Reads the preview's bytes the same way as 'parseStream'. A preview cut short stops part way through
     * its last record, so that record is left out.
     */
    async parsePreview(bytes: Uint8Array, options: ParsePreviewOptions): Promise<ParsePreviewResult> {
        return await parsePreview(await loadRustCore(), this.toolConfigs, bytes, options);
    }

    /**
     * Audit stream. Reads delimited text as 'parseStream' does, but counts every value into its column's audit inside
     * WebAssembly, so no value crosses into JavaScript. Yields how many records each slice of the stream completed, and
     * reads no further until the next is asked for. Returns the audit for the caller to complete.
     */
    async *auditStream(stream: ReadableStream<Uint8Array>, options: AuditStreamOptions): AsyncGenerator<{ recordCount: number }, StreamAudit, undefined> {
        return yield* auditStream(await loadRustCore(), this.toolConfigs, stream, options);
    }

    /**
     * Convert stream. Reads delimited text as 'parseStream' does, and reads each value as its column's audited type
     * inside WebAssembly. Yields the records of each slice of the stream a column at a time, so a load is handed typed
     * arrays rather than text.
     */
    async *convertStream(stream: ReadableStream<Uint8Array>, options: ConvertStreamOptions): AsyncGenerator<ConvertedRecordsChunk, ParseStreamSummary, undefined> {
        return yield* convertStream(await loadRustCore(), this.toolConfigs, stream, options);
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// The Rust core as 'dpuse-reader-shared' reads with it.
async function loadRustCore(): Promise<RustCore> {
    const { createRecordAuditor, createRecordConverter, RecordParser } = await loadRustBindings();
    return {
        constructRecordAuditor: createRecordAuditor,
        constructRecordConverter: createRecordConverter,
        constructRecordParser: (delimiter) => new RecordParser(delimiter)
    };
}

// The WebAssembly loads once, on first use; the promise is kept so callers that arrive together share one load.
async function loadRustBindings(): Promise<RustBindings> {
    state.rustBindingsPromise ??= (async () => {
        const module = await import('../rust/dpuse_tool_rust_simd_csv_parser/pkg/dpuse_tool_rust_simd_csv_parser.js');
        await module.default();
        return module;
    })();
    return state.rustBindingsPromise;
}
