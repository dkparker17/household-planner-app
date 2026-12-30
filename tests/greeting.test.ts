import { expect, it } from "vitest";
import { greeting, thingsLeft } from "@/lib/greeting";

it("greets by the hour, and counts the small hours as evening", () => {
  expect([0, 3, 4, 11, 12, 17, 18, 23].map(greeting)).toEqual([
    "Good evening",
    "Good evening",
    "Good morning",
    "Good morning",
    "Good afternoon",
    "Good afternoon",
    "Good evening",
    "Good evening",
  ]);
});

it("says how much is left today", () => {
  expect([0, 1, 5, 6].map(thingsLeft)).toEqual([
    "Nothing left today.",
    "One thing left today.",
    "Five things left today.",
    "6 things left today.",
  ]);
});
