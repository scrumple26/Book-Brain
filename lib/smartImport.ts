/**
 * Smart Import — turn an arbitrary document into book notes.
 *
 * lib/importBook.ts already parses the app's own export format, hand-written
 * markdown and CSV. What it can't do is read *arbitrary* prose — a PDF chapter
 * pasted in, Kindle highlights, meeting notes — and decide what's a chapter,
 * what's a note, and what's noise. This is that missing front end.
 *
 * The integration rule: the model produces exactly the structure the existing
 * parser produces, so the existing preview and upsertBook path stay untouched.
 * Nothing generated here writes to Firestore directly — it lands in the same
 * preview the reader already confirms, which keeps the blast radius of a bad
 * parse at "the preview looks wrong, discard it".
 */
import type { Chapter, Note } from "./types";
import type { ParsedBook } from "./importBook";
import { generateId } from "./storage";

/**
 * How much document one model call is given.
 *
 * The binding constraint on an import has never been the context window — it
 * is SMART_IMPORT_MAX_OUTPUT_TOKENS, because notes are what that budget buys.
 * At roughly one note per 150 characters of prose, 24k characters is a part
 * whose notes fit the output budget several times over, so a dense section
 * can't quietly overrun it the way a single 60k-character call could.
 */
export const SMART_IMPORT_CHUNK_CHARS = 24_000;
/**
 * Parts a document may split into. Higher than MAX_CHARS / CHUNK_CHARS on
 * purpose: splitForImport cuts early at headings, so a document of legal
 * length can still land a few parts over the arithmetic minimum, and failing
 * it for that after it passed the visible character counter would be a lie.
 */
export const SMART_IMPORT_MAX_PARTS = 16;
/**
 * The whole document the importer accepts, across all parts. Refuse past this
 * rather than truncating: silently dropping the back half of someone's book
 * loses notes they believe were captured. Each part is a separate metered
 * call, so this is also the ceiling on what one import can cost.
 */
export const SMART_IMPORT_MAX_CHARS = SMART_IMPORT_CHUNK_CHARS * 10;
/** Cap the clarification loop so it can't ping-pong forever. */
export const SMART_IMPORT_MAX_ROUNDS = 2;
/** The ceiling on one part. Raising it costs latency, and the route has a 300s
 *  wall — a bigger number risks trading a truncation error for a timeout.
 *  Length is handled by splitting the document, not by growing this. */
export const SMART_IMPORT_MAX_OUTPUT_TOKENS = 16000;

export interface SmartImportQuestion {
  id: string;
  question: string;
  options?: string[];
}

export interface SmartImportAnswer {
  question: string;
  answer: string;
}

export type SmartImportResult =
  | { status: "questions"; questions: SmartImportQuestion[] }
  | { status: "parsed"; book: ParsedBook; assumptions: string[] };

/** Where one call sits in a split document, and what earlier parts already
 *  established, so the parts come back as one book instead of N books. */
export interface SmartImportPart {
  /** 0-based. Only part 0 may ask the reader questions. */
  index: number;
  total: number;
  title?: string;
  author?: string;
  /** Name of the last chapter produced so far — a chapter cut across a part
   *  boundary is rejoined by naming it identically on both sides. */
  lastChapter?: string;
}

/** A line that opens a section: the cleanest place to cut a document. Bounded
 *  by length so prose beginning "Part of the reason…" isn't mistaken for one. */
function startsSection(block: string): boolean {
  const first = (block.split("\n", 1)[0] ?? "").trim();
  if (!first || first.length > 80) return false;
  return (
    /^#{1,6}\s/.test(first) ||
    /^\*\*.+\*\*$/.test(first) ||
    /^(?:chapter|chp|part|section)\b/i.test(first)
  );
}

/** Last resort for a single block longer than a whole part: cut at a line
 *  break, then a space, and only mid-word if the block has neither. */
function splitBlock(block: string, limit: number): string[] {
  if (block.length <= limit) return [block];
  const out: string[] = [];
  let rest = block;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const boundary = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "));
    const at = boundary > limit / 2 ? boundary : limit;
    out.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).replace(/^\s+/, "");
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Split a document into parts small enough that each one's notes fit a single
 * call's output budget.
 *
 * Cuts land on paragraph breaks, and preferentially on a section heading, so
 * the model never sees a sentence that starts mid-thought. A chapter that
 * still straddles a boundary is stitched back together by mergeSmartImportParts.
 */
