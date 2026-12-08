export interface Note {
  id: string;
  text: string;
  indent: number;   // 0 | 1 | 2
  type?: "bullet" | "numbered";
  bold?: boolean;
  tags?: string[];  // note-level tags for cross-book clustering
  createdAt: string;
}

export interface Chapter {
  id: string;
  name: string;
  number?: string;
  notes: Note[];
  deleted?: boolean;
}

export interface ReadingEntry {
  date: string;   // YYYY-MM-DD
  pages: number;
}

export interface QuizCard {
  id: string;
  question: string;
  answer: string;
  sourceNoteId?: string; // if promoted from a note
  aiGenerated?: boolean;  // drafted by Book Brain and kept during review
  // SM-2-lite spaced-repetition scheduling (all optional — older cards are "due").
  dueDate?: string;       // YYYY-MM-DD; absent = due now
  intervalDays?: number;  // current spacing interval
  easeFactor?: number;    // difficulty multiplier, min 1.3
  lastReviewedAt?: string; // ISO timestamp
}

export type BookStatus = "wishlist" | "reading" | "completed";

/** What kind of thing the notes are about. Absent = "book" (older docs). */
export type ItemKind = "book" | "course";

export interface Book {
  id: string;
  title: string;
  author: string;
  tags: string[];
  kind?: ItemKind;     // absent = book; "course" relabels author/chapter
  status?: BookStatus; // absent on older books — derive with bookStatus()
  takeaway?: string;   // distilled one-line summary (progressive summarization)
  dateCompleted?: string; // ISO date string YYYY-MM-DD
  createdAt: string;
  chapters: Chapter[];
  readingLog?: ReadingEntry[];
  quizCards?: QuizCard[];
}

// Resolve a book's shelf. Wishlist is explicit-only. A completion date always
// means completed (so setting a date on the book page shelves it correctly,
// even on older books with no status field). Otherwise honor an explicit
// status, defaulting to currently reading.
export function bookStatus(book: Book): BookStatus {
  if (book.status === "wishlist") return "wishlist";
  if (book.dateCompleted) return "completed";
  return book.status ?? "reading";
}

export function isCourse(book: Pick<Book, "kind">): boolean {
  return book.kind === "course";
}

/** User-facing words for an item, so one notes system serves books and courses. */
export interface ItemLabels {
  noun: string;      // "book" / "course"
  Noun: string;
  creator: string;   // "Author" / "Instructor"
  section: string;   // "chapter" / "lesson"
  Section: string;
  sections: string;
  Sections: string;
  inProgress: string; // shelf name for status "reading"
  start: string;      // verb for wishlist -> reading
}

export const BOOK_LABELS: ItemLabels = {
  noun: "book", Noun: "Book", creator: "Author",
  section: "chapter", Section: "Chapter", sections: "chapters", Sections: "Chapters",
  inProgress: "Reading", start: "Start reading",
};

export const COURSE_LABELS: ItemLabels = {
  noun: "course", Noun: "Course", creator: "Instructor",
  section: "lesson", Section: "Lesson", sections: "lessons", Sections: "Lessons",
  inProgress: "Taking", start: "Start course",
};

export function itemLabels(book: Pick<Book, "kind">): ItemLabels {
  return isCourse(book) ? COURSE_LABELS : BOOK_LABELS;
}
