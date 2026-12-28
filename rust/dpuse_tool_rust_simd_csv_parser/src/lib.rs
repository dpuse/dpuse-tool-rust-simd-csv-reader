//! The DPUse delimited text parser that reads with `simd-csv` alone. This crate is the record parser: it splits the
//! bytes the browser hands over, a chunk at a time, into records. The audit and the conversion that read through it
//! are in `dpuse-reader-shared`, which every DPUse parser shares.

use std::borrow::Cow;

use dpuse_reader_shared::{RecordAuditor, RecordBatch, RecordConverter, RecordCounts, RecordIssue, RecordSource, serialize_issues};
use memchr::{memchr_iter, memchr2_iter};
use simd_csv::{TotalReaderBuilder, unescape};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn init() {
    // Install better panic messages so JavaScript receives meaningful errors.
    console_error_panic_hook::set_once();
}

/// Reads delimited text a chunk at a time and returns every record, the header included, exactly as `simd-csv` splits
/// it. Nothing is checked or put right afterwards, so the read keeps all of the speed `simd-csv` has, and differs from
/// DPUse's other delimited text parsers where `simd-csv` does:
///
/// - A blank line is skipped. It is not a record, and is counted as an empty line.
/// - Only `\n` and `\r\n` end a line. A `\r` by itself is text in the value it is in, except at the start of a record,
///   where it is skipped.
/// - A quote anywhere in a value opens a quoted run, in which delimiters and line endings are text, up to the next
///   quote. So a stray quote joins what follows to its value, to the end of the text if no quote follows.
/// - Only a value that both starts and ends with a quote is unquoted. Any other keeps its quotes as text.
/// - No issue is ever reported and no record is left out.
///
/// `simd-csv` reads text it is handed whole, so the record a chunk ends in is held until a chunk ends it, and is then
/// read with that chunk. Text is only handed over when it is known to hold the end of its first record, because
/// `simd-csv` reads a text's first record twice and would start the second read inside a quote the first left open.
#[wasm_bindgen]
pub struct RecordParser {
    delimiter: u8,
    pending_bytes: Vec<u8>, // The record the last chunk ended in, and any chunks since that did not end it.
    is_pending_quoted: bool, // The pending bytes end inside a quoted run, where a line ending is text.
    joined_bytes: Vec<u8>, // Working storage for the pending bytes joined to the next chunk.
    is_item_start: bool, // Nothing has been read yet, so the next text read starts the item.
    first_record_value_count: Option<u32>,
    last_byte: u8,
    blank_line_count: u32,
    counts: RecordCounts,
    batch: RecordBatch,
}

const BYTE_ORDER_MARK: [u8; 3] = [0xEF, 0xBB, 0xBF];
const SHIELD: u8 = b'x';
const QUOTE: u8 = b'"';
const REPLACEMENT_CHARACTER: char = '\u{FFFD}';

#[wasm_bindgen]
impl RecordParser {
    #[wasm_bindgen(constructor)]
    pub fn new(delimiter: u8) -> RecordParser {
        RecordParser {
            delimiter,
            pending_bytes: Vec::new(),
            is_pending_quoted: false,
            joined_bytes: Vec::new(),
            is_item_start: true,
            first_record_value_count: None,
            last_byte: 0,
            blank_line_count: 0,
            counts: RecordCounts::default(),
            batch: construct_batch(0, 0, 0),
        }
    }

    #[wasm_bindgen(js_name = pushChunk)]
    pub fn push_chunk(&mut self, chunk: &[u8]) -> RecordBatch {
        let Some(&last_byte) = chunk.last() else {
            return self.take_batch();
        };
        self.last_byte = last_byte;
        self.counts.byte_count += chunk.len() as f64;
        self.counts.line_count += memchr_iter(b'\n', chunk).count() as u32;
        // A chunk that does not end the pending record is held without being read. Otherwise a long record, or text
        // with a quote that is never closed, would be read again from its start with every chunk.
        let (holds_record_end, is_quoted_at_end) = find_record_end(chunk, self.is_pending_quoted);
        if !holds_record_end {
            self.pending_bytes.extend_from_slice(chunk);
            self.is_pending_quoted = is_quoted_at_end;
        } else if self.pending_bytes.is_empty() {
            let read_count = self.read_records(chunk, chunk.len(), false);
            self.hold_pending_bytes(&chunk[read_count..]);
        } else {
            let mut joined_bytes = core::mem::take(&mut self.joined_bytes);
            joined_bytes.clear();
            joined_bytes.extend_from_slice(&self.pending_bytes);
            joined_bytes.extend_from_slice(chunk);
            let read_count = self.read_records(&joined_bytes, joined_bytes.len(), false);
            self.hold_pending_bytes(&joined_bytes[read_count..]);
            self.joined_bytes = joined_bytes; // Kept for its storage.
        }
        self.take_batch()
    }

