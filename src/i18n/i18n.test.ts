import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const files = readdirSync(__dirname).filter((f) => f.endsWith(".json") && f !== "extra.json");
const read = (f: string) => JSON.parse(readFileSync(join(__dirname, f), "utf8"));
const keys = (value: unknown, prefix = ""): string[] =>
  value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => keys(v, `${prefix}${k}.`)) : [prefix];

it("has the same texts in every language", () => {
  const english = keys(read("en.json")).sort();
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) expect(keys(read(file)).sort(), file).toEqual(english);
});

it("translates this site's own lines too, with every number in place", () => {
  const english: Record<string, string> = read("extra.json");
  const slots = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  expect(readdirSync(join(__dirname, "extra")).sort()).toEqual(files.filter((f) => f !== "en.json").sort());
  for (const file of files.filter((f) => f !== "en.json")) {
    const own: Record<string, string> = read(join("extra", file));
    expect(Object.keys(own).sort(), file).toEqual(Object.keys(english).sort());
    for (const key of Object.keys(english)) expect(slots(own[key]), `${file} ${key}`).toEqual(slots(english[key]));
  }
});
