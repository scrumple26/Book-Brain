"use client";

export const dynamic = "force-dynamic";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Book, BookStatus, bookStatus, isCourse, itemLabels, ItemKind, QuizCard } from "@/lib/types";
import { generateId } from "@/lib/storage";
import { highlight } from "@/lib/highlight";
import { Grade, isDue, schedule } from "@/lib/srs";
import { useAuth } from "@/context/AuthContext";
import { useBooks } from "@/context/BooksContext";
import { parseBooks, toBook, countNotes, type ParsedBook } from "@/lib/importBook";
import { useCapabilities } from "@/lib/useCapabilities";
import { SmartImport } from "@/app/SmartImport";
import { ReadingLogTab } from "@/app/ReadingLogTab";
import { QuizTab } from "@/app/QuizTab";

/** One shape for every nav control — same height, padding, and active state. */
const tabClass = (active: boolean) =>
  [
    "inline-flex items-center h-9 px-3.5 rounded-lg border text-sm font-medium transition-colors",
    active
      ? "bg-amber-600 text-white border-amber-600"
      : "bg-white text-ink-500 border-parchment-300 hover:border-amber-500 hover:text-amber-600",
  ].join(" ");

type ShelfView = "library" | "reading" | "wishlist" | "completed";
type MainTab = "books" | "courses" | "wishlist" | "quiz" | "dashboard" | "log";

function SignInScreen({ onSignIn, error }: { onSignIn: () => void; error: string | null }) {
  return (
    <div className="min-h-screen bg-parchment-50 flex items-center justify-center">
      <div className="text-center max-w-sm px-6">
        <p className="text-5xl mb-6">📖</p>
        <h1 className="font-serif text-3xl font-semibold text-ink-900 mb-2">Book Brain</h1>
        <p className="text-ink-500 text-sm mb-8">
          Your personal book notes library. Sign in to get started.
        </p>
        {error && (
          <p className="text-red-500 text-xs bg-red-50 border border-red-200 rounded-lg px-4 py-3 mb-4 text-left break-words">
            {error}
          </p>
        )}
        <button
          onClick={onSignIn}
          className="inline-flex items-center gap-3 bg-white border border-parchment-300 hover:border-amber-500 hover:shadow-md text-ink-800 text-sm font-medium px-6 py-3 rounded-xl transition-all"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
          </svg>
          Sign in with Google
        </button>
      </div>
    </div>
  );
}

function TagInput({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function addTag() {
    const val = input.trim().toLowerCase();
    if (!val || tags.includes(val)) { setInput(""); return; }
    onChange([...tags, val]);
    setInput("");
  }

  function removeTag(tag: string) {
    onChange(tags.filter((t) => t !== tag));
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(); }
    if (e.key === "Backspace" && !input && tags.length > 0) {
      onChange(tags.slice(0, -1));
    }
  }

  return (
    <div
      className="flex flex-wrap gap-1.5 min-h-[42px] w-full border border-parchment-300 rounded-lg px-3 py-2 bg-white focus-within:ring-2 focus-within:ring-amber-500 focus-within:border-transparent cursor-text"
      onClick={() => inputRef.current?.focus()}
    >
      {tags.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-1 bg-amber-100 text-amber-700 text-xs font-medium px-2 py-0.5 rounded-full">
          {tag}
          <button type="button" onClick={(e) => { e.stopPropagation(); removeTag(tag); }} className="hover:text-amber-900 leading-none">×</button>
        </span>
      ))}
      <input
        ref={inputRef}
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={addTag}
        placeholder={tags.length === 0 ? "Add tags… (Enter or comma)" : ""}
        className="flex-1 min-w-[80px] text-sm text-ink-900 placeholder-ink-300 outline-none bg-transparent"
      />
    </div>
  );
}

