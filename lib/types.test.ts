import { describe, expect, it } from "vitest";
import { isCourse, itemLabels } from "./types";

describe("item kinds", () => {
  it("treats items without a kind as books (older documents)", () => {
    expect(isCourse({})).toBe(false);
    expect(itemLabels({}).section).toBe("chapter");
    expect(itemLabels({}).creator).toBe("Author");
  });

  it("labels courses with instructors and lessons", () => {
    expect(isCourse({ kind: "course" })).toBe(true);
    const L = itemLabels({ kind: "course" });
    expect(L.noun).toBe("course");
    expect(L.creator).toBe("Instructor");
    expect(L.Sections).toBe("Lessons");
  });
});
