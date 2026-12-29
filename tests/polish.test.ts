import { describe, expect, it } from "vitest";
import { overdueBy } from "@/lib/dates";
import { changedSince } from "@/lib/use-fresh";

describe("overdueBy", () => {
  it("says how late a task is in words", () => {
    expect(overdueBy("2026-12-27", "2026-12-29")).toBe("Overdue by 2 days");
    expect(overdueBy("2026-12-28", "2026-12-29")).toBe("Overdue by 1 day");
  });

  it("counts across a year end and clock changes", () => {
    expect(overdueBy("2026-12-31", "2027-01-02")).toBe("Overdue by 2 days");
    expect(overdueBy("2026-03-07", "2026-03-09")).toBe("Overdue by 2 days");
  });
});

describe("changedSince", () => {
  const before = [
    { id: "a", version: 1 },
    { id: "b", version: 3 },
  ];

  it("points out new and changed items only", () => {
    const now = [{ id: "a", version: 1 }, { id: "b", version: 4 }, { id: "c", version: 1 }];
    expect(changedSince(before, now)).toEqual(["b", "c"]);
  });

  it("ignores items that were removed or only moved", () => {
    expect(changedSince(before, [{ id: "b", version: 3 }])).toEqual([]);
    expect(changedSince(before, [...before].reverse())).toEqual([]);
  });
});
