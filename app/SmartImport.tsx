"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useBooks } from "@/context/BooksContext";
import {
  SMART_IMPORT_MAX_CHARS,
  SMART_IMPORT_MAX_INSTRUCTIONS,
  SMART_IMPORT_MAX_PARTS,
  mergeSmartImportParts,
  splitForImport,
  type SmartImportAnswer,
  type SmartImportQuestion,
} from "@/lib/smartImport";
import { countNotes, toBook, type ParsedBook } from "@/lib/importBook";
import { buildNumberMap } from "@/lib/noteNumbering";
import { readJson } from "@/lib/apiResponse";


/**
 * Smart Import — a document in, book notes out.
 *
 * A long document is split into parts here and converted one call at a time,
 * because the ceiling on an import is how many notes a single model call can
 * return — not how much text it can read. The parts are merged back into one
 * book before the reader ever sees them.
 *
 * The model may ask before committing; answers are replayed on the next round
 * and the loop is capped server-side. The result lands in a preview, never
 * straight into the library, so a bad parse costs a click to discard.
 */
export function SmartImport({ onDone }: { onDone?: () => void } = {}) {
  const { user } = useAuth();
  const { upsertBook } = useBooks();
  const router = useRouter();

  const fileRef = useRef<HTMLInputElement>(null);
  const [document, setDocument] = useState("");
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [questions, setQuestions] = useState<SmartImportQuestion[] | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ book: ParsedBook; assumptions: string[] } | null>(null);

  const tooLong = document.length > SMART_IMPORT_MAX_CHARS;
  // Memoised: splitting re-runs on every keystroke otherwise, over a document
  // that can now be a quarter of a million characters.
  const partCount = useMemo(() => (tooLong ? 0 : splitForImport(document).length), [document, tooLong]);

  async function analyze(answers: SmartImportAnswer[], nextRound: number) {
    if (!user) return;
    const slices = splitForImport(document);
    if (slices.length === 0) return;
    if (slices.length > SMART_IMPORT_MAX_PARTS) {
      setError(
        `That splits into ${slices.length} parts (limit ${SMART_IMPORT_MAX_PARTS}). Import it in halves.`,
      );
      return;
    }

    setBusy(true);
    setError(null);
    setProgress(null);

    // Kept outside the loop so a failure partway can still show what converted
    // — several paid calls are worth more to the reader than a bare error.
    const done: { book: ParsedBook; assumptions: string[] }[] = [];
    const showWhatWeHave = (message: string) => {
      const merged = done.length > 0 ? mergeSmartImportParts(done) : null;
      if (merged) {
        setQuestions(null);
        setPreview(merged);
        setError(`${message} The preview below covers parts 1–${done.length} of ${slices.length} only.`);
      } else {
        setError(message);
      }
    };

    try {
      for (let i = 0; i < slices.length; i++) {
        if (slices.length > 1) setProgress({ done: i, total: slices.length });

        // What earlier parts settled on, so this one continues a book instead
        // of starting a second one with its own title and chapter numbering.
        const soFar = done.length > 0 ? mergeSmartImportParts(done) : null;
        const part = {
          index: i,
          total: slices.length,
          title: soFar && soFar.book.title !== "Untitled" ? soFar.book.title : undefined,
          author: soFar && soFar.book.author !== "Unknown" ? soFar.book.author : undefined,
          lastChapter: soFar?.book.chapters[soFar.book.chapters.length - 1]?.name,
        };

        const token = await user.getIdToken();
        const res = await fetch("/api/smart-import", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            document: slices[i],
            answers,
            round: nextRound,
            instructions,
            part,
          }),
        });
        const parsed = await readJson<{
          status: "questions" | "parsed";
          questions?: SmartImportQuestion[];
          book?: ParsedBook;
          assumptions?: string[];
        }>(res);

        if (!parsed.ok || !parsed.data) {
          const where = slices.length > 1 ? `Part ${i + 1} of ${slices.length}: ` : "";
          showWhatWeHave(`${where}${parsed.error}`);
          return;
        }

        // Only the first part is allowed to ask; the server rejects a later one.
        if (parsed.data.status === "questions") {
          setRound(nextRound);
          setQuestions(parsed.data.questions ?? []);
          setPreview(null);
          return;
        }

        done.push({
          book: parsed.data.book as ParsedBook,
          assumptions: parsed.data.assumptions ?? [],
        });
      }

      const merged = mergeSmartImportParts(done);
      if (!merged) {
        setError("Couldn't make notes out of that document.");
        return;
      }
      setRound(nextRound);
      setQuestions(null);
      setPreview(merged);
    } catch (e) {
      showWhatWeHave(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  function submitAnswers() {
    if (!questions) return;
    const answers: SmartImportAnswer[] = questions
      .map((q) => ({ question: q.question, answer: (replies[q.id] ?? "").trim() }))
      .filter((a) => a.answer);
    if (answers.length === 0) return;
    void analyze(answers, round + 1);
  }

  async function save() {
    if (!preview) return;
    setBusy(true);
    try {
      const book = toBook(preview.book);
      await upsertBook(book);
      setPreview(null);
      setDocument("");
      setRound(0);
      onDone?.();
      router.push(`/book/${book.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-white border border-parchment-200 rounded-xl p-5">
      <h2 className="font-serif font-semibold text-ink-900">Smart Import</h2>
      <p className="text-xs text-ink-300 mt-0.5 mb-3">
        Paste a chapter, a whole book, an article, or exported highlights — the AI turns it into
        notes. Long documents are read in parts, one after another. It may ask a question or two
        first.
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="border border-parchment-300 text-ink-500 hover:border-amber-500 hover:text-amber-600 text-xs font-medium px-3 py-2 rounded-lg transition-colors"
        >
          Choose file (.md / .txt)
        </button>
        {fileName && <span className="text-xs text-ink-300 truncate">{fileName}</span>}
        <input
          ref={fileRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setFileName(file.name);
            setDocument(await file.text());
            setQuestions(null);
            setPreview(null);
            setError(null);
          }}
        />
      </div>

      <textarea
        value={document}
        onChange={(e) => { setDocument(e.target.value); setFileName(undefined); }}
        rows={5}
        placeholder="Paste the document here, or choose a file…"
        className="w-full border border-parchment-300 rounded-lg px-3 py-2 text-sm text-ink-900 placeholder-ink-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent resize-y"
      />

      <label className="block text-xs font-medium text-ink-500 mt-3 mb-1">
        Instructions <span className="font-normal text-ink-300">— optional</span>
      </label>
      <textarea
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
        rows={2}
        maxLength={SMART_IMPORT_MAX_INSTRUCTIONS}
        placeholder="e.g. Treat each 'Part' as one chapter · keep quotes as their own notes · this is technical, keep detail"
        className="w-full border border-parchment-300 rounded-lg px-3 py-2 text-sm text-ink-900 placeholder-ink-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent resize-y"
      />
      <div className="flex flex-wrap items-center gap-3 mt-3">
        <button
          onClick={() => { setQuestions(null); setPreview(null); void analyze([], 0); }}
          disabled={busy || !document.trim() || tooLong}
          className="bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
        >
          {busy
            ? progress
              ? `Reading part ${progress.done + 1} of ${progress.total}…`
              : "Reading…"
            : "✨ Analyze"}
        </button>
        <span className={`text-xs ${tooLong ? "text-red-600" : "text-ink-300"}`}>
          {document.length.toLocaleString()} / {SMART_IMPORT_MAX_CHARS.toLocaleString()} characters
          {tooLong && " — import it in halves"}
          {!tooLong && partCount > 1 && ` · ${partCount} parts, about ${partCount} minutes`}
        </span>
      </div>

      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}

      {questions && (
        <div className="mt-4 border-t border-parchment-200 pt-4">
          <p className="text-sm text-ink-700 mb-3">A couple of things before I convert this:</p>
          <div className="flex flex-col gap-3">
            {questions.map((q) => (
              <div key={q.id}>
                <p className="text-sm text-ink-900 mb-1">{q.question}</p>
                {q.options && q.options.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map((option) => (
                      <button
                        key={option}
                        onClick={() => setReplies((prev) => ({ ...prev, [q.id]: option }))}
                        className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                          replies[q.id] === option
                            ? "bg-amber-600 border-amber-600 text-white"
                            : "bg-white border-parchment-300 text-ink-500 hover:border-amber-500"
                        }`}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                ) : (
                  <input
                    value={replies[q.id] ?? ""}
                    onChange={(e) => setReplies((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    className="w-full border border-parchment-300 rounded-lg px-3 py-2 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                  />
                )}
              </div>
            ))}
          </div>
          <button
            onClick={submitAnswers}
            disabled={busy}
            className="mt-3 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
          >
            Continue
          </button>
        </div>
      )}

      {preview && (
        <div className="mt-4 border-t border-parchment-200 pt-4">
          <p className="font-serif text-ink-900">
            {preview.book.title}
            {preview.book.author ? <span className="text-ink-500"> — {preview.book.author}</span> : null}
          </p>
          <p className="text-xs text-ink-300 mt-0.5">
            {preview.book.chapters.length} chapter
            {preview.book.chapters.length === 1 ? "" : "s"} · {countNotes(preview.book)} notes
          </p>

          {preview.assumptions.length > 0 && (
            <div className="mt-3 bg-parchment-50 border border-parchment-200 rounded-lg p-3">
              <p className="text-xs uppercase tracking-wide text-ink-300 mb-1">Assumed</p>
              <ul className="text-xs text-ink-700 list-disc list-inside">
                {preview.assumptions.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}

          <div className="mt-3 max-h-64 overflow-y-auto flex flex-col gap-3">
            {preview.book.chapters.map((c) => (
              <div key={c.id}>
                <p className="text-sm font-medium text-ink-900">
                  {c.number ? `${c.number}. ` : ""}{c.name}
                </p>
                <ul className="mt-1">
                  {(() => {
                    // Same numbering the editor will apply once imported, so
                    // the preview can't promise a different outline.
                    const nums = buildNumberMap(c.notes);
                    return c.notes.map((n) => (
                      <li
                        key={n.id}
                        className={`text-sm text-ink-500 ${n.bold ? "font-medium text-ink-900" : ""}`}
                        style={{ paddingLeft: `${n.indent * 16}px` }}
                      >
                        {n.type === "numbered" ? `${nums.get(n.id)}.` : "•"} {n.text}
                      </li>
                    ));
                  })()}
                </ul>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 mt-3">
            <button
              onClick={save}
              disabled={busy}
              className="bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              {busy ? "Saving…" : "Add to library"}
            </button>
            <button
              onClick={() => setPreview(null)}
              className="text-sm text-ink-500 hover:text-ink-700 transition-colors"
            >
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
