// GET /api/code?id=<shortCode>
//
// Resolves a short link made on enshrouded-skill-tree.com. Their ids are
// random database keys, so the only way to read one is to ask their site: its
// page for a short link carries the build in its server-rendered props. This
// only ever reads, one page per id, and caches the answer, since a stored
// build never changes.
const SITE = "https://www.enshrouded-skill-tree.com/";
const DAY = 86_400;

const json = (body: unknown, status: number, cache: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache, "x-content-type-options": "nosniff" },
  });

/** The build code in a page's __NEXT_DATA__, or null when the id is unknown. */
export const extractCode = (html: string): string | null => {
  const match = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!match) throw new Error("No page data");
  const { code, dbAvailable } = (JSON.parse(match[1])?.props?.pageProps ?? {}) as { code?: unknown; dbAvailable?: unknown };
  // Their page also loads while their database is asleep, just without builds.
  if (!code && dbAvailable === false) throw new Error("Their database is offline");
  if (typeof code !== "string" || !code) return null;
  // Only ever pass on something shaped like a build.
  const build: unknown = JSON.parse(atob(code));
  const skills = Array.isArray(build) ? build : (build as { skills?: unknown } | null)?.skills;
  return Array.isArray(skills) ? code : null;
};

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url, "http://localhost").searchParams.get("id") ?? "";
  if (!/^[0-9a-f]{24}$/i.test(id)) return json({ error: "Invalid short code" }, 400, `public, max-age=${DAY}`);
  try {
    const page = await fetch(`${SITE}?shortCode=${id.toLowerCase()}`, {
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(9000),
    });
    if (!page.ok) return json({ error: "The other site did not answer" }, 502, "no-store");
    const code = extractCode(await page.text());
    return code
      ? json({ code }, 200, `public, max-age=${DAY}, s-maxage=${365 * DAY}`)
      : json({ error: "Unknown short code" }, 404, "public, max-age=60, s-maxage=300");
  } catch {
    return json({ error: "The other site did not answer" }, 502, "no-store");
  }
}
