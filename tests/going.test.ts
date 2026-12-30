import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { folded, isGoing, letGo, stay } from "@/lib/going";
import { leaveLists, NOTES } from "@/lib/refresh";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});

describe("a deleted item", () => {
  it("stays in its list until its row has folded, and leaves once", () => {
    const remove = vi.fn();
    letGo({ id: "a" }, remove, 3000);
    expect(isGoing({ id: "a" })).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    folded({ id: "a" });
    folded({ id: "a" }); // The same item can be on screen twice.
    vi.runAllTimers();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(isGoing({ id: "a" })).toBe(false);
  });

  it("leaves by itself when no row shows it", () => {
    const remove = vi.fn();
    letGo({ id: "a" }, remove);
    vi.advanceTimersByTime(600);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("stays when Undo is pressed before it has left", () => {
    const remove = vi.fn();
    letGo({ id: "a" }, remove);
    stay({ id: "a" });
    vi.runAllTimers();
    expect(isGoing({ id: "a" })).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });

  it("is one date of a repeating event, or all of them", () => {
    letGo({ id: "a", date: "2027-01-05" }, () => {});
    expect(isGoing({ id: "a", date: "2027-01-05" })).toBe(true);
    expect(isGoing({ id: "a", date: "2027-01-12" })).toBe(false);
    letGo({ id: "b", date: null }, () => {});
    expect(isGoing({ id: "b", date: "2027-01-12" })).toBe(true);
  });

  it("fetches the true lists only after it has left", () => {
    const client = new QueryClient();
    const refresh = vi.spyOn(client, "invalidateQueries");
    client.setQueryData(NOTES, [{ id: "a" }, { id: "b" }]);
    leaveLists(client, { id: "a" }, () => client.setQueryData(NOTES, [{ id: "b" }]));
    expect(client.getQueryData(NOTES)).toHaveLength(2);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    expect(client.getQueryData(NOTES)).toEqual([{ id: "b" }]);
    expect(refresh).toHaveBeenCalled();
    client.clear();
  });
});
