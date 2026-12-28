import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readPost, type ProjectPost } from "../../lib/feed/posts";
import { ringDetailOf } from "../../lib/hub/ring-detail";
import { postNewsFileOf, tellNewPosts } from "../../scripts/hub/post-news";
import type { PushPayload } from "../../scripts/hub/push";
import { OUT_POST, SCHEDULED_POST, WAITING_POST } from "./posts-fixture";

const streetPost = (post: object) => ({ ...(readPost(JSON.stringify(post)) as ProjectPost), project: "kettle" });

let folder = "";
let told: PushPayload[] = [];
const tell = (...posts: object[]) => tellNewPosts({ folder, push: (payload) => told.push(payload), writePrivately: (file, text) => writeFileSync(file, text) }, posts.map(streetPost));

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "post-news-"));
  told = [];
});

describe("the buzz when a post is waiting (step 186)", () => {
  it("tells about a waiting post once, even after a restart, and never about the others", () => {
    tell(WAITING_POST, SCHEDULED_POST, OUT_POST);
    tell(WAITING_POST);
    expect(told).toEqual([{ title: "Thursday's post is ready to check", body: "The kettle at night", house: "kettle", post: "kettle/kettle-thursday" }]);
  });

  it("tells again when the post comes back changed", () => {
    tell(WAITING_POST);
    tell({ ...WAITING_POST, version: "v2" });
    expect(told).toHaveLength(2);
  });

  it("carries on when its list can't be read", () => {
    writeFileSync(postNewsFileOf(folder), "{oops");
    tell(WAITING_POST);
    expect(told).toHaveLength(1);
  });

  it("puts a waiting post in the project's Needs you, opening the post itself", () => {
    const detail = ringDetailOf({ project: "kettle", house: null, lastCrewWords: null, plan: null, asks: [], approvals: [], money: null, posts: [WAITING_POST] });
    expect(detail.needs).toEqual([{ kind: "post", words: "Check Thursday's post", from: "mars", open: "/phone/versions/stage/index.html?post=kettle%2Fkettle-thursday" }]);
  });

  it("tells once when Mars got stuck on a sent-back post, and again for the next try (step 187)", () => {
    const stuck = (run: string | null) => tellNewPosts({ folder, push: (payload) => told.push(payload), writePrivately: (file, text) => writeFileSync(file, text), stuckRunOf: () => run }, [streetPost({ ...WAITING_POST, state: "changing" })]);
    stuck(null);
    expect(told).toEqual([]);
    stuck("run-1");
    stuck("run-1");
    expect(told).toEqual([{ title: "Mars got stuck on Thursday's post", body: "The kettle at night. Tap to see why.", house: "kettle", post: "kettle/kettle-thursday" }]);
    stuck("run-2");
    expect(told).toHaveLength(2);
  });
});
