import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, extractCode } from "../../api/code";

const page = (code: unknown, dbAvailable = true) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { code, dbAvailable } } })}</script></html>`;
const build = btoa(JSON.stringify({ skills: ["1", "2"] }));
const ID = "0123456789abcdef01234567";
const ask = (id: string) => GET(new Request(`http://localhost/api/code?id=${id}`));
afterEach(() => vi.unstubAllGlobals());

describe("short code lookup", () => {
  it("finds the build in the page", () => {
    expect(extractCode(page(build))).toBe(build);
    expect(extractCode(page(null))).toBeNull();
    expect(extractCode(page(btoa('{"skills":"no"}')))).toBeNull();
    expect(() => extractCode("<html></html>")).toThrow();
  });
  it("never asks for anything but a 24-digit id", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    for (const id of ["", "abc", `${ID}0`, "../../etc/passwd", `${ID}%26x=1`]) expect((await ask(id)).status).toBe(400);
    expect(fetched).not.toHaveBeenCalled();
  });
  it("answers with the build, 404 or 502", async () => {
    const reply = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
    reply(page(build));
    expect(await (await ask(ID)).json()).toEqual({ code: build });
    reply(page(null));
    expect((await ask(ID)).status).toBe(404);
    reply(page(undefined, false));
    expect((await ask(ID)).status).toBe(502);
    reply("down", 500);
    expect((await ask(ID)).status).toBe(502);
    reply("<html>changed</html>");
    expect((await ask(ID)).status).toBe(502);
  });
});
