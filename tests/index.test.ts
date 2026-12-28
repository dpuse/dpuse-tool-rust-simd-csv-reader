// ── External Dependencies & Registrations
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// ── DPUse Framework
import { constructOtherValueDelimiterId } from '@dpuse/dpuse-shared';
import { listConvertedValues } from '@dpuse/dpuse-reader-shared/rust';
import type { AuditStreamOptions, ColumnReadingConfig, CompleteStreamAuditOptions, ConvertedRecordsChunk } from '@dpuse/dpuse-shared';
import type { ConvertStreamOptions, ParsedRecord, ParsePreviewResult, ParseStreamOptions, ParseStreamSummary } from '@dpuse/dpuse-shared';
import type { StoreValue, StreamAudit, ToolConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import * as rustBindings from '../rust/dpuse_tool_rust_simd_csv_reader/pkg/dpuse_tool_rust_simd_csv_reader.js';
import config from '~/config.json';
import { Tool } from '@/index';

// ── Mocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The Rust core runs as it is, with a spy on each of its exports, so a test can count how often it was loaded.
vi.mock('../rust/dpuse_tool_rust_simd_csv_reader/pkg/dpuse_tool_rust_simd_csv_reader.js', { spy: true });

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const BYTE_ORDER_MARK = '\u{FEFF}';
const REPLACEMENT_CHARACTER = '\u{FFFD}';

// Only read by 'loadTool', which these tests never reach.
const TOOL_CONFIGS: ToolConfig[] = [
    {
        description: {},
        firstCreatedAt: null,
        icon: null,
        iconDark: null,
        id: 'dpuse-tool-iconv-lite-decoder',
        label: {},
        lastUpdatedAt: null,
        status: null,
        statusId: null,
        typeId: 'tool',
        vendorAccountURL: null,
        vendorDocumentationURL: null,
        vendorHomeURL: null,
        version: '1.0.0'
    }
];

// The Rust core's loader fetches the '.wasm' file beside it, which Node cannot do for a file URL, so fetch is stubbed to
// read it from disk. 'npm run build:wasm' builds it first.
const WASM_URL = new URL('../rust/dpuse_tool_rust_simd_csv_reader/pkg/dpuse_tool_rust_simd_csv_reader_bg.wasm', import.meta.url);

const PARSE_STREAM_OPTIONS: ParseStreamOptions = {
    abortSignal: new AbortController().signal,
    chunkSize: undefined,
    dataFormatId: 'dtv',
    encodingId: 'utf-8',
    valueDelimiterId: ','
};
const AUDIT_STREAM_OPTIONS: AuditStreamOptions = { ...PARSE_STREAM_OPTIONS, hasHeaders: undefined };
const COMPLETE_OPTIONS: CompleteStreamAuditOptions = {
    countsLeadingRecord: false,
    dateOrderId: 'dayFirst',
    decimalSeparatorId: '.',
    declaredColumnConfigs: undefined,
    labels: []
};

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('Tool', () => {
    beforeAll(async () => {
        const wasmBytes = await readFile(WASM_URL);
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(new Response(wasmBytes, { headers: { 'Content-Type': 'application/wasm' } })))
        );
    });

    it('describes itself', () => {
        expect(new Tool(TOOL_CONFIGS).config).toEqual({ id: 'rust-simd-csv', name: 'Rust SIMD CSV', version: '0.1.0' });
    });

    it('lists in its config the actions it implements, and no others', () => {
        const tool = new Tool(TOOL_CONFIGS) as unknown as Record<string, unknown>;

        expect(config.actionNames.every((actionName) => typeof tool[actionName] === 'function')).toBe(true);
        expect([...config.actionNames].toSorted((left, right) => left.localeCompare(right))).toEqual(['auditStream', 'convertStream', 'parsePreview', 'parseStream']);
    });

    it('loads its WebAssembly once, for reads made together and those that follow', async () => {
        await Promise.all([parseStream(createStream('a\n')), parseStream(createStream('b\n'))]);
        await parseStream(createStream('c\n'));

        expect(rustBindings.default).toHaveBeenCalledTimes(1);
    });

    describe('parseStream', () => {
        it('returns every record, the header included, with null for nothing written and an empty string for ""', async () => {
            const { chunks, summary } = await parseStream(createStream('"a",b\n', ',""\n'));

            expect(chunks.flat()).toEqual([
                ['a', 'b'],
                [null, '']
            ]);
            expect(summary).toEqual({
                byteCount: 10,
                commentLineCount: 0,
                emptyLineCount: 1,
                issueCount: 0,
                issues: [],
                lineCount: 3,
                nonUniformRecordCount: 0,
                recordCount: 2,
                replacementCharacterCount: 0
            });
        });

        it('reads values split across chunks, with line endings and delimiters inside quotes', async () => {
            const { chunks, summary } = await parseStream(createStream('a,"x', '\ny, ', 'z"\r', '\n1,2'));

            expect(chunks.flat()).toEqual([
                ['a', 'x\ny, z'],
                ['1', '2']
            ]);
            expect(summary.lineCount).toBe(3);
            expect(summary.emptyLineCount).toBe(0);
        });

        it('reads the same records wherever the text is split into chunks', async () => {
            const text = `a,"b",\r\n\r\n"c\nd",,"e""f"\n${BYTE_ORDER_MARK}1,"2"\r"3",5" x\n4,"\n\n\r\né,\r,"g"h\n"i,`;
            const whole = await parseStream(createStream(text));
            const byteChunks = Array.from(new TextEncoder().encode(text), (byte) => Uint8Array.of(byte)); // A byte to a chunk.
            const split = await parseStream(createByteStream(...byteChunks));

            expect(whole.chunks.flat()).toEqual([
                ['a', 'b', null],
                ['c\nd', null, 'e"f'],
                [`${BYTE_ORDER_MARK}1`, '2"\r"3', '5" x\n4,"'], // The quote after the 5 opens a quoted run, which the next quote closes.
                ['é', '\r', '"g"h'],
                ['"i,'] // A quoted run that is never closed runs to the end of the text.
            ]);
            expect(split.chunks.flat()).toEqual(whole.chunks.flat());
            expect(split.summary).toEqual(whole.summary);
            expect(whole.summary).toMatchObject({ emptyLineCount: 3, issueCount: 0, lineCount: 10, nonUniformRecordCount: 1, recordCount: 5 });
        });

        it('reads the same records however random text is split into chunks', async () => {
            // Every byte 'simd-csv' treats specially, with the quote and the line feed twice so that most texts hold both.
            const tokens = ['a', 'b', ',', '"', '"', '\r', '\n', '\n', 'é', BYTE_ORDER_MARK];
            let seed = 7;
            const pickNumber = (limit: number): number => {
                seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; // The same texts on every run, so a failure can be repeated.
                return Math.floor(seed / 256) % limit;
            };

            for (let textIndex = 0; textIndex < 500; textIndex++) {
                const text = Array.from({ length: pickNumber(40) }, () => tokens[pickNumber(tokens.length)]).join('');
                const bytes = new TextEncoder().encode(text);
                const byteChunks: Uint8Array[] = [];
                for (let start = 0; start < bytes.length; ) {
                    const end = start + 1 + pickNumber(6);
                    byteChunks.push(bytes.slice(start, end));
                    start = end;
                }
                const whole = await parseStream(createByteStream(bytes));
                const split = await parseStream(createByteStream(...byteChunks));

                expect(split.chunks.flat(), JSON.stringify(text)).toEqual(whole.chunks.flat());
                expect(split.summary, JSON.stringify(text)).toEqual(whole.summary);
            }
        });

        it('skips a blank line, counts it as an empty line, and counts uneven records', async () => {
            const { chunks, summary } = await parseStream(createStream('a,b\n\n1\r\n\r\n1,2,3\n'));

            expect(chunks.flat()).toEqual([['a', 'b'], ['1'], ['1', '2', '3']]);
            expect(summary).toMatchObject({ emptyLineCount: 3, lineCount: 6, nonUniformRecordCount: 2, recordCount: 3 }); // The two blank lines, and the one after the final line ending.
        });

        it('reads a carriage return by itself as text, and skips one at the start of a record', async () => {
            const { chunks } = await parseStream(createStream('a\rb,c\n\rd,e\n'));

            expect(chunks.flat()).toEqual([
                ['a\rb', 'c'],
                ['d', 'e']
            ]);
        });

        it('reads on past a quote in the middle of a value, to the next quote, and reports no issue', async () => {
            const { chunks, summary } = await parseStream(createStream('a,b\n1,5" screen\n2,6" screen\n3,ok\n'));

            expect(chunks.flat()).toEqual([
                ['a', 'b'],
                ['1', '5" screen\n2,6" screen'],
                ['3', 'ok']
            ]);
            expect(summary).toMatchObject({ issueCount: 0, issues: [], lineCount: 5, recordCount: 3 });
        });

        it('keeps the quotes of a value with text after its closing quote', async () => {
            const { chunks, summary } = await parseStream(createStream('1,"x"y,3\n'));

            expect(chunks.flat()).toEqual([['1', '"x"y', '3']]);
            expect(summary.issueCount).toBe(0);
        });

        it('reads a quote that is never closed as one value to the end of the text, however many chunks follow it', async () => {
            const { chunks, summary } = await parseStream(createStream('a,b\n1,"x\n', '2,ok\n', '3,ok\n', '4,ok'));

            expect(chunks.flat()).toEqual([
                ['a', 'b'],
                ['1', '"x\n2,ok\n3,ok\n4,ok']
            ]);
            expect(summary).toMatchObject({ issueCount: 0, issues: [], recordCount: 2 });
        });

        it('accepts escaped quotes, quoted delimiters and a closing quote at the end of the text', async () => {
            const { chunks, summary } = await parseStream(createStream('"a ""b""","c,d"\n"e","f"'));

            expect(chunks.flat()).toEqual([
                ['a "b"', 'c,d'],
                ['e', 'f']
            ]);
            expect(summary.issueCount).toBe(0);
        });

        it('leaves out a byte order mark at the start of the item, even split across chunks, and keeps any other', async () => {
            const bytes = new TextEncoder().encode(`${BYTE_ORDER_MARK}a,b\n`);
            const markedRecord = new TextEncoder().encode(`${BYTE_ORDER_MARK}c,d\n`);

            const { chunks } = await parseStream(createByteStream(bytes.subarray(0, 2), bytes.subarray(2), markedRecord));

            expect(chunks.flat()).toEqual([
                ['a', 'b'],
                [`${BYTE_ORDER_MARK}c`, 'd'] // The record is the first of its chunk, where 'simd-csv' alone would leave the mark out.
            ]);
        });

        it('reads text that is not UTF-8, and characters outside ASCII', async () => {
            const latinStream = createByteStream(Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x3b, 0x31, 0x0a)); // 'café;1' in Windows-1252.

            const { chunks: latinChunks } = await parseStream(latinStream, { encodingId: 'windows-1252', valueDelimiterId: ';' });
            const { chunks: utf8Chunks } = await parseStream(createStream('😀,é\n'));

            expect(latinChunks.flat()).toEqual([['café', '1']]);
            expect(utf8Chunks.flat()).toEqual([['😀', 'é']]);
        });

        it('reads a piece larger than a slice, with a character split between slices', async () => {
            const value = 'é'.repeat(300_000); // 600,000 bytes, so a slice of 1,048,576 bytes ends inside the second record's 'é'.

            const { chunks } = await parseStream(createStream(`${value}\n${value}\n${value}\n`));

            expect(chunks.flat()).toEqual([[value], [value], [value]]);
        });

        it('counts the characters put in place of bytes that are not text, in UTF-8 and in another encoding', async () => {
            const invalidUtf8Stream = createByteStream(Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x2c, 0xe9, 0x0a)); // 'café,é' in Windows-1252, read as UTF-8.
            const oddByteStream = createByteStream(Uint8Array.of(0x61, 0x00, 0x0a, 0x00, 0x62)); // 'a' and a line feed in UTF-16LE, then half a character.

            const { chunks, summary } = await parseStream(invalidUtf8Stream);
            const { summary: transcodedSummary } = await parseStream(oddByteStream, { encodingId: 'utf-16le' });
            const { summary: cleanSummary } = await parseStream(createStream('café,é\n'));

            expect(chunks.flat()).toEqual([[`caf${REPLACEMENT_CHARACTER}`, REPLACEMENT_CHARACTER]]);
            expect(summary.replacementCharacterCount).toBe(2);
            expect(transcodedSummary.replacementCharacterCount).toBe(1);
            expect(cleanSummary.replacementCharacterCount).toBe(0);
        });

        it('reads the values after a byte that is not text', async () => {
            const invalidStream = createByteStream(Uint8Array.of(0x61, 0x2c, 0xe9, 0x0a, 0xc3, 0xa9, 0x2c, 0x62, 0x0a)); // 'a', a byte that is not text, then 'é,b'.

            const { chunks, summary } = await parseStream(invalidStream);

            expect(chunks.flat()).toEqual([
                ['a', REPLACEMENT_CHARACTER],
                ['é', 'b']
            ]);
            expect(summary.replacementCharacterCount).toBe(1);
        });

        it('hands records over in chunks of the size asked for', async () => {
            const { chunks } = await parseStream(createStream('1\n2\n3\n4\n5\n'), { chunkSize: 2 });

            expect(chunks.map((records) => records.length)).toEqual([2, 2, 1]);
        });

        it('reads no further until the next chunk is asked for, and releases the stream when the receiver stops', async () => {
            const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
                controller.enqueue(new TextEncoder().encode('1\n2\n'));
            });
            const stream = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
            const parsing = new Tool(TOOL_CONFIGS).parseStream(stream, { ...PARSE_STREAM_OPTIONS, chunkSize: 2 });

            await parsing.next();
            const pullCount = pull.mock.calls.length;
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(pull).toHaveBeenCalledTimes(pullCount);

            await parsing.return({} as ParseStreamSummary);
            expect(stream.locked).toBe(false);
        });

        it('rejects with the reason when aborted', async () => {
            const { abortSignal, stream } = createAbortedStream();

            await expect(parseStream(stream, { abortSignal })).rejects.toThrow('Stopped.');
        });

        it('leaves no error unhandled when the read is stopped and the stream fails to cancel', async () => {
            const { abortSignal, stream } = createAbortedStream(() => {
                throw new Error('Cancel failed.');
            });

            await expect(parseStream(stream, { abortSignal })).rejects.toThrow('Stopped.');
        });

        it('reads with a value delimiter the user typed', async () => {
            const { chunks } = await parseStream(createStream('a#b\n1#2\n'), { valueDelimiterId: constructOtherValueDelimiterId('#') });

            expect(chunks.flat()).toEqual([
                ['a', 'b'],
                ['1', '2']
            ]);
        });

        // The core splits on one byte, so a longer delimiter would otherwise be cut to its first character.
        it.each(['||', 'é'])("refuses the typed value delimiter '%s', which is not one ASCII character", async (text) => {
            const parsing = parseStream(createStream('a||b\n'), { valueDelimiterId: constructOtherValueDelimiterId(text) });

            await expect(parsing).rejects.toThrow(`Value delimiter '${text}' is not a single ASCII character.`);
        });
    });

    describe('parsePreview', () => {
        it('finds the delimiter and reads every record, with no issues', async () => {
            const result = await parsePreview('a;b\n1;"2"\n', true, { valueDelimiterIds: [',', ';'] });

            expect(result.valueDelimiterId).toBe(';');
            expect(result.recordDelimiterId).toBe('\n');
            expect(result.issues).toEqual([]);
            expect(result.parsedRecords[1]).toEqual(['1', '2']);
        });

        it('reads a stray quote as text and reports no issue, as parseStream does', async () => {
            const result = await parsePreview('a,b\n1,"x"y\n2,ok\n', true);

            expect(result.parsedRecords).toEqual([
                ['a', 'b'],
                ['1', '"x"y'],
                ['2', 'ok']
            ]);
            expect(result.issues).toEqual([]);
        });

        it('leaves out the record a preview cut short stops part way through, inside a quote or not', async () => {
            const cutShort = await parsePreview('1,a\n2,b\n3,c', false);
            const cutShortInQuote = await parsePreview('1,a\n2,b\n3,"c\n4', false);
            const whole = await parsePreview('1,a\n2,b\n3,c', true);

            expect(cutShort.parsedRecords).toEqual([
                ['1', 'a'],
                ['2', 'b']
            ]);
            expect(cutShortInQuote.parsedRecords).toEqual(cutShort.parsedRecords);
            expect(cutShort.issues).toEqual([]);
            expect(whole.parsedRecords).toEqual([
                ['1', 'a'],
                ['2', 'b'],
                ['3', 'c']
            ]);
        });

        it('keeps every record of a preview cut short at a line ending', async () => {
            const result = await parsePreview('1,a\n2,b\n', false);

            expect(result.parsedRecords).toEqual([
                ['1', 'a'],
                ['2', 'b']
            ]);
        });

        it('reads a preview in another encoding as UTF-8, as parseStream does', async () => {
            const bytes = Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x3b, 0x31, 0x0a); // 'café;1' in Windows-1252.

            const result = await parsePreview(bytes, true, { encodingId: 'windows-1252', valueDelimiterIds: [';'] });

            expect(result.parsedRecords).toEqual([['café', '1']]);
        });
    });

    describe('auditStream', () => {
        it('holds the first record back, counts the rest into their columns and reports what it read', async () => {
            const { recordCounts, streamAudit } = await auditStream(createStream('Name,Amount,When\nAda,"1,5",03/04/2024\n', 'Lin,2,\nNA,x,""\n'));

            expect(recordCounts).toEqual([2, 2]);
            expect(streamAudit.leadingRecord).toEqual(['Name', 'Amount', 'When']);
            expect(streamAudit.inferenceCounts).toEqual([{ 'string.plain': 2 }, { 'numeric.decimal': 1, 'numeric.integer': 1, 'string.plain': 1 }, { 'temporal.date': 1 }]);
            expect(streamAudit.summary).toMatchObject({ byteCount: 53, issueCount: 0, issues: [], lineCount: 5, recordCount: 4 });
            expect(streamAudit.summary.auditDuration).toBeGreaterThanOrEqual(0); // Timed apart from the read, so the caller can count it as auditing.

            const { columns, dataRecordCount } = streamAudit.complete({ ...COMPLETE_OPTIONS, labels: ['Name', 'Amount', 'When'] });

            expect(dataRecordCount).toBe(3);
            expect(columns.map(({ dataSubtypeId, dataTypeId }) => [dataTypeId, dataSubtypeId])).toEqual([
                ['string', 'plain'],
                ['string', 'plain'],
                ['temporal', 'date']
            ]);
            expect(columns[0]).toMatchObject({ nullWordValueCount: 1, validDistinctValueCount: 3, validFrequentValues: { Ada: 1, Lin: 1, NA: 1 }, validValueCount: 3 });
            expect(columns[2]).toMatchObject({ blankValueCount: 1, dateOrderId: 'dayFirst', emptyValueCount: 1, valueCount: 1 });
        });

        it('counts the record held back as data when told to', async () => {
            const { streamAudit } = await auditStream(createStream('1\n2\n'));

            expect(streamAudit.complete({ ...COMPLETE_OPTIONS, countsLeadingRecord: true })).toMatchObject({ columns: [{ validValueCount: 2 }], dataRecordCount: 2 });
        });

        it('reads text that is not UTF-8, a blank line and a stray quote as parseStream does', async () => {
            const bytes = Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x0a, 0x0a, 0x61, 0x22, 0x62, 0x0a, 0x78, 0x0a); // 'café', a blank line, 'a"b' and 'x' in Windows-1252.

            const { streamAudit } = await auditStream(createByteStream(bytes), { encodingId: 'windows-1252', hasHeaders: false });

            expect(streamAudit.summary).toMatchObject({ emptyLineCount: 2, issueCount: 0, issues: [], recordCount: 2 }); // The blank line, and the one after the final line ending.
            expect(streamAudit.complete(COMPLETE_OPTIONS).columns[0]?.validFrequentValues).toEqual({ 'a"b\nx': 1, café: 1 });
        });

        it('can be discarded without being completed', async () => {
            const { streamAudit } = await auditStream(createStream('1\n'));

            expect(() => {
                streamAudit.discard();
            }).not.toThrow();
        });

        it('rejects with the reason when aborted', async () => {
            const { abortSignal, stream } = createAbortedStream();

            await expect(auditStream(stream, { abortSignal })).rejects.toThrow('Stopped.');
        });
    });

    describe('convertStream', () => {
        it('reads each value as its column’s type and leaves the header out', async () => {
            const columnConfigs = [
                buildColumn({ dataSubtypeId: 'plain', dataTypeId: 'string' }),
                buildColumn({ dataSubtypeId: 'decimal', dataTypeId: 'numeric', decimalSeparatorId: ',' }),
                buildColumn({ dataTypeId: 'boolean' }),
                buildColumn({ dataSubtypeId: 'date', dataTypeId: 'temporal', dateOrderId: 'dayFirst' }),
                buildColumn({ dataSubtypeId: 'bigint', dataTypeId: 'numeric' }),
                buildColumn({ dataTypeId: 'unknown' }),
                buildColumn({ dataSubtypeId: 'plain', dataTypeId: 'string', derivedFromColumnIndex: 1 })
            ];

            const { chunks, summary } = await convertStream(
                createStream('name;amount;ok;when;id;none\n é ;€1,5;yes;03/04/2024;9007199254740993;x\n', 'NULL;x;no;;1.5;\n"";50%;;20260101;7;\nshort\n'),
                { chunkSize: 1, columnConfigs }
            );

            expect(summary).toMatchObject({ issueCount: 0, recordCount: 5 });
            expect(summary.conversionDuration).toBeGreaterThanOrEqual(0); // Timed apart from the read, so the caller can count it as converting.
            expect(chunks.map(({ recordCount }) => recordCount)).toEqual([1, 3]);
            expect(chunks.map(({ headerRecord }) => headerRecord)).toEqual([['name', 'amount', 'ok', 'when', 'id', 'none'], undefined]);
            // 'x' fits no number and no column of no type, and '1.5' is not whole. 'NULL' and '""' are no value.
            expect(chunks.map(({ invalidValueCounts }) => invalidValueCounts)).toEqual([
                [0, 0, 0, 0, 0, 1, 0],
                [0, 1, 0, 0, 1, 0, 0]
            ]);
            expect(chunks.flatMap((chunk) => transpose(listChunkValues(chunk)))).toEqual([
                [' é ', 1.5, true, new Date('2024-04-03T00:00:00Z'), 9_007_199_254_740_993n, null, '€'],
                [null, null, false, null, null, null, null],
                ['', 0.5, null, new Date('2026-01-01T00:00:00Z'), 7, null, '%'],
                ['short', null, null, null, null, null, null]
            ]);
        });

        it('gathers records into chunks of at least the chunk size, with the rest in the last', async () => {
            const columnConfigs = [buildColumn({ dataSubtypeId: 'decimal', dataTypeId: 'numeric' })];

            const gathered = await convertStream(createStream('n\n1\n', '2\n3\n', '4\n'), { chunkSize: 2, columnConfigs });
            const whole = await convertStream(createStream('n\n1\n', '2\n3\n', '4\n'), { columnConfigs });

            expect(gathered.chunks.map(({ recordCount }) => recordCount)).toEqual([3, 1]);
            expect(gathered.chunks.map(({ headerRecord }) => headerRecord)).toEqual([['n'], undefined]);
            expect(gathered.chunks.map((chunk) => listChunkValues(chunk))).toEqual([[[1, 2, 3]], [[4]]]);
            expect(whole.chunks.map(({ recordCount }) => recordCount)).toEqual([4]);
        });

        it('hands each column over as Arrow keeps it when the store takes Arrow columns', async () => {
            const columnConfigs = [buildColumn({ dataTypeId: 'string' }), buildColumn({ dataSubtypeId: 'decimal', dataTypeId: 'numeric' })];

            const { chunks } = await convertStream(createStream('café;1.5\n;\nab;2\n'), { columnConfigs, hasHeaders: false, requiresArrowColumns: true });

            const presence = { nullCount: 1, typeId: 'arrow', validity: Uint8Array.of(0b101) };
            expect(chunks).toHaveLength(1);
            expect(chunks[0]?.columns).toEqual([
                { ...presence, arrowTypeId: 'utf-8', data: new TextEncoder().encode('caféab'), valueOffsets: Int32Array.of(0, 5, 5, 7) },
                { ...presence, arrowTypeId: 'float64', data: Float64Array.of(1.5, 0, 2) }
            ]);
        });

        it('rejects with the reason when aborted', async () => {
            const { abortSignal, stream } = createAbortedStream();

            await expect(convertStream(stream, { abortSignal, columnConfigs: [] })).rejects.toThrow('Stopped.');
        });
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function createStream(...chunks: string[]): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    return createByteStream(...chunks.map((chunk) => encoder.encode(chunk)));
}

function createByteStream(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    return new ReadableStream({
        start(controller): void {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
        }
    });
}

// A stream that hands over one record and stays open, with a signal that is aborted once the read has started.
function createAbortedStream(cancel?: () => void): { abortSignal: AbortSignal; stream: ReadableStream<Uint8Array> } {
    const abortController = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
        start(controller): void {
            controller.enqueue(new TextEncoder().encode('a\n'));
        },
        ...(cancel != null && { cancel })
    });
    setTimeout(() => {
        abortController.abort(new Error('Stopped.'));
    }, 0);
    return { abortSignal: abortController.signal, stream };
}

