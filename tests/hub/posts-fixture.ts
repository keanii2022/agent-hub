// Made-up posts for the posts tests (step 186). Nothing here is ever shown in the app (H10).

export const PAGES = [
  { page: "linkedin", words: "The kettle is on.\n\nCome by whenever you like: example.com/tools" },
  { page: "facebook", words: "Somebody left the kettle on, so we're staying up.\n\nexample.com/tools" },
  { page: "instagram", words: "Kettle's on.\n\n#kettle #tea" },
];

export const WAITING_POST = {
  id: "kettle-thursday",
  version: "v1",
  title: "The kettle at night",
  goesOut: "2026-12-31T23:00:00Z",
  state: "waiting",
  media: { file: "kettle/clip.mp4", kind: "video", cover: "kettle/cover.png", hasSound: true },
  pages: PAGES,
};

export const SCHEDULED_POST = { ...WAITING_POST, id: "teapot-monday", title: "The teapot", goesOut: "2026-12-28T18:00:00Z", state: "scheduled", media: { file: "teapot/teapot.png", kind: "picture" } };

export const OUT_POST = {
  ...WAITING_POST,
  id: "cup-last-week",
  title: "The blue cup",
  goesOut: "2026-12-21T18:00:00Z",
  state: "out",
  media: { file: "cup/cup.png", kind: "picture" },
  pages: [
    { ...PAGES[0], link: "https://example.com/linkedin/cup" },
    { ...PAGES[1], link: "https://example.com/facebook/cup" },
    { ...PAGES[2], problem: "Instagram turned the picture down." },
  ],
};

export const POSTS = [WAITING_POST, SCHEDULED_POST, OUT_POST];

export const linesOf = (posts: readonly unknown[]) => posts.map((post) => JSON.stringify(post)).join("\n");