    /// Ends the read. The text's last record has no line ending after it when the text is the whole item. A preview
    /// cut short stops part way through its last record, so that record is left out. Otherwise a preview of the first
    /// 64 KB would count one record more than the same text read again, which ends at its last line ending.
    pub fn finish(&mut self, is_complete: bool) -> RecordBatch {
        let mut pending_bytes = core::mem::take(&mut self.pending_bytes);
        if is_complete && self.is_pending_quoted {
            // The last record ends inside a quoted run, which `simd-csv` reads to the end of the text, less a final line
            // ending. The run is closed with a quote, so the record's second read starts outside it, and the quote is
            // then left out of the record's last value.
            let text_length = pending_bytes.strip_suffix(b"\n").map_or(pending_bytes.len(), |bytes| bytes.strip_suffix(b"\r").unwrap_or(bytes).len());
            pending_bytes.truncate(text_length);
            pending_bytes.push(QUOTE);
            self.read_records(&pending_bytes, text_length, true);
        } else if is_complete {
            self.read_records(&pending_bytes, pending_bytes.len(), true);
        }
        if self.counts.byte_count > 0.0 {
            self.counts.line_count += 1; // The last line, even an empty one after a final line ending, as DPUse's other parsers count it.
        }
        self.take_batch()
    }

    /// The blank lines `simd-csv` skipped, and the empty line after a final line ending, which DPUse's other parsers
    /// count too.
    #[wasm_bindgen(getter, js_name = emptyLineCount)]
    pub fn empty_line_count(&self) -> u32 {
        self.blank_line_count + u32::from(self.last_byte == b'\n')
    }

    #[wasm_bindgen(getter, js_name = byteCount)]
    pub fn byte_count(&self) -> f64 {
        self.counts.byte_count
    }

    /// Always 0, because this parser leaves no line out as a comment. Every parser's summary carries the count.
    #[wasm_bindgen(getter, js_name = commentLineCount)]
    pub fn comment_line_count(&self) -> u32 {
        self.counts.comment_line_count
    }

    #[wasm_bindgen(getter, js_name = lineCount)]
    pub fn line_count(&self) -> u32 {
        self.counts.line_count
    }

    #[wasm_bindgen(getter, js_name = nonUniformRecordCount)]
    pub fn non_uniform_record_count(&self) -> u32 {
        self.counts.non_uniform_record_count
    }

    #[wasm_bindgen(getter, js_name = recordCount)]
    pub fn record_count(&self) -> u32 {
        self.counts.record_count
    }

    /// Always 0, because `simd-csv` reads any text without complaint and this parser checks nothing itself.
    #[wasm_bindgen(getter, js_name = issueCount)]
    pub fn issue_count(&self) -> u32 {
        0
    }

    /// The characters decoding put in place of bytes that are not text, in the values read.
    #[wasm_bindgen(getter, js_name = replacementCharacterCount)]
    pub fn replacement_character_count(&self) -> u32 {
        self.counts.replacement_character_count
    }

    /// Always an empty list, because no issue is ever reported.
    #[wasm_bindgen(js_name = takeIssues)]
    pub fn take_issues(&mut self) -> Result<JsValue, JsValue> {
        serialize_issues(Vec::new())
    }
}

impl RecordParser {
    // Reads the records in text that starts at the start of a record, and returns how many bytes were read. Unless the
    // text is the last of the item, a record with no line ending after it is not read, because it may not be whole.
    // The text is the first 'text_length' bytes of the input, which is all of it unless a quote was added to close it.
    fn read_records(&mut self, input: &[u8], text_length: usize, is_final: bool) -> usize {
        // `simd-csv` leaves out a byte order mark at the start of any text it is handed, and then skips a blank line or
        // a carriage return after it. Only the mark at the start of the item is one. Any other is the start of a value,
        // so the text is read with a letter before it, which is then left out of that value.
        if !self.is_item_start && input.starts_with(&BYTE_ORDER_MARK) {
            let mut shielded_input = Vec::with_capacity(input.len() + 1);
            shielded_input.push(SHIELD);
            shielded_input.extend_from_slice(input);
            return self.read_text(&shielded_input, text_length + 1, is_final, true).saturating_sub(1);
        }
        self.read_text(input, text_length, is_final, false)
    }