export default function Library() {
  const router = useRouter();
  const { user, loading, signInError, signIn, signOut } = useAuth();
  const capabilities = useCapabilities();
  const { books, loading: booksLoading, error: booksError, upsertBook, removeBook } = useBooks();
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [newTags, setNewTags] = useState<string[]>([]);
  const [dateCompleted, setDateCompleted] = useState("");
  const [newStatus, setNewStatus] = useState<BookStatus>("reading");
  const [newKind, setNewKind] = useState<ItemKind>("book");
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  // Which shelf is showing. "library" = everything you own (reading + completed).
  const [view, setView] = useState<ShelfView>("library");
  // Courses get their own shelf dropdown; the wishlist holds both kinds.
  const [courseView, setCourseView] = useState<ShelfView>("library");
  const [tab, setTab] = useState<MainTab>("books");
  // #6 cross-book interleaved spaced-repetition review.
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<{ bookId: string; card: QuizCard }[]>([]);
  const [reviewPos, setReviewPos] = useState(0);
  const [reviewShow, setReviewShow] = useState(false);

  // Import: paste or upload a Markdown / CSV file → preview → save as books
  const [showImport, setShowImport] = useState(false);
  const [importMode, setImportMode] = useState<"file" | "smart">("file");
  const [importText, setImportText] = useState("");
  const [importName, setImportName] = useState<string | undefined>(undefined);
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  const importPreview: ParsedBook[] = importText.trim() ? parseBooks(importText, importName) : [];

  function resetImport() {
    setImportText("");
    setImportName(undefined);
    setShowImport(false);
    if (importFileRef.current) importFileRef.current.value = "";
  }

  async function runImport() {
    if (!user || importPreview.length === 0 || importing) return;
    setImporting(true);
    try {
      for (const parsed of importPreview) {
        await upsertBook(toBook(parsed));
      }
      resetImport();
    } finally {
      setImporting(false);
    }
  }

  // Today, for defaulting a completion date when a book is shelved as done.
  const todayStr = new Date().toISOString().split("T")[0];

  // Feature 6: Resurfaced notes — weighted pick, refreshed after books load.
  const [randomNotes, setRandomNotes] = useState<{ text: string; bookTitle: string; chapterName: string; bold: boolean }[]>([]);
  const randomNotesPicked = useRef(false);
  function pickRandomNotes() {
    // Bias resurfacing toward notes whose book you shared a tag with the one you
    // last opened, so what's relevant to recent interest surfaces more.
    let lastBookTags = new Set<string>();
    try {
      const lastId = localStorage.getItem("bb:lastBook");
      const lastBook = lastId ? books.find((b) => b.id === lastId) : undefined;
      lastBookTags = new Set(lastBook?.tags ?? []);
    } catch { /* localStorage unavailable — no related-book boost */ }

    const pool: { text: string; bookTitle: string; chapterName: string; bold: boolean; score: number }[] = [];
    for (const b of books) {
      const status = bookStatus(b);
      const relatedToLast = lastBookTags.size > 0 && (b.tags ?? []).some((t) => lastBookTags.has(t));
      for (const c of b.chapters.filter((ch) => !ch.deleted)) {
        let mainBullet: string | null = null;
        for (const n of c.notes) {
          if ((n.indent ?? 0) === 0) mainBullet = n.text;
          const source = (n.indent ?? 0) > 0 && mainBullet !== null
            ? (mainBullet.length > 60 ? mainBullet.slice(0, 60) + "…" : mainBullet)
            : c.name;
          const bold = n.bold ?? false;
          // Score = jitter + signals, so the pick is weighted but still varies
          // on refresh: currently-reading books, key (bolded) points, and notes
          // related to what you last opened all rise to the top.
          let score = Math.random();
          if (status === "reading") score += 1.2;
          if (bold) score += 0.5;
          if (relatedToLast) score += 0.8;
          pool.push({ text: n.text, bookTitle: b.title, chapterName: source, bold, score });
        }
      }
    }
    if (pool.length === 0) return false;
    pool.sort((a, b) => b.score - a.score);
    setRandomNotes(pool.slice(0, 5).map(({ text, bookTitle, chapterName, bold }) => ({ text, bookTitle, chapterName, bold })));
    return true;
  }
  useEffect(() => {
    if (randomNotesPicked.current || booksLoading || books.length === 0) return;
    if (pickRandomNotes()) randomNotesPicked.current = true;
  }, [books, booksLoading]);

  function resetForm() {
    setTitle("");
    setAuthor("");
    setNewTags([]);
    setDateCompleted("");
    setNewStatus("reading");
    setShowForm(false);
  }

  // The add button follows the tab you're on: Courses adds a course.
  function openAddForm() {
    setNewKind(tab === "courses" ? "course" : "book");
    setShowForm(true);
  }

  // A course's instructor is optional (many are just a platform or nobody).
  const canAdd = !!title.trim() && (newKind === "course" || !!author.trim());

  async function addBook() {
    if (!user || !canAdd) return;
    const completed = newStatus === "completed";
    const book: Book = {
      id: generateId(),
      ...(newKind === "course" ? { kind: "course" as const } : {}),
      title: title.trim(),
      author: author.trim(),
      tags: newTags,
      status: newStatus,
      // A completion date only makes sense on the completed shelf.
      dateCompleted: completed ? (dateCompleted || todayStr) : undefined,
      createdAt: new Date().toISOString(),
      chapters: [],
    };
    resetForm();
    await upsertBook(book);
  }

  // Move a book between shelves; completing stamps today (keeping any existing
  // date), and leaving the completed shelf clears the completion date.
  async function moveBook(book: Book, status: BookStatus, e: React.MouseEvent) {
    e.stopPropagation();
    const updated: Book = {
      ...book,
      status,
      dateCompleted: status === "completed" ? (book.dateCompleted ?? todayStr) : undefined,
    };
    await upsertBook(updated);
  }

  async function handleDeleteBook(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    const b = books.find((x) => x.id === id);
    if (!confirm(`Delete this ${b ? itemLabels(b).noun : "book"} and all its notes?`)) return;
    await removeBook(id);
  }

  // Open a book, remembering it as the most recently opened so resurfacing can
  // bias toward related notes next time the library is shown.
  function openBook(id: string) {
    try { localStorage.setItem("bb:lastBook", id); } catch { /* ignore */ }
    router.push(`/book/${id}`);
  }

  // Feature 7: Reading log submit
  // Feature 7: Stats derived from readingLog
  const currentYear = new Date().getFullYear().toString();
  const currentMonth = new Date().toISOString().slice(0, 7); // YYYY-MM
  let totalPagesThisMonth = 0;
  let totalPagesThisYear = 0;
  const recentLogEntries: { date: string; pages: number; bookTitle: string }[] = [];
  for (const b of books) {
    for (const e of b.readingLog ?? []) {
      if (e.date.startsWith(currentMonth)) totalPagesThisMonth += e.pages;
      if (e.date.startsWith(currentYear)) totalPagesThisYear += e.pages;
      recentLogEntries.push({ date: e.date, pages: e.pages, bookTitle: b.title });
    }
  }
  recentLogEntries.sort((a, b) => b.date.localeCompare(a.date));
  const last5Entries = recentLogEntries.slice(0, 5);

  // Feature 8: Books completed this year chart
  // Books only: courses finished this year are counted separately below.
  const completedThisYear = books.filter((b) => !isCourse(b) && b.dateCompleted?.startsWith(currentYear));
  const coursesCompletedThisYear = books.filter((b) => isCourse(b) && b.dateCompleted?.startsWith(currentYear)).length;
  const monthCounts = Array.from({ length: 12 }, (_, i) => {
    const mm = String(i + 1).padStart(2, "0");
    return completedThisYear.filter((b) => b.dateCompleted?.startsWith(`${currentYear}-${mm}`)).length;
  });
  const maxMonthCount = Math.max(...monthCounts, 1);
  const MONTH_LABELS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

  // All unique tags across all books
  const allTags = Array.from(new Set(books.flatMap((b) => b.tags ?? []))).sort();

  // Shelf counts for the view tabs. "library" = everything except the wishlist.
  const countShelves = (items: Book[]) => ({
    library: items.filter((b) => bookStatus(b) !== "wishlist").length,
    reading: items.filter((b) => bookStatus(b) === "reading").length,
    wishlist: items.filter((b) => bookStatus(b) === "wishlist").length,
    completed: items.filter((b) => bookStatus(b) === "completed").length,
  });
  const shelfCounts = countShelves(books.filter((b) => !isCourse(b)));
  const courseCounts = countShelves(books.filter(isCourse));
  const wishlistCount = shelfCounts.wishlist + courseCounts.wishlist;

  // The Wishlist tab pins its own shelf (both kinds); otherwise the Books or
  // Courses dropdown decides, and each shows only its own kind.
  const shelf: ShelfView = tab === "wishlist" ? "wishlist" : tab === "courses" ? courseView : view;
  const showingCourses = tab === "courses";
  const filtered = books.filter((b) => {
    const status = bookStatus(b);
    const matchesKind = tab === "wishlist" || isCourse(b) === showingCourses;
    const matchesView =
      matchesKind && (shelf === "library" ? status !== "wishlist" : status === shelf);
    const matchesSearch =
      !search ||
      b.title.toLowerCase().includes(search.toLowerCase()) ||
      b.author.toLowerCase().includes(search.toLowerCase()) ||
      (b.tags ?? []).some((t) => t.toLowerCase().includes(search.toLowerCase()));
    const matchesTag = !activeTag || (b.tags ?? []).includes(activeTag);
    return matchesView && matchesSearch && matchesTag;
  });

  // Library-wide note search: the book grid matches title/author/tags only, so
  // an idea you captured but can't place by book was previously unfindable from
  // home. Scan every note's text across all books (data's already in memory).
  const NOTE_RESULT_LIMIT = 50;
  const q = search.trim().toLowerCase();
  const noteMatches = q
    ? books.flatMap((b) =>
        b.chapters
          .filter((c) => !c.deleted)
          .flatMap((c) =>
            c.notes
              .filter((n) => n.text.toLowerCase().includes(q))
              .map((n) => ({ note: n, book: b, chapter: c }))
          )
      )
    : [];

  // "On this day": notes captured on today's month/day in an earlier year.
  const now = new Date();
  const mmdd = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const onThisDay = books
    .flatMap((b) =>
      b.chapters
        .filter((c) => !c.deleted)
        .flatMap((c) =>
          c.notes.map((n) => ({ note: n, book: b, chapter: c, when: new Date(n.createdAt) }))
        )
    )
    .filter(
      ({ when }) =>
        !isNaN(when.getTime()) &&
        `${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}` === mmdd &&
        when.getFullYear() < now.getFullYear()
    )
    .sort((a, b) => b.when.getTime() - a.when.getTime());

  function yearsAgo(then: Date): string {
    const years = now.getFullYear() - then.getFullYear();
    return years === 1 ? "1 year ago" : `${years} years ago`;
  }

  // #6 all due flashcards across every book, for an interleaved review session.
  const dueCards = books.flatMap((b) =>
    (b.quizCards ?? []).filter((c) => isDue(c)).map((card) => ({ bookId: b.id, card }))
  );

  /** Open the review overlay on any set of cards, shuffled. Interleaving
   *  across books beats reviewing one deck at a time, so the shuffle is the
   *  point rather than a flourish. */
  function startReview(cards: { bookId: string; card: QuizCard }[]) {
    if (cards.length === 0) return;
    setReviewQueue([...cards].sort(() => Math.random() - 0.5));
    setReviewPos(0);
    setReviewShow(false);
    setReviewOpen(true);
  }

  function startDueReview() {
    startReview(dueCards);
  }

  async function gradeDueCard(grade: Grade) {
    const item = reviewQueue[reviewPos];
    if (item) {
      const b = books.find((x) => x.id === item.bookId);
      if (b) {
        await upsertBook({
          ...b,
          quizCards: (b.quizCards ?? []).map((c) => (c.id === item.card.id ? schedule(c, grade) : c)),
        });
      }
    }
    setReviewShow(false);
    setReviewPos((p) => p + 1);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-parchment-50 flex items-center justify-center">
        <p className="text-ink-300 text-sm">Loading…</p>
      </div>
    );
  }

  if (!user) return <SignInScreen onSignIn={signIn} error={signInError} />;

  return (
    <div className="min-h-screen bg-parchment-50">
      {/* Header */}
      <header className="border-b border-parchment-300 bg-parchment-100 px-6 py-5">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-2xl">📖</span>
            <h1 className="text-2xl font-semibold text-ink-900">Book Brain</h1>
          </div>
          <div className="flex items-center gap-3">
            {capabilities.has("hub") && (
              <Link
                href="/book-brain"
                className="flex items-center gap-1.5 border border-parchment-300 text-ink-500 hover:border-amber-500 hover:text-amber-600 text-sm font-medium px-3 py-2 rounded-lg transition-colors"
                title="Book Brain — AI over your notes"
              >
                <span className="text-base leading-none">🧠</span>
                <span className="hidden sm:inline">Book Brain</span>
              </Link>
            )}
            <Link href="/profile" className="flex items-center gap-2" title="Profile and usage">
              {user.photoURL && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.photoURL} alt={user.displayName ?? ""} className="w-8 h-8 rounded-full" />
              )}
              <span className="text-sm text-ink-500 hidden sm:block hover:text-amber-600 transition-colors">
                {user.displayName ?? user.email}
              </span>
            </Link>
            <button
              onClick={signOut}
              className="text-xs text-ink-300 hover:text-ink-700 border border-parchment-300 px-3 py-1.5 rounded-lg transition-colors"
            >
              Sign out
            </button>
            <button
              onClick={() => setShowImport(true)}
              className="flex items-center gap-2 border border-parchment-300 text-ink-500 hover:border-amber-500 hover:text-amber-600 text-sm font-medium px-4 py-2 rounded-lg transition-colors"
              title="Import notes from a Markdown or CSV file"
            >
              <span className="text-base leading-none">↑</span> Import
            </button>
            <button
              onClick={openAddForm}
              className="flex items-center gap-2 bg-amber-600 hover:bg-amber-500 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              <span className="text-base leading-none">+</span> {tab === "courses" ? "Add Course" : "Add Book"}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8">
        {/* Firestore error banner */}
        {booksError && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">
            <strong>Database error:</strong> {booksError}
            <br />
            <span className="text-xs text-red-500">Check your Firestore security rules in the Firebase Console.</span>
          </div>
        )}

        {/* Primary navigation. One row, one shape: Books is itself the shelf
            dropdown rather than a button welded to a select, so every item is
            the same control at the same height with the same active state. */}
        <div className="flex flex-wrap items-center gap-1.5 mb-5 border-b border-parchment-300 pb-3">
          <div className="relative">
            <select
              value={view}
              aria-label="Books shelf"
              // mousedown lands before the menu opens, so clicking the control
              // switches to Books even when you then pick the shelf you were on.
              onMouseDown={() => setTab("books")}
              onChange={(e) => { setView(e.target.value as ShelfView); setTab("books"); }}
              className={`${tabClass(tab === "books")} pr-7 appearance-none cursor-pointer`}
            >
              <option value="library">Books · Library ({shelfCounts.library})</option>
              <option value="reading">Books · Reading ({shelfCounts.reading})</option>
              <option value="completed">Books · Completed ({shelfCounts.completed})</option>
            </select>
            <span
              aria-hidden
              className={`pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[0.6rem] ${
                tab === "books" ? "text-amber-100" : "text-ink-300"
              }`}
            >
              ▼
            </span>
          </div>

          <div className="relative">
            <select
              value={courseView}
              aria-label="Courses shelf"
              onMouseDown={() => setTab("courses")}
              onChange={(e) => { setCourseView(e.target.value as ShelfView); setTab("courses"); }}
              className={`${tabClass(tab === "courses")} pr-7 appearance-none cursor-pointer`}
            >
              <option value="library">Courses · All ({courseCounts.library})</option>
              <option value="reading">Courses · Taking ({courseCounts.reading})</option>
              <option value="completed">Courses · Completed ({courseCounts.completed})</option>
            </select>
            <span
              aria-hidden
              className={`pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[0.6rem] ${
                tab === "courses" ? "text-amber-100" : "text-ink-300"
              }`}
            >
              ▼
            </span>
          </div>

          {([
            ["wishlist", `Wishlist (${wishlistCount})`],
            ["quiz", dueCards.length > 0 ? `Quiz (${dueCards.length} due)` : "Quiz"],
            ["dashboard", "Dashboard"],
            ["log", "Reading Log"],
          ] as const).map(([key, label]) => (
            <button key={key} onClick={() => setTab(key)} className={tabClass(tab === key)}>
              {label}
            </button>
          ))}

          {capabilities.has("hub") && (
            <Link href="/book-brain" className={tabClass(false)}>
              Book Brain
            </Link>
          )}
        </div>

        {tab === "log" && <ReadingLogTab />}

        {(tab === "books" || tab === "courses" || tab === "wishlist") && (
          <>
        {/* Search */}
        <div className="mb-4">
          <input
            type="text"
            placeholder={showingCourses ? "Search courses, instructors, tags, and notes..." : "Search titles, authors, tags, and notes..."}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full max-w-md bg-white border border-parchment-300 rounded-lg px-4 py-2.5 text-sm text-ink-900 placeholder-ink-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
          />
        </div>

        {/* Tag filter pills */}
        {allTags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-6">
            {allTags.map((tag) => (
              <button
                key={tag}
                onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                className={`text-xs font-medium px-3 py-1 rounded-full border transition-colors ${
                  activeTag === tag
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-white text-ink-500 border-parchment-300 hover:border-amber-500 hover:text-amber-600"
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        )}

        {/* Library-wide note search results */}
        {q && (
          <div className="mb-8">
            <p className="text-xs font-medium text-ink-300 uppercase tracking-wide mb-3">
              🔍 {noteMatches.length} note{noteMatches.length !== 1 ? "s" : ""} matching “{search.trim()}”
            </p>
            {noteMatches.length === 0 ? (
              <p className="text-ink-300 text-sm italic">No notes match — try a different word.</p>
            ) : (
              <div className="space-y-2">
                {noteMatches.slice(0, NOTE_RESULT_LIMIT).map(({ note, book, chapter }) => (
                  <button
                    key={note.id}
                    onClick={() => openBook(book.id)}
                    className="block w-full text-left bg-white border border-parchment-200 rounded-lg px-4 py-3 hover:border-amber-500 hover:shadow-sm transition-all"
                  >
                    <p className={`text-sm text-ink-800 leading-snug ${note.bold ? "font-bold" : ""}`}>
                      {highlight(note.text, search.trim())}
                    </p>
                    <p className="text-xs text-ink-300 mt-1 italic">
                      — {book.title}, {chapter.name}
                    </p>
                  </button>
                ))}
                {noteMatches.length > NOTE_RESULT_LIMIT && (
                  <p className="text-xs text-ink-300 italic pt-1">
                    Showing first {NOTE_RESULT_LIMIT} of {noteMatches.length}. Refine your search to narrow it down.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

          </>
        )}

        {/* #6 Due for review — interleaved across all books */}
        {tab === "quiz" && !booksLoading && dueCards.length > 0 && (
          <div className="flex items-center justify-between gap-4 bg-amber-600 text-white rounded-xl px-5 py-4 mb-8">
            <div className="min-w-0">
              <p className="text-sm font-semibold">🎯 {dueCards.length} card{dueCards.length !== 1 ? "s" : ""} due for review</p>
              <p className="text-amber-100 text-xs mt-0.5">Interleaved across your library — recall first, then grade.</p>
            </div>
            <button
              onClick={startDueReview}
              className="flex-shrink-0 bg-white text-amber-700 text-sm font-medium px-4 py-2 rounded-lg hover:bg-amber-50 transition-colors"
            >
              Start review
            </button>
          </div>
        )}

        {tab === "quiz" && !booksLoading && dueCards.length === 0 && (
          <div className="bg-white border border-parchment-200 rounded-xl p-5 mb-4">
            <p className="text-sm text-ink-700">Nothing due for review right now.</p>
            <p className="text-xs text-ink-300 mt-0.5">
              Cards come back on an expanding schedule — the better you recall one, the longer
              until you see it again.
            </p>
          </div>
        )}

        {tab === "quiz" && !booksLoading && <QuizTab onStartReview={startReview} />}

        {/* On this day: notes captured on today's date in a past year */}
        {tab === "dashboard" && !booksLoading && onThisDay.length > 0 && (
          <div className="bg-white border border-parchment-200 rounded-xl p-5 mb-8">
            <p className="text-xs font-medium text-ink-300 uppercase tracking-wide mb-3">📅 On This Day</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
              {onThisDay.slice(0, 6).map(({ note, book, chapter, when }) => (
                <button
                  key={note.id}
                  onClick={() => openBook(book.id)}
                  className="block text-left border-l-2 border-amber-300 pl-3 hover:border-amber-500 transition-colors"
                >
                  <p className={`text-sm text-ink-800 leading-snug ${note.bold ? "font-bold" : ""}`}>{note.text}</p>
                  <p className="text-xs text-ink-300 mt-0.5 italic">
                    — {book.title}, {chapter.name} · {yearsAgo(when)}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ── Features 6 / 7 / 8 — three-column info cards ── */}
        {tab === "dashboard" && !booksLoading && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">

            {/* Feature 6: Random notes */}
            {randomNotes.length > 0 && (
              <div className="bg-white border border-parchment-200 rounded-xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-medium text-ink-300 uppercase tracking-wide">📝 From Your Notes</p>
                  <button onClick={() => pickRandomNotes()} className="text-ink-300 hover:text-amber-600 transition-colors" title="Show different notes">↻</button>
                </div>
                <div className="space-y-3">
                  {randomNotes.map((n, i) => (
                    <div key={i} className="border-l-2 border-amber-300 pl-3">
                      <p className={`text-sm text-ink-800 leading-snug ${n.bold ? "font-bold" : ""}`}>{n.text}</p>
                      <p className="text-xs text-ink-300 mt-0.5 italic">— {n.bookTitle}, {n.chapterName}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Feature 7: Reading log */}
            <div className="bg-white border border-parchment-200 rounded-xl p-5">
              <p className="text-xs font-medium text-ink-300 uppercase tracking-wide mb-3">📖 Reading Log</p>
              <div className="flex gap-4 mb-3 text-sm">
                <div>
                  <span className="text-xs text-ink-300">This month</span>
                  <p className="font-semibold text-ink-900">{totalPagesThisMonth.toLocaleString()} pg</p>
                </div>
                <div>
                  <span className="text-xs text-ink-300">This year</span>
                  <p className="font-semibold text-ink-900">{totalPagesThisYear.toLocaleString()} pg</p>
                </div>
              </div>
              {last5Entries.length > 0 && (
                <div className="space-y-1 border-t border-parchment-100 pt-2">
                  {last5Entries.map((e, i) => (
                    <div key={i} className="flex items-center justify-between text-xs text-ink-500">
                      <span className="truncate mr-2">{e.bookTitle}</span>
                      <span className="flex-shrink-0 text-ink-300">{e.date} · {e.pages} pg</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Feature 8: Completed this year chart */}
            <div className="bg-white border border-parchment-200 rounded-xl p-5">
              <p className="text-xs font-medium text-ink-300 uppercase tracking-wide mb-1">📊 Completed This Year</p>
              {completedThisYear.length === 0 ? (
                <p className="text-ink-300 text-sm italic mt-4">
                  No books completed in {currentYear} yet.
                  {coursesCompletedThisYear > 0 && ` ${coursesCompletedThisYear} course${coursesCompletedThisYear !== 1 ? "s" : ""} finished.`}
                </p>
              ) : (
                <>
                  <p className="text-sm font-semibold text-ink-900 mb-3">
                    {completedThisYear.length} book{completedThisYear.length !== 1 ? "s" : ""} completed in {currentYear}
                    {coursesCompletedThisYear > 0 && (
                      <span className="font-normal text-ink-300"> · {coursesCompletedThisYear} course{coursesCompletedThisYear !== 1 ? "s" : ""}</span>
                    )}
                  </p>
                  <svg viewBox="0 0 240 80" className="w-full" aria-hidden="true">
                    {monthCounts.map((count, i) => {
                      const barH = count === 0 ? 2 : Math.max(4, Math.round((count / maxMonthCount) * 60));
                      const x = i * 20 + 4;
                      const y = 65 - barH;
                      return (
                        <g key={i}>
                          <rect x={x} y={y} width={12} height={barH} rx={2}
                            fill={count > 0 ? "#d97706" : "#fde68a"} />
                          <text x={x + 6} y={76} textAnchor="middle" fontSize="7" fill="#9ca3af">{MONTH_LABELS[i]}</text>
                        </g>
                      );
                    })}
                  </svg>
                </>
              )}
            </div>

          </div>
        )}

        {(tab === "books" || tab === "courses" || tab === "wishlist") && (booksLoading ? (
          <div className="text-center py-24">
            <p className="text-ink-300 text-sm">Loading your library…</p>
          </div>
        ) : filtered.length === 0 ? (
          q && noteMatches.length > 0 ? (
            <p className="text-ink-300 text-sm italic pb-8">
              No book titles match “{search.trim()}” — see the note matches above.
            </p>
          ) : (
          <div className="text-center py-24">
            <p className="text-5xl mb-4">{shelf === "wishlist" ? "🔖" : showingCourses ? "🎓" : "📚"}</p>
            <p className="text-ink-500 text-lg font-serif italic">
              {search || activeTag
                ? `No ${showingCourses ? "courses" : "books"} match your filter.`
                : shelf === "wishlist"
                ? "Your wishlist is empty."
                : shelf === "reading"
                ? (showingCourses ? "You're not taking a course right now." : "You're not reading anything right now.")
                : shelf === "completed"
                ? (showingCourses ? "No finished courses yet." : "No finished books yet.")
                : showingCourses ? "No courses yet." : "Your library is empty."}
            </p>
            {!search && !activeTag && (
              <p className="text-ink-300 text-sm mt-2">
                {shelf === "wishlist"
                  ? "Add books and courses you want to get to next."
                  : shelf === "completed"
                  ? `${showingCourses ? "Courses" : "Books"} you finish will show up here.`
                  : showingCourses
                  ? "Add a course to take notes lesson by lesson."
                  : "Add your first book to get started."}
              </p>
            )}
          </div>
          )
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((book) => {
              const status = bookStatus(book);
              const L = itemLabels(book);
              const noteCount = book.chapters.reduce((acc, c) => acc + c.notes.length, 0);
              return (
              <div
                key={book.id}
                onClick={() => openBook(book.id)}
                className="group bg-white border border-parchment-200 rounded-xl p-5 cursor-pointer hover:border-amber-500 hover:shadow-md transition-all"
              >
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                    <h2 className="font-serif font-semibold text-ink-900 text-lg leading-snug truncate">
                      {book.title}
                    </h2>
                    <p className="text-ink-500 text-sm mt-0.5 italic truncate">
                      {isCourse(book) && <span className="not-italic mr-1" title="Course">🎓</span>}
                      {book.author}
                    </p>
                  </div>
                  <button
                    onClick={(e) => handleDeleteBook(book.id, e)}
                    className="opacity-0 group-hover:opacity-100 text-ink-300 hover:text-red-500 transition-all text-lg leading-none flex-shrink-0"
                  >
                    ×
                  </button>
                </div>

                {/* Tags */}
                {(book.tags ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-3">
                    {(book.tags ?? []).map((tag) => (
                      <span
                        key={tag}
                        onClick={(e) => { e.stopPropagation(); setActiveTag(activeTag === tag ? null : tag); }}
                        className={`text-xs font-medium px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                          activeTag === tag
                            ? "bg-amber-600 text-white"
                            : "bg-amber-100 text-amber-700 hover:bg-amber-200"
                        }`}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {status === "wishlist" ? (
                  <div className="mt-3 pt-3 border-t border-parchment-200 flex items-center justify-between text-xs">
                    <span className="text-ink-300 italic">{isCourse(book) ? "Want to take" : "Want to read"}</span>
                    <button
                      onClick={(e) => moveBook(book, "reading", e)}
                      className="opacity-0 group-hover:opacity-100 text-amber-600 hover:text-amber-700 font-medium transition-all"
                    >
                      {L.start} →
                    </button>
                  </div>
                ) : (
                  <div className="mt-3 pt-3 border-t border-parchment-200 flex items-center gap-3 text-xs text-ink-300">
                    <span>{book.chapters.length} {book.chapters.length !== 1 ? L.sections : L.section}</span>
                    <span>·</span>
                    <span>{noteCount} note{noteCount !== 1 ? "s" : ""}</span>
                    {book.dateCompleted && (
                      <>
                        <span>·</span>
                        <span className="text-amber-600 font-medium">
                          ✓ {new Date(book.dateCompleted + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                        </span>
                      </>
                    )}
                    {status === "reading" && (
                      <button
                        onClick={(e) => moveBook(book, "completed", e)}
                        className="ml-auto opacity-0 group-hover:opacity-100 text-amber-600 hover:text-amber-700 font-medium transition-all"
                      >
                        ✓ Complete
                      </button>
                    )}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        ))}
      </main>

      {/* Import modal */}
      {showImport && (
        <div
          className="fixed inset-0 bg-ink-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={resetImport}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-serif text-xl font-semibold text-ink-900 mb-2">Import notes</h2>

            {capabilities.has("smart-import") && (
              <div className="flex gap-1.5 mb-4">
                {([["file", "From a formatted file"], ["smart", "✨ Smart Import"]] as const).map(
                  ([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setImportMode(key)}
                      className={`text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors ${
                        importMode === key
                          ? "bg-amber-600 border-amber-600 text-white"
                          : "bg-white border-parchment-300 text-ink-500 hover:border-amber-500 hover:text-amber-600"
                      }`}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            )}

            {importMode === "smart" && capabilities.has("smart-import") ? (
              <>
                <p className="text-xs text-ink-500 mb-4 leading-relaxed">
                  For anything that <em>isn&apos;t</em> already in a known format — a chapter, an
                  article, exported highlights. The AI reads it, may ask a question or two, and
                  proposes notes for you to confirm. Costs a few cents against the shared AI budget;
                  the formatted-file option above is free and exact.
                </p>
                <SmartImport onDone={resetImport} />
              </>
            ) : (
              <>
            <p className="text-xs text-ink-500 mb-4 leading-relaxed">
              Paste a Markdown or CSV file, or choose one. Markdown: a title line (<code>{"# Title"}</code> or{" "}
              <code>{"**Title By Author**"}</code>), chapter headers (<code>{"## Name"}</code> or{" "}
              <code>{"**Chp 1: Name**"}</code>), and <code>*</code>/<code>-</code> bullets — indent sub-bullets with 2 spaces.
              CSV needs <code>Book</code> and <code>Note</code> columns (optional <code>Author</code>, <code>Chapter</code>, <code>Indent</code>).
            </p>

            <div className="flex items-center gap-2 mb-3">
              <button
                onClick={() => importFileRef.current?.click()}
                className="border border-parchment-300 text-ink-500 hover:border-amber-500 hover:text-amber-600 text-xs font-medium px-3 py-2 rounded-lg transition-colors"
              >
                Choose file (.md / .csv)
              </button>
              {importName && <span className="text-xs text-ink-300 truncate">{importName}</span>}
              <input
                ref={importFileRef}
                type="file"
                accept=".md,.markdown,.csv,.txt,text/markdown,text/csv,text/plain"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setImportName(file.name);
                  setImportText(await file.text());
                }}
              />
            </div>

            <textarea
              value={importText}
              onChange={(e) => { setImportText(e.target.value); setImportName(undefined); }}
              rows={8}
              placeholder={"**The Art Of Winning By Bill Belichick**\n\n**Chp 1: Big Games**\n\n* A note…\n  * A sub-note…"}
              className="w-full border border-parchment-300 rounded-lg px-3 py-2.5 text-xs font-mono text-ink-900 placeholder-ink-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent resize-y"
            />

            {importText.trim() && (
              <div className="mt-3 rounded-lg bg-parchment-50 border border-parchment-200 px-3 py-2 text-sm">
                {importPreview.length === 0 ? (
                  <p className="text-red-500 text-xs">
                    Couldn&apos;t find any books. Check the title line and that notes start with <code>*</code> or <code>-</code>.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {importPreview.map((b, i) => (
                      <li key={i} className="text-ink-700">
                        <span className="font-medium">{b.title}</span>
                        <span className="text-ink-400"> — {b.author || "Unknown"}</span>
                        <span className="text-ink-300 text-xs"> · {b.chapters.length} chapter{b.chapters.length !== 1 ? "s" : ""}, {countNotes(b)} note{countNotes(b) !== 1 ? "s" : ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex gap-3 mt-6">
              <button
                onClick={resetImport}
                className="flex-1 border border-parchment-300 text-ink-500 text-sm font-medium py-2.5 rounded-lg hover:bg-parchment-100 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={runImport}
                disabled={importPreview.length === 0 || importing}
                className="flex-1 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium py-2.5 rounded-lg transition-colors"
              >
                {importing ? "Importing…" : importPreview.length > 1 ? `Import ${importPreview.length} books` : "Import book"}
              </button>
            </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add book modal */}
      {showForm && (
        <div
          className="fixed inset-0 bg-ink-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={resetForm}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-serif text-xl font-semibold text-ink-900 mb-5">{newKind === "course" ? "Add a Course" : "Add a Book"}</h2>
            <div className="space-y-4">
              <div className="flex gap-1.5" role="radiogroup" aria-label="Type">
                {([
                  ["book", "📖 Book"],
                  ["course", "🎓 Course"],
                ] as const).map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    role="radio"
                    aria-checked={newKind === key}
                    onClick={() => setNewKind(key)}
                    className={`flex-1 text-xs font-medium py-2 rounded-lg border transition-colors ${
                      newKind === key
                        ? "bg-amber-600 text-white border-amber-600"
                        : "bg-white text-ink-500 border-parchment-300 hover:border-amber-500"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-1.5">
                  Title
                </label>
                <input
                  autoFocus
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addBook()}
                  placeholder={newKind === "course" ? "e.g. Intro to Statistics" : "e.g. Atomic Habits"}
                  className="w-full border border-parchment-300 rounded-lg px-3 py-2.5 text-sm text-ink-900 placeholder-ink-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-1.5">
                  {newKind === "course" ? (
                    <>Instructor <span className="normal-case text-ink-300 font-normal">(optional)</span></>
                  ) : "Author"}
                </label>
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addBook()}
                  placeholder={newKind === "course" ? "e.g. Prof. Jane Smith, or the platform" : "e.g. James Clear"}
                  className="w-full border border-parchment-300 rounded-lg px-3 py-2.5 text-sm text-ink-900 placeholder-ink-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-1.5">
                  Shelf
                </label>
                <div className="flex gap-1.5">
                  {([
                    ["reading", newKind === "course" ? "🎓 Taking" : "📖 Reading"],
                    ["wishlist", "🔖 Wishlist"],
                    ["completed", "✓ Completed"],
                  ] as const).map(([key, label]) => (
                    <button
                      type="button"
                      key={key}
                      onClick={() => setNewStatus(key)}
                      className={`flex-1 text-xs font-medium py-2 rounded-lg border transition-colors ${
                        newStatus === key
                          ? "bg-amber-600 text-white border-amber-600"
                          : "bg-white text-ink-500 border-parchment-300 hover:border-amber-500"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {newStatus === "completed" && (
                <div>
                  <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-1.5">
                    Date Completed <span className="normal-case text-ink-300 font-normal">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={dateCompleted}
                    onChange={(e) => setDateCompleted(e.target.value)}
                    className="w-full border border-parchment-300 rounded-lg px-3 py-2.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-1.5">
                  Tags <span className="normal-case text-ink-300 font-normal">(optional)</span>
                </label>
                <TagInput tags={newTags} onChange={setNewTags} />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={resetForm}
                className="flex-1 border border-parchment-300 text-ink-500 text-sm font-medium py-2.5 rounded-lg hover:bg-parchment-100 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={addBook}
                disabled={!canAdd}
                className="flex-1 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium py-2.5 rounded-lg transition-colors"
              >
                {newKind === "course" ? "Add Course" : "Add Book"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* #6 Interleaved due-review overlay */}
      {reviewOpen && (() => {
        const item = reviewQueue[reviewPos];
        const reviewBook = item ? books.find((b) => b.id === item.bookId) : undefined;
        return (
          <div
            className="fixed inset-0 bg-ink-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4"
            onClick={() => setReviewOpen(false)}
          >
            <div
              className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 flex flex-col gap-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink-300 uppercase tracking-wide">🎯 Due review</span>
                <button onClick={() => setReviewOpen(false)} className="text-ink-300 hover:text-ink-700 text-lg leading-none">×</button>
              </div>
              {!item ? (
                <div className="text-center py-8">
                  <p className="text-3xl mb-2">🎉</p>
                  <p className="text-ink-500 text-sm">
                    All caught up — {reviewQueue.length} card{reviewQueue.length !== 1 ? "s" : ""} reviewed.
                  </p>
                </div>
              ) : (
                <>
                  <span className="text-xs text-ink-300">
                    {reviewPos + 1} of {reviewQueue.length}
                    {reviewBook ? ` · ${reviewBook.title}` : ""}
                  </span>
                  <p className="font-serif text-ink-900 text-lg leading-snug">{item.card.question}</p>
                  {reviewShow ? (
                    <>
                      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-ink-800 whitespace-pre-wrap">{item.card.answer}</div>
                      <div className="grid grid-cols-4 gap-2 mt-2">
                        {([
                          ["again", "Again", "text-red-600 border-red-200 hover:bg-red-50"],
                          ["hard", "Hard", "text-amber-700 border-amber-200 hover:bg-amber-50"],
                          ["good", "Good", "text-green-700 border-green-200 hover:bg-green-50"],
                          ["easy", "Easy", "text-blue-700 border-blue-200 hover:bg-blue-50"],
                        ] as const).map(([g, label, cls]) => (
                          <button
                            key={g}
                            onClick={() => gradeDueCard(g)}
                            className={`text-xs font-medium py-2 rounded-lg border bg-white transition-colors ${cls}`}
                          >{label}</button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <button onClick={() => setReviewShow(true)} className="bg-amber-600 hover:bg-amber-500 text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors">Reveal Answer</button>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