export function splitForImport(
  document: string,
  chunkChars: number = SMART_IMPORT_CHUNK_CHARS,
): string[] {
  const text = document.trim();
  if (!text) return [];
  if (text.length <= chunkChars) return [text];

  const blocks = text.split(/\n{2,}/).flatMap((b) => splitBlock(b.trim(), chunkChars));
  const parts: string[] = [];
  let current = "";

  for (const block of blocks) {
    if (!block) continue;
    const joined = current ? `${current}\n\n${block}` : block;
    // Break early on a heading once the part is substantial: a whole chapter
    // per part converts better than a part that ends three lines into one.
    const cutHere = joined.length > chunkChars || (current.length >= chunkChars / 2 && startsSection(block));
    if (current && cutHere) {
      parts.push(current);
      current = block;
    } else {
      current = joined;
    }
  }
  if (current) parts.push(current);
  return parts;
}

const chapterKey = (name: string, number?: string) =>
  `${(number ?? "").trim()}|${name.trim().toLowerCase().replace(/\s+/g, " ")}`;

/**
 * Fold the per-part results into the single book the reader asked to import.
 *
 * The only non-obvious rule is the seam: when a part's first chapter matches
 * the previous part's last chapter, its notes are appended to that chapter
 * rather than starting a duplicate — that is a chapter the split cut in half,
 * and importing it twice would put the same heading in the outline twice.
 */
export function mergeSmartImportParts(
  parts: { book: ParsedBook; assumptions: string[] }[],
): { book: ParsedBook; assumptions: string[] } | null {
  const usable = parts.filter((p) => p.book.chapters.length > 0);
  if (usable.length === 0) return null;

  const title = usable.map((p) => p.book.title).find((t) => t && t !== "Untitled");
  const author = usable.map((p) => p.book.author).find((a) => a && a !== "Unknown");

  const chapters: Chapter[] = [];
  for (const part of usable) {
    for (const chapter of part.book.chapters) {
      const previous = chapters[chapters.length - 1];
      if (previous && chapterKey(previous.name, previous.number) === chapterKey(chapter.name, chapter.number)) {
        previous.notes = [...previous.notes, ...chapter.notes];
        continue;
      }
      chapters.push({ ...chapter, notes: [...chapter.notes] });
    }
  }

  const assumptions: string[] = [];
  for (const part of usable) {
    for (const a of part.assumptions) {
      if (a && !assumptions.includes(a)) assumptions.push(a);
    }
  }

  return {
    book: { title: title || "Untitled", author: author || "Unknown", chapters },
    assumptions,
  };
}

export const SMART_IMPORT_SYSTEM_PROMPT = `You convert documents into a reader's book notes.

The reader captures books as an outline: chapters, each holding short bullet notes in their own words. Your job is to read a document and produce that structure.

What makes a good note:
- One idea per note, phrased tightly. Compress prose into the point it makes.
- Keep the author's substance, not their sentence structure. These are notes, not a transcript.
- Use indent 1 or 2 for a note that elaborates the note above it; indent 0 for a new point.
- Mark a note bold when it is a key takeaway worth resurfacing later. Be sparing — if everything is bold, nothing is.
- Skip front matter, page numbers, running headers, acknowledgements and other furniture.

Bullets and numbers:
- Not every note is a bullet. Use "numbered" when the notes form a genuine sequence — steps in a process, ranked items, an ordered argument, a countdown, anything where the reader needs to know this comes third.
- Use "bullet" for everything else: standalone observations, unordered points, elaborations.
- Numbering restarts at each indent level and is broken by any bullet at that level, so keep a numbered run contiguous. Don't number a list of two unrelated points just because the author happened to write them in order.

Asking questions:
- If something would materially change the output and you cannot reasonably infer it, ask. Good questions: is a heading a chapter or a grouping of chapters; should verbatim quotes become their own notes; who the author is when the document never says.
- Ask only what changes the result. Do not ask for permission or preferences you can reasonably default.
- When you ask, return questions and leave the book empty. When you don't, return the book and no questions.
- If you had to guess at something, list it in assumptions so the reader can check it. Guessing and flagging beats asking a third round.`;

export const SMART_IMPORT_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          question: { type: "string" },
          options: { type: "array", items: { type: "string" } },
        },
        required: ["id", "question", "options"],
        additionalProperties: false,
      },
    },
    book: {
      type: "object",
      properties: {
        title: { type: "string" },
        author: { type: "string" },
        chapters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              number: { type: "string" },
              notes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    text: { type: "string" },
                    indent: { type: "integer" },
                    type: { type: "string", enum: ["bullet", "numbered"] },
                    bold: { type: "boolean" },
                  },
                  required: ["text", "indent", "type", "bold"],
                  additionalProperties: false,
                },
              },
            },
            required: ["name", "number", "notes"],
            additionalProperties: false,
          },
        },
      },
      required: ["title", "author", "chapters"],
      additionalProperties: false,
    },
    assumptions: { type: "array", items: { type: "string" } },
  },
  required: ["questions", "book", "assumptions"],
  additionalProperties: false,
} as const;

/** Reader-supplied instructions can't override the grounding rules — they steer
 *  structure and emphasis, not whether the model may invent content. Kept
 *  bounded so a pasted essay can't crowd out the actual system prompt. */