    // Reads the records in the text. A shielded text starts with a letter that is not part of its first value.
    fn read_text(&mut self, input: &[u8], text_length: usize, is_final: bool, is_shielded: bool) -> usize {
        // `simd-csv` reads a text's first record twice, and starts the second read inside a quoted run when the first
        // ended in one. So text whose first record has no end yet is not read. Blank lines come before that record.
        let mark_length = if self.is_item_start && input.starts_with(&BYTE_ORDER_MARK) { BYTE_ORDER_MARK.len() } else { 0 };
        let blank_length = input[mark_length..].iter().take_while(|&&byte| byte == b'\r' || byte == b'\n').count();
        let first_record = &input[mark_length + blank_length..];
        if !is_final && !first_record.is_empty() && !find_record_end(first_record, false).0 {
            return 0;
        }
        // Where the text's last record ends, if nothing but line endings follows it.
        let content_end = input[..text_length].iter().rposition(|&byte| byte != b'\r' && byte != b'\n').map_or(0, |index| index + 1);
        // The text is checked once, many bytes at a time, so that a value read straight from it is not checked again. It
        // can end part way through a character, so the check stops at the first byte that is not valid.
        let text = match std::str::from_utf8(input) {
            Ok(text) => text,
            Err(error) => std::str::from_utf8(&input[..error.valid_up_to()]).unwrap_or(""),
        };
        let mut reader = TotalReaderBuilder::new().delimiter(self.delimiter).quote(QUOTE).has_headers(false).from_bytes(input);
        let mut read_count = 0;
        let mut is_record_unread = false;
        while let Some(record) = reader.read_zero_copy_byte_record() {
            // The record is a slice of the text, so where it starts says what `simd-csv` skipped before it.
            let record_bytes = record.as_slice();
            let record_start = record_bytes.as_ptr() as usize - input.as_ptr() as usize;
            let record_end = record_start + record_bytes.len();
            let line_ending_length = match &input[record_end..] {
                [b'\n', ..] => 1,
                [b'\r', b'\n', ..] => 2,
                [] if is_final => 0,
                _ => {
                    is_record_unread = true;
                    break;
                }
            };
            // The text's last record may end inside a quoted run, where `simd-csv` stops for want of more text and
            // leaves off a final line ending that is part of the run. Such a record is not whole.
            if !is_final && record_end >= content_end && memchr_iter(QUOTE, record_bytes).count() % 2 == 1 {
                is_record_unread = true;
                break;
            }
            self.blank_line_count += memchr_iter(b'\n', &input[read_count..record_start]).count() as u32;
            let mut value_count = 0;
            let mut value_start = record_start + usize::from(is_shielded && record_start == 0);
            let mut value_end = record_start;
            for cell in record.iter() {
                value_end += cell.len();
                let text_value_end = value_end.min(text_length);
                self.push_value(&input[value_start..text_value_end], text.get(value_start..text_value_end));
                value_start = value_end + 1;
                value_end = value_start;
                value_count += 1;
            }
            match self.first_record_value_count {
                None => self.first_record_value_count = Some(value_count),
                Some(count) if count != value_count => self.counts.non_uniform_record_count += 1,
                Some(_) => {}
            }
            self.batch.record_value_counts.push(value_count);
            self.counts.record_count += 1;
            read_count = record_end + line_ending_length;
        }
        // With every record read, whatever follows the last one is blank lines, which `simd-csv` skipped.
        if !is_record_unread {
            self.blank_line_count += memchr_iter(b'\n', &input[read_count.min(text_length)..text_length]).count() as u32;
            read_count = input.len();
        }
        if read_count > 0 {
            self.is_item_start = false;
        }
        read_count
    }

    // Holds the bytes after the last record read, which are the start of a record. They end inside a quoted run when
    // they hold an odd number of quotes, because `simd-csv` opens or closes a run at every quote.
    fn hold_pending_bytes(&mut self, bytes: &[u8]) {
        self.is_pending_quoted = memchr_iter(QUOTE, bytes).count() % 2 == 1;
        self.pending_bytes.clear();
        self.pending_bytes.extend_from_slice(bytes);
    }

