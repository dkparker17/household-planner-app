import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AppError from "@/app/error";
import NotFound, { metadata } from "@/app/not-found";
import { LoadProblem, PageProblem } from "@/components/screen";
import { SignedOutError } from "@/lib/task-client";

const lost = new Error("Failed to fetch");

describe("LoadProblem", () => {
  it("warns that what is shown may be old", () => {
    expect(renderToStaticMarkup(createElement(LoadProblem, { error: lost }))).toContain("This list may be out of date.");
    expect(renderToStaticMarkup(createElement(LoadProblem, { error: lost, what: "chat" }))).toContain("This chat may be out of date.");
  });

  it("doesn't call it old when nothing is shown", () => {
    const html = renderToStaticMarkup(createElement(LoadProblem, { error: lost, nothing: true }));
    expect(html).toContain("Still trying.");
    expect(html).not.toContain("out of date");
  });

  it("offers a way to sign in again after being signed out", () => {
    const html = renderToStaticMarkup(createElement(LoadProblem, { error: new SignedOutError(), nothing: true }));
    expect(html).toContain('href="/sign-in"');
    expect(html).not.toContain("Still trying.");
  });
});

describe("PageProblem", () => {
  it("offers to try again only when that could help", () => {
    expect(renderToStaticMarkup(createElement(PageProblem, { onRetry: () => {} } as never, "No connection"))).toContain("Try again");
    expect(renderToStaticMarkup(createElement(PageProblem, {} as never, "Unavailable"))).not.toContain("<button");
  });
});

describe("pages without the menu", () => {
  it("lead back to Today from a wrong address", () => {
    expect(metadata.title).toBe("Page not found");
    expect(renderToStaticMarkup(createElement(NotFound))).toContain('href="/"');
  });

  it("say that saved work is safe when the whole page fails", () => {
    expect(renderToStaticMarkup(createElement(AppError))).toContain("Anything already saved is safe.");
  });
});
