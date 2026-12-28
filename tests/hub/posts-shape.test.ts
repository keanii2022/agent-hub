import { describe, expect, it } from "vitest";
import { isInsidePath, readPost, readPosts } from "../../lib/feed/posts";
import { OUT_POST, POSTS, WAITING_POST, linesOf } from "./posts-fixture";

const commands = { folder: "~/kettle", asks: ["asks"], decide: ["decide"], posts: { media: "posts", list: ["list"], answer: ["answer"] } };
const printing = (stdout: string) => async () => ({ stdout });

describe("what a post looks like to the hub (step 186)", () => {
  it("reads a waiting, a scheduled and an out post", async () => {
    const reading = await readPosts({ commands, run: printing(linesOf(POSTS)) });
    expect(reading).toMatchObject({ refused: [], posts: [{ state: "waiting" }, { state: "scheduled" }, { state: "out" }] });
    expect(readPost(JSON.stringify(OUT_POST))).toMatchObject({ pages: [{ link: "https://example.com/linkedin/cup", problem: null }, {}, { link: null, problem: "Instagram turned the picture down." }] });
  });

  it.each([
    ["no version", { version: undefined }],
    ["no time", { goesOut: "Thursday" }],
    ["a state nobody knows", { state: "maybe" }],
    ["no pages", { pages: [] }],
    ["a page with no words", { pages: [{ page: "linkedin", words: " " }] }],
    ["a page twice", { pages: [WAITING_POST.pages[0], WAITING_POST.pages[0]] }],
    ["a link that isn't https", { pages: [{ ...WAITING_POST.pages[0], link: "javascript:alert(1)" }] }],
    ["a clip outside the folder", { media: { file: "../../secrets.mp4", kind: "video" } }],
    ["a clip that isn't one", { media: { file: "kettle/notes.txt", kind: "video" } }],
    ["a part the hub doesn't know", { likes: 4000 }],
  ])("H8: refuses a post with %s, in plain words", (_what, change) => {
    const refused = readPost(JSON.stringify({ ...WAITING_POST, ...change }));
    expect(refused).toMatch(/^Post "kettle-thursday" .+\.$/);
  });

  it("H8: one bad post doesn't hide the good ones, and a repeat is refused", async () => {
    const reading = await readPosts({ commands, run: printing(`not a post\n${linesOf([WAITING_POST, WAITING_POST])}`) });
    expect(reading).toMatchObject({ posts: [{ id: "kettle-thursday" }], refused: [expect.any(String), 'Post "kettle-thursday" was printed twice.'] });
  });

  it("never reads an outage as having no posts", async () => {
    expect(await readPosts({ commands, run: async () => "failed" })).toBe("failed");
    expect(await readPosts({ commands, run: printing("oops") })).toBe("failed");
    expect(await readPosts({ commands, run: printing("") })).toEqual({ posts: [], refused: [] });
  });

  it("only opens plain paths inside the posts folder", () => {
    for (const path of ["a.mp4", "week-1/a.b.png"]) expect(isInsidePath(path)).toBe(true);
    for (const path of ["", "/etc/a.png", "../a.png", "a/../b.png", ".hidden/a.png", "a//b.png", "a\\b.png", "~/a.png"]) expect(isInsidePath(path)).toBe(false);
  });
});
