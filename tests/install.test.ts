import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import manifest from "@/app/manifest";
import { installWay } from "@/lib/install";
import { KEEP_INSTALL_PROMPT } from "@/lib/keep-install-prompt";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/";
const SAFARI = `${MAC}605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`;
const CHROME = `${MAC}537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36`;
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:150.0) Gecko/20100101 Firefox/150.0";
const way = (userAgent: string, more = {}) => installWay({ userAgent, touchPoints: 0, installed: false, canPrompt: false, ...more });

describe("how to install", () => {
  it("explains it on an iPhone, an iPad and in Safari on a Mac", () => {
    expect(way(IPHONE, { touchPoints: 5 })).toBe("iphone");
    expect(way(SAFARI, { touchPoints: 5 })).toBe("iphone"); // An iPad.
    expect(way(SAFARI)).toBe("mac");
  });

  it("has a button only once the browser offers it", () => {
    expect(way(CHROME)).toBe(null);
    expect(way(CHROME, { canPrompt: true })).toBe("prompt");
  });

  it("says nothing where it is installed already or can't be", () => {
    expect(way(IPHONE, { touchPoints: 5, installed: true })).toBe(null);
    expect(way(CHROME, { canPrompt: true, installed: true })).toBe(null);
    expect(way(FIREFOX)).toBe(null);
  });

  it("keeps the browser's offer until it is installed", () => {
    const heard: Record<string, (event: unknown) => void> = {};
    const window: { installPrompt?: unknown } = {};
    const dispatchEvent = vi.fn();
    runInNewContext(KEEP_INSTALL_PROMPT, { window, dispatchEvent, Event, addEventListener: (name: string, run: () => void) => (heard[name] = run) });
    const offer = { preventDefault: vi.fn() };
    heard.beforeinstallprompt(offer);
    expect(window.installPrompt).toBe(offer);
    expect(offer.preventDefault).toHaveBeenCalled();
    heard.appinstalled({});
    expect(window.installPrompt).toBe(null);
    expect(dispatchEvent).toHaveBeenCalledTimes(2);
  });
});

it("has the icon sizes browsers ask for, and opens in its own window", () => {
  const { icons, display, start_url } = manifest();
  expect(icons?.map(({ sizes, purpose }) => [sizes, purpose])).toEqual([["192x192", undefined], ["512x512", undefined], ["512x512", "maskable"]]);
  expect([display, start_url]).toEqual(["standalone", "/"]);
});

describe("the script for a missing connection", () => {
  const source = readFileSync("public/sw.js", "utf8");

  function start(fetch: () => Promise<unknown>) {
    const heard: Record<string, (event: unknown) => void> = {};
    runInNewContext(source, { self: { addEventListener: (name: string, run: () => void) => (heard[name] = run) }, fetch, Response, URL });
    return (request: { url: string; mode?: string; method?: string }, preloadResponse?: Promise<unknown>) => {
      let answer: Promise<unknown> | undefined;
      heard.fetch({ request: { mode: "navigate", method: "GET", ...request }, preloadResponse, respondWith: (a: Promise<unknown>) => (answer = a) });
      return answer;
    };
  }
  const offline = () => Promise.reject(new TypeError("Failed to fetch"));
  const at = (path: string) => `https://planner.test${path}`;

  it("explains it when a page can't be opened", async () => {
    const answer = (await start(offline)({ url: at("/notes") })) as Response;
    expect(answer.status).toBe(503);
    expect(await answer.text()).toContain("No connection");
  });

  it("passes on what the server says, also an error", async () => {
    const page = { status: 500 };
    expect(await start(async () => page)({ url: at("/") })).toBe(page);
    expect(await start(offline)({ url: at("/") }, Promise.resolve(page))).toBe(page);
  });

  it("leaves signing in, saving and data alone", () => {
    const open = start(offline);
    expect(open({ url: at("/api/auth/callback/google?code=x") })).toBeUndefined();
    expect(open({ url: at("/sign-in"), method: "POST" })).toBeUndefined();
    expect(open({ url: at("/api/tasks"), mode: "cors" })).toBeUndefined();
  });

  it("never stores anything on the device", () => {
    expect(source).not.toMatch(/caches|indexedDB|localStorage/);
  });
});