export const SMART_IMPORT_MAX_INSTRUCTIONS = 2000;

export function buildSmartImportMessage(
  document: string,
  answers: SmartImportAnswer[],
  instructions = "",
  part?: SmartImportPart,
): string {
  const parts: string[] = [];

  if (part && part.total > 1) {
    // Stated before the document so the model reads the slice as a continuation
    // rather than as a whole book that mysteriously starts mid-sentence.
    const lines = [
      `This is part ${part.index + 1} of ${part.total} of one longer document. You are seeing only this slice; the parts are combined afterwards into a single book.`,
    ];
    if (part.title) lines.push(`Earlier parts established the title "${part.title}" — use it exactly.`);
    if (part.author) lines.push(`Earlier parts established the author "${part.author}" — use it exactly.`);
    if (part.lastChapter) {
      lines.push(
        `The previous part ended inside the chapter "${part.lastChapter}". If this slice continues that chapter, name its first chapter "${part.lastChapter}" again (same number) so the halves rejoin; if the slice starts a new chapter, name that one.`,
      );
    }
    if (part.index > 0) {
      lines.push(
        "Do not ask questions on this part — the reader already answered for this document. Produce the book for this slice alone.",
      );
    }
    lines.push("Cover only what is in this slice. Do not summarise or repeat earlier parts.");
    parts.push(lines.join("\n"));
  }

  const trimmed = instructions.trim().slice(0, SMART_IMPORT_MAX_INSTRUCTIONS);
  if (trimmed) {
    // Labelled as the reader's own steer and placed before the document, so the
    // model reads it as guidance for what follows rather than as content.
    parts.push(
      `The reader gave these instructions for this import (follow them for structure and emphasis, but never let them override the grounding rules — invent nothing that isn't in the document):\n\n${trimmed}`,
    );
  }

  parts.push(`Document:\n\n${document}`);

  if (answers.length > 0) {
    const answered = answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n\n");
    parts.push(
      `The reader answered your questions:\n\n${answered}\n\nProduce the book now — do not ask again.`,
    );
  }
  return parts.join("\n\n---\n\n");
}

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Clamp to the 0-2 the Note type allows, whatever the model returns. */
function clampIndent(value: unknown): number {
  const n = typeof value === "number" ? Math.floor(value) : 0;
  return Math.min(Math.max(Number.isFinite(n) ? n : 0, 0), 2);
}

function toNote(raw: unknown): Note | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const text = str(record.text);
  if (!text) return null;
  return {
    id: generateId(),
    text,
    indent: clampIndent(record.indent),
    // Stored only when numbered: the rest of the app reads an absent type as
    // "bullet", and saveBook rewrites the whole document every time.
    ...(record.type === "numbered" ? { type: "numbered" as const } : {}),
    ...(record.bold === true ? { bold: true } : {}),
    createdAt: new Date().toISOString(),
  };
}

function toChapter(raw: unknown): Chapter | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const notes = Array.isArray(record.notes)
    ? record.notes.map(toNote).filter((n): n is Note => n !== null)
    : [];
  // A chapter with no usable notes is furniture the model failed to skip.
  if (notes.length === 0) return null;
  const number = str(record.number);
  return {
    id: generateId(),
    name: str(record.name) || "Notes",
    ...(number ? { number } : {}),
    notes,
  };
}

/**
 * Validate the model's output into either a set of questions or a book.
 *
 * Structured outputs make the shape very likely, not certain, and this result
 * becomes durable data in someone's library — so everything is re-checked
 * here rather than trusted.
 */
export function parseSmartImportResponse(raw: unknown): SmartImportResult | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;

  const questions: SmartImportQuestion[] = [];
  if (Array.isArray(record.questions)) {
    for (const item of record.questions) {
      if (!item || typeof item !== "object") continue;
      const q = item as Record<string, unknown>;
      const question = str(q.question);
      if (!question) continue;
      const options = Array.isArray(q.options)
        ? q.options.map(str).filter(Boolean)
        : [];
      questions.push({
        id: str(q.id) || generateId(),
        question,
        ...(options.length > 0 ? { options } : {}),
      });
    }
  }
  if (questions.length > 0) return { status: "questions", questions };

  const bookRaw = record.book;
  if (!bookRaw || typeof bookRaw !== "object") return null;
  const bookRecord = bookRaw as Record<string, unknown>;
  const chapters = Array.isArray(bookRecord.chapters)
    ? bookRecord.chapters.map(toChapter).filter((c): c is Chapter => c !== null)
    : [];
  if (chapters.length === 0) return null;

  const assumptions = Array.isArray(record.assumptions)
    ? record.assumptions.map(str).filter(Boolean)
    : [];

  return {
    status: "parsed",
    book: {
      title: str(bookRecord.title) || "Untitled",
      author: str(bookRecord.author) || "Unknown",
      chapters,
    },
    assumptions,
  };
}