async function parseStream(stream: ReadableStream<Uint8Array>, options: Partial<ParseStreamOptions> = {}): Promise<{ chunks: ParsedRecord[][]; summary: ParseStreamSummary }> {
    const chunks: ParsedRecord[][] = [];
    const parsing = new Tool(TOOL_CONFIGS).parseStream(stream, { ...PARSE_STREAM_OPTIONS, ...options });
    let result = await parsing.next();
    while (result.done !== true) {
        chunks.push(result.value.records);
        result = await parsing.next();
    }
    return { chunks, summary: result.value };
}

// The preview's text as the bytes the parser is given, in UTF-8 unless a test says otherwise.
function parsePreview(
    text: string | Uint8Array,
    isComplete: boolean,
    options: Partial<Parameters<Tool['parsePreview']>[1]> = {}
): Promise<ParsePreviewResult> {
    const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    return new Tool(TOOL_CONFIGS).parsePreview(bytes, { dataFormatId: 'dtv', encodingId: 'utf-8', isComplete, valueDelimiterIds: [','], ...options });
}

async function auditStream(stream: ReadableStream<Uint8Array>, options: Partial<AuditStreamOptions> = {}): Promise<{ recordCounts: number[]; streamAudit: StreamAudit }> {
    const recordCounts: number[] = [];
    const auditing = new Tool(TOOL_CONFIGS).auditStream(stream, { ...AUDIT_STREAM_OPTIONS, ...options });
    let result = await auditing.next();
    while (result.done !== true) {
        recordCounts.push(result.value.recordCount);
        result = await auditing.next();
    }
    return { recordCounts, streamAudit: result.value };
}

