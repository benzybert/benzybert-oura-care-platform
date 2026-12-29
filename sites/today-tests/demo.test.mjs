import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const read = (name) => readFile(new URL(`../today/${name}`, import.meta.url), "utf8");

/** the text of a page's script and of everything it imports, directly or not */
async function scriptsOf(name, seen = new Map()) {
  if (seen.has(name)) return seen;
  const text = await read(name);
  seen.set(name, text);
  for (const [, next] of text.matchAll(/from '\.\/([^']+)'/g)) await scriptsOf(next, seen);
  return seen;
}

describe("/demo, the page anyone can open", () => {
  it("draws the therapist's view from the made-up patients", async () => {
    const scripts = await scriptsOf("demo.js");
    expect([...scripts.keys()]).toEqual(expect.arrayContaining(["nights-view.mjs", "sample-patients.mjs"]));
    expect(scripts.get("demo.js")).toContain("Sample data.");
  });
  it("has no way to ask the server for anybody's nights", async () => {
    const scripts = await scriptsOf("demo.js");
    expect(scripts.has("server.mjs")).toBe(false);
    for (const text of [await read("demo.html"), ...scripts.values()]) expect(text).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|\/api\//);
  });
});