    // Adds a value as `simd-csv` gives it: without its quotes when it starts and ends with one, and then with each
    // escaped pair of quotes as one quote. 'text' is the same value where the text is known to be valid there.
    fn push_value(&mut self, bytes: &[u8], text: Option<&str>) {
        let is_quoted = bytes.len() >= 2 && bytes[0] == QUOTE && bytes[bytes.len() - 1] == QUOTE;
        if !is_quoted {
            self.push_text(bytes, text, false);
            return;
        }
        let quoted_bytes = &bytes[1..bytes.len() - 1];
        match unescape(quoted_bytes, QUOTE) {
            Cow::Borrowed(_) => self.push_text(quoted_bytes, text.map(|text| &text[1..text.len() - 1]), true),
            Cow::Owned(unescaped_bytes) => self.push_text(&unescaped_bytes, None, true),
        }
    }

    // Bytes that have not been checked are almost always valid UTF-8, which 'from_utf8' checks many bytes at a time.
    // 'from_utf8_lossy' checks a byte at a time, so it only converts a value that is not.
    fn push_text(&mut self, bytes: &[u8], text: Option<&str>, is_quoted: bool) {
        match text.or_else(|| std::str::from_utf8(bytes).ok()) {
            Some(text) => self.batch.text.push_str(text),
            None => self.batch.text.push_str(&String::from_utf8_lossy(bytes)),
        }
        self.batch.value_ends.push(self.batch.text.len() as u32);
        self.batch.value_quoted.push(u8::from(is_quoted));
    }

    // The next batch will hold about as much as this one, so its parts start with the room, not regrow to it.
    fn take_batch(&mut self) -> RecordBatch {
        if !self.batch.text.is_ascii() {
            self.counts.replacement_character_count += self.batch.text.matches(REPLACEMENT_CHARACTER).count() as u32;
        }
        let next_batch = construct_batch(self.batch.text.len(), self.batch.value_ends.len(), self.batch.record_value_counts.len());
        core::mem::replace(&mut self.batch, next_batch)
    }
}

// Whether the bytes hold the end of a record, and whether they end inside a quoted run, for bytes that start inside
// one when 'is_quoted' is set. `simd-csv` opens or closes a run at every quote, and ends a record at a line feed
// outside a run. The search stops at the first record end, which in most text is within the first line.
fn find_record_end(bytes: &[u8], is_quoted: bool) -> (bool, bool) {
    let mut is_quoted = is_quoted;
    for index in memchr2_iter(QUOTE, b'\n', bytes) {
        if bytes[index] == QUOTE {
            is_quoted = !is_quoted;
        } else if !is_quoted {
            return (true, false);
        }
    }
    (false, is_quoted)
}

fn construct_batch(text_capacity: usize, value_capacity: usize, record_capacity: usize) -> RecordBatch {
    RecordBatch {
        text: String::with_capacity(text_capacity),
        value_ends: Vec::with_capacity(value_capacity),
        value_quoted: Vec::with_capacity(value_capacity),
        record_value_counts: Vec::with_capacity(record_capacity),
    }
}

// The auditor and the converter read through this, so they are the same code in every parser.
impl RecordSource for RecordParser {
    fn push_chunk(&mut self, chunk: &[u8]) -> RecordBatch {
        RecordParser::push_chunk(self, chunk)
    }

    fn finish(&mut self, is_complete: bool) -> RecordBatch {
        RecordParser::finish(self, is_complete)
    }

    fn counts(&self) -> RecordCounts {
        RecordCounts { empty_line_count: self.empty_line_count(), ..self.counts }
    }

    fn take_issues(&mut self) -> Vec<RecordIssue> {
        Vec::new()
    }
}

/// An auditor that reads with this parser. 'holds_leading_record' keeps the first record out of the counts until the
/// auditor is told whether it is data.
#[wasm_bindgen(js_name = createRecordAuditor)]
pub fn create_record_auditor(delimiter: u8, holds_leading_record: bool) -> RecordAuditor {
    RecordAuditor::new(Box::new(RecordParser::new(delimiter)), holds_leading_record)
}

/// A converter that reads with this parser. 'kinds' says how each column is read and 'source_indexes' which value of
/// a record it reads. 'skips_leading_record' leaves out a header, and records are gathered until there are
/// 'records_per_batch' of them.
#[wasm_bindgen(js_name = createRecordConverter)]
pub fn create_record_converter(delimiter: u8, skips_leading_record: bool, kinds: &[u16], source_indexes: &[u32], records_per_batch: u32) -> RecordConverter {
    RecordConverter::new(Box::new(RecordParser::new(delimiter)), skips_leading_record, kinds, source_indexes, records_per_batch)
}
