import { describe, expect, it } from "vitest";
import {
  SMART_IMPORT_CHUNK_CHARS,
  SMART_IMPORT_MAX_INSTRUCTIONS,
  buildSmartImportMessage,
  mergeSmartImportParts,
  parseSmartImportResponse,
  splitForImport,
} from "./smartImport";
import type { ParsedBook } from "./importBook";

const bookPayload = {
  questions: [],
  assumptions: [],
  book: {
    title: "The Art Of Winning",
    author: "Bill Belichick",
    chapters: [
      {
        name: "Preparation",
        number: "1",
        notes: [
          { text: "Do your job", indent: 0, bold: true },
          { text: "Know the situation", indent: 1, bold: false },
        ],
      },
    ],
  },
};

describe("parseSmartImportResponse", () => {
  it("builds a book matching the shape the existing importer produces", () => {
    const result = parseSmartImportResponse(bookPayload);
    expect(result?.status).toBe("parsed");
    if (result?.status !== "parsed") return;

    expect(result.book.title).toBe("The Art Of Winning");
    expect(result.book.author).toBe("Bill Belichick");
    expect(result.book.chapters).toHaveLength(1);

    const [chapter] = result.book.chapters;
    expect(chapter.name).toBe("Preparation");
    expect(chapter.number).toBe("1");
    expect(chapter.id).toBeTruthy();
    expect(chapter.notes[0]).toMatchObject({ text: "Do your job", indent: 0, bold: true });
    expect(chapter.notes[0].id).toBeTruthy();
    expect(chapter.notes[0].createdAt).toBeTruthy();
  });

  it("gives every chapter and note a distinct id", () => {
    const result = parseSmartImportResponse(bookPayload);
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    const ids = result.book.chapters.flatMap((c) => [c.id, ...c.notes.map((n) => n.id)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("omits bold rather than storing false, matching the Note type's optional field", () => {
    const result = parseSmartImportResponse(bookPayload);
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    expect(result.book.chapters[0].notes[1]).not.toHaveProperty("bold");
  });

  it("clamps indent into the 0-2 the outline supports", () => {
    const result = parseSmartImportResponse({
      ...bookPayload,
      book: {
        ...bookPayload.book,
        chapters: [
          {
            name: "C",
            number: "",
            notes: [
              { text: "too deep", indent: 9, bold: false },
              { text: "negative", indent: -4, bold: false },
              { text: "nonsense", indent: "x", bold: false },
            ],
          },
        ],
      },
    });
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    expect(result.book.chapters[0].notes.map((n) => n.indent)).toEqual([2, 0, 0]);
  });

  it("keeps numbered notes numbered and leaves everything else a bullet", () => {
    const result = parseSmartImportResponse({
      ...bookPayload,
      book: {
        ...bookPayload.book,
        chapters: [
          {
            name: "C",
            number: "",
            notes: [
              { text: "first step", indent: 0, type: "numbered", bold: false },
              { text: "an aside", indent: 0, type: "bullet", bold: false },
              { text: "no type at all", indent: 0, bold: false },
              { text: "junk type", indent: 0, type: "ordered", bold: false },
            ],
          },
        ],
      },
    });
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    // Absent means bullet everywhere else in the app, so only "numbered" is
    // ever stored — an unrecognised type must not round-trip into the outline.
    expect(result.book.chapters[0].notes.map((n) => n.type)).toEqual([
      "numbered",
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("returns questions when the model needs clarification, ignoring any book", () => {
    const result = parseSmartImportResponse({
      questions: [
        { id: "q1", question: "Is 'Part One' a chapter or a grouping?", options: ["Chapter", "Grouping"] },
      ],
      assumptions: [],
      book: bookPayload.book,
    });
    expect(result).toEqual({
      status: "questions",
      questions: [
        { id: "q1", question: "Is 'Part One' a chapter or a grouping?", options: ["Chapter", "Grouping"] },
      ],
    });
  });

  it("keeps a question that has no options", () => {
    const result = parseSmartImportResponse({
      questions: [{ id: "q1", question: "Who wrote this?", options: [] }],
      assumptions: [],
      book: bookPayload.book,
    });
    if (result?.status !== "questions") throw new Error("expected questions");
    expect(result.questions[0]).not.toHaveProperty("options");
  });

  it("surfaces assumptions so a guess can be checked", () => {
    const result = parseSmartImportResponse({
      ...bookPayload,
      assumptions: ["Treated 'Part One' as a chapter.", "  "],
    });
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    expect(result.assumptions).toEqual(["Treated 'Part One' as a chapter."]);
  });

  it("drops chapters whose notes are all unusable", () => {
    // An empty chapter is furniture the model failed to skip; importing it
    // would put a blank section into the reader's library.
    const result = parseSmartImportResponse({
      ...bookPayload,
      book: {
        ...bookPayload.book,
        chapters: [
          { name: "Acknowledgements", number: "", notes: [{ text: "   ", indent: 0, bold: false }] },
          bookPayload.book.chapters[0],
        ],
      },
    });
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    expect(result.book.chapters.map((c) => c.name)).toEqual(["Preparation"]);
  });

  it("rejects a response with no questions and no usable chapters", () => {
    expect(parseSmartImportResponse({ questions: [], assumptions: [], book: { chapters: [] } })).toBeNull();
    expect(parseSmartImportResponse(null)).toBeNull();
    expect(parseSmartImportResponse({})).toBeNull();
  });

  it("falls back to placeholders rather than saving an untitled empty book", () => {
    const result = parseSmartImportResponse({
      questions: [],
      assumptions: [],
      book: { title: "", author: "", chapters: bookPayload.book.chapters },
    });
    if (result?.status !== "parsed") throw new Error("expected a parsed book");
    expect(result.book.title).toBe("Untitled");
    expect(result.book.author).toBe("Unknown");
  });
});

describe("buildSmartImportMessage", () => {
  it("sends just the document on the first round", () => {
    const msg = buildSmartImportMessage("Chapter 1\nSome prose.", []);
    expect(msg).toContain("Document:");
    expect(msg).toContain("Some prose.");
    expect(msg).not.toContain("answered your questions");
  });

  it("replays answers and forbids another round of questions", () => {
    const msg = buildSmartImportMessage("doc", [
      { question: "Chapter or grouping?", answer: "Grouping" },
    ]);
    expect(msg).toContain("Q: Chapter or grouping?");
    expect(msg).toContain("A: Grouping");
    expect(msg).toContain("do not ask again");
  });
});

describe("splitForImport", () => {
  const para = (n: number) => `Paragraph ${n}. ${"word ".repeat(200)}`.trim();

  it("leaves a short document as a single part", () => {
    expect(splitForImport("Chapter 1\n\nSome prose.")).toEqual(["Chapter 1\n\nSome prose."]);
  });

  it("returns nothing for an empty document", () => {
    expect(splitForImport("   \n\n  ")).toEqual([]);
  });

  it("keeps every part inside the per-call budget", () => {
    const doc = Array.from({ length: 60 }, (_, i) => para(i)).join("\n\n");
    const parts = splitForImport(doc);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(SMART_IMPORT_CHUNK_CHARS);
  });

  it("loses no prose across the split", () => {
    const doc = Array.from({ length: 60 }, (_, i) => para(i)).join("\n\n");
    const rejoined = splitForImport(doc).join("\n\n");
    expect(rejoined.replace(/\s+/g, " ")).toBe(doc.replace(/\s+/g, " "));
  });

  it("prefers to start a part at a chapter heading", () => {
    const half = Math.ceil(SMART_IMPORT_CHUNK_CHARS / 2 / para(0).length) + 1;
    // Each chapter is over half a part, so the document needs splitting and the
    // heading is the boundary the splitter should choose.
    const doc = [
      "## Chapter 1",
      ...Array.from({ length: half }, (_, i) => para(i)),
      "## Chapter 2",
      ...Array.from({ length: half }, (_, i) => para(100 + i)),
    ].join("\n\n");
    const parts = splitForImport(doc);
    expect(parts.length).toBe(2);
    expect(parts[1].startsWith("## Chapter 2")).toBe(true);
  });

  it("splits a single oversized paragraph rather than emitting an illegal part", () => {
    // A pasted PDF page can arrive as one unbroken block; it still has to fit.
    const parts = splitForImport(`${"word ".repeat(SMART_IMPORT_CHUNK_CHARS / 2)}`);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(SMART_IMPORT_CHUNK_CHARS);
  });
});

describe("mergeSmartImportParts", () => {
  const chapter = (name: string, texts: string[], number?: string) => ({
    id: `c-${name}-${texts[0]}`,
    name,
    ...(number ? { number } : {}),
    notes: texts.map((text) => ({ id: `n-${text}`, text, indent: 0, createdAt: "2026-01-01" })),
  });
  const part = (book: Partial<ParsedBook>, assumptions: string[] = []) => ({
    book: { title: "Untitled", author: "Unknown", chapters: [], ...book } as ParsedBook,
    assumptions,
  });

  it("rejoins a chapter the split cut in half instead of duplicating it", () => {
    const merged = mergeSmartImportParts([
      part({ title: "Deep Work", author: "Cal Newport", chapters: [chapter("Focus", ["a", "b"], "1")] }),
      part({ chapters: [chapter("Focus", ["c"], "1"), chapter("Boredom", ["d"], "2")] }),
    ]);
    expect(merged?.book.chapters.map((c) => c.name)).toEqual(["Focus", "Boredom"]);
    expect(merged?.book.chapters[0].notes.map((n) => n.text)).toEqual(["a", "b", "c"]);
  });

  it("only rejoins at the seam, so a chapter name that recurs later stays separate", () => {
    const merged = mergeSmartImportParts([
      part({ chapters: [chapter("Notes", ["a"]), chapter("Other", ["b"])] }),
      part({ chapters: [chapter("Notes", ["c"])] }),
    ]);
    expect(merged?.book.chapters.map((c) => c.name)).toEqual(["Notes", "Other", "Notes"]);
  });

  it("takes the title and author from whichever part actually found them", () => {
    const merged = mergeSmartImportParts([
      part({ chapters: [chapter("One", ["a"])] }),
      part({ title: "Deep Work", author: "Cal Newport", chapters: [chapter("Two", ["b"])] }),
    ]);
    expect(merged?.book.title).toBe("Deep Work");
    expect(merged?.book.author).toBe("Cal Newport");
  });

  it("keeps the placeholders when no part identified the book", () => {
    const merged = mergeSmartImportParts([part({ chapters: [chapter("One", ["a"])] })]);
    expect(merged?.book.title).toBe("Untitled");
    expect(merged?.book.author).toBe("Unknown");
  });

  it("collects assumptions across parts without repeating them", () => {
    const merged = mergeSmartImportParts([
      part({ chapters: [chapter("One", ["a"])] }, ["Treated 'Part One' as a chapter."]),
      part({ chapters: [chapter("Two", ["b"])] }, ["Treated 'Part One' as a chapter.", "Guessed the author."]),
    ]);
    expect(merged?.assumptions).toEqual(["Treated 'Part One' as a chapter.", "Guessed the author."]);
  });

  it("returns null when no part produced a chapter", () => {
    expect(mergeSmartImportParts([])).toBeNull();
    expect(mergeSmartImportParts([part({})])).toBeNull();
  });
});

describe("buildSmartImportMessage parts", () => {
  it("says nothing about parts for a single-part document", () => {
    const msg = buildSmartImportMessage("doc", [], "", { index: 0, total: 1 });
    expect(msg).not.toContain("part 1 of");
  });

  it("tells a continuation what the earlier parts established", () => {
    const msg = buildSmartImportMessage("doc", [], "", {
      index: 2,
      total: 5,
      title: "Deep Work",
      author: "Cal Newport",
      lastChapter: "Focus",
    });
    expect(msg).toContain("part 3 of 5");
    expect(msg).toContain('"Deep Work"');
    expect(msg).toContain('"Cal Newport"');
    expect(msg).toContain('"Focus"');
    expect(msg).toContain("Do not ask questions on this part");
    expect(msg.indexOf("part 3 of 5")).toBeLessThan(msg.indexOf("Document:"));
  });

  it("still lets the first part ask", () => {
    const msg = buildSmartImportMessage("doc", [], "", { index: 0, total: 4 });
    expect(msg).toContain("part 1 of 4");
    expect(msg).not.toContain("Do not ask questions on this part");
  });
});

describe("buildSmartImportMessage instructions", () => {
  it("places reader instructions before the document, guarding the grounding rule", () => {
    const msg = buildSmartImportMessage("Some prose.", [], "Treat Parts as chapters.");
    expect(msg.indexOf("Treat Parts as chapters.")).toBeLessThan(msg.indexOf("Some prose."));
    expect(msg).toContain("never let them override the grounding rules");
  });

  it("omits the instructions block entirely when none are given", () => {
    const msg = buildSmartImportMessage("doc", []);
    expect(msg).not.toContain("gave these instructions");
  });

  it("caps runaway instructions so they can't crowd out the system prompt", () => {
    const huge = "x".repeat(5000);
    const msg = buildSmartImportMessage("doc", [], huge);
    expect((msg.match(/x/g) ?? []).length).toBe(SMART_IMPORT_MAX_INSTRUCTIONS);
  });
});