async function convertStream(
    stream: ReadableStream<Uint8Array>,
    options: Partial<ConvertStreamOptions> & Pick<ConvertStreamOptions, 'columnConfigs'>
): Promise<{ chunks: ConvertedRecordsChunk[]; summary: ParseStreamSummary }> {
    const chunks: ConvertedRecordsChunk[] = [];
    const converting = new Tool(TOOL_CONFIGS).convertStream(stream, { ...PARSE_STREAM_OPTIONS, hasHeaders: true, valueDelimiterId: ';', ...options });
    let result = await converting.next();
    while (result.done !== true) {
        chunks.push(result.value);
        result = await converting.next();
    }
    return { chunks, summary: result.value };
}

// A column with only what a test says about how it is read.
function buildColumn(overrides: Partial<ColumnReadingConfig> & Pick<ColumnReadingConfig, 'dataTypeId'>): ColumnReadingConfig {
    return { dataSubtypeId: undefined, dateOrderId: undefined, decimalSeparatorId: undefined, description: {}, id: 'column', label: {}, ...overrides } as ColumnReadingConfig;
}

// Each column's values, one for each record.
function listChunkValues({ columns, recordCount }: ConvertedRecordsChunk): StoreValue[][] {
    return columns.map((column) => listConvertedValues(column, recordCount));
}

// Columns of values turned into records of values.
function transpose(columns: StoreValue[][]): StoreValue[][] {
    return (columns[0] ?? []).map((_, recordIndex) => columns.map((column) => column[recordIndex] ?? null));
}
