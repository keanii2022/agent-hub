// Mars's Posts tab (step 186): the list, and one post up close.
import { button, make } from "../home/api.js";
import { isMarsOn, onPosts, postRefOf, postsSeen, readPosts } from "./posts-data.js";
import { footOf } from "./posts-foot.js";
import { PAGE_NAMES, isMissed, markedParts, minutesOf, namesOf, pagesOf, projectNameOf, splitPages, standingOf, whenOf } from "./posts-words.js";

const READ_EVERY_MS = 60_000;
/** While Mars is on a post, so her steps move while Keani watches. */
const READ_WHILE_WORKING_MS = 4_000;
const SLOW_MS = 1000;
const EARLIER_AT_MOST = 5;
const SWIPE_PX = 48;
// What Mars makes most, until the real picture says otherwise.
const USUAL_SIZE = { wide: 720, high: 900 };

/** The tab while it's up: null when the panel is closed or another tab shows. */
let tab = null;
let nextRef = "";
let readAt = 0;
/** Real media sizes by address, so a post opened again never jumps. */
const sizes = new Map();

/** What fills the tab. `ask(words)` opens Mars's Talk tab with those words typed, not sent. */
export function postsOf({ ask }) {
  leavePosts();
  const root = make("div", "posts");
  tab = { root, ask, wanted: nextRef, one: null, listKey: "", listPlace: 0, hasRead: false, isMacLost: false, timers: [] };
  nextRef = "";
  tab.timers.push(setTimeout(sayLoading, SLOW_MS), setInterval(readIfOld, READ_EVERY_MS), setInterval(readIfMarsIsOn, READ_WHILE_WORKING_MS));
  tab.stopListening = onPosts(() => {
    readAt = Date.now();
    tab.isMacLost = false;
    draw();
  });
  draw();
  void readAgain();
  return [root];
}

/** The next time the tab draws, it opens this post ("project/id"), or the list for "". */
export function openPostNext(ref) {
  nextRef = ref;
}

/** The panel is closing or another tab is up: the clip stops. */
export function leavePosts() {
  if (tab === null) return;
  tab.one?.close();
  tab.stopListening();
  for (const timer of tab.timers) clearTimeout(timer);
  tab = null;
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) tab?.one?.media.stop();
  else readIfOld();
});

/* ---- reading */

async function readAgain(options) {
  const asking = tab;
  let isLost = false;
  try {
    await readPosts(options);
  } catch {
    isLost = true;
  }
  if (tab !== asking || tab === null) return;
  tab.hasRead = true;
  tab.isMacLost = isLost;
  draw();
}

function readIfOld() {
  // The stage reads the posts too: only ask when nobody has for a while.
  if (tab !== null && !document.hidden && Date.now() - readAt > READ_EVERY_MS / 2) void readAgain();
}

function readIfMarsIsOn() {
  if (tab !== null && !document.hidden && (postsSeen()?.posts ?? []).some(isMarsOn)) void readAgain();
}

function tryAgain() {
  tab.listKey = "";
  tab.hasRead = false;
  tab.root.replaceChildren(calmOf("Reading the posts…"));
  void readAgain({ fresh: true });
}

/* ---- what shows */

const postAt = (ref) => (postsSeen()?.posts ?? []).find((post) => postRefOf(post) === ref);

function draw() {
  if (tab.one !== null) return catchUp(tab.one);
  if (tab.wanted !== "") {
    const wanted = postAt(tab.wanted);
    if (wanted !== undefined) return openOne(wanted);
    if (!tab.hasRead) return;
    tab.wanted = "";
  }
  if (postsSeen() !== null || tab.isMacLost) drawList();
}

function sayLoading() {
  if (tab.root.childElementCount === 0) tab.root.replaceChildren(calmOf("Reading the posts…"));
}

function calmOf(words, more = "", action = null) {
  const calm = make("div", "posts-calm");
  calm.setAttribute("role", "status");
  const say = make("p");
  if (more === "") say.append(words);
  else say.append(make("strong", "", words), more);
  calm.append(say);
  if (action !== null) calm.append(action);
  return calm;
}

/* ---- the list */

/** Who didn't answer the last read, or "" when everyone did. */
function lostName() {
  if (tab.isMacLost) return "the hub";
  return (postsSeen()?.unreachable ?? []).map(projectNameOf).join(" and ");
}

function drawList() {
  const posts = postsSeen()?.posts ?? [];
  const lost = lostName();
  // The day is in the key because "Tomorrow" turns into "Today" with no new posts.
  const key = JSON.stringify([posts, posts.map((post) => isMissed(post)), lost, new Date().toDateString()]);
  if (key === tab.listKey) return;
  tab.listKey = key;
  const focusedRef = tab.root.contains(document.activeElement) ? document.activeElement.dataset.ref : undefined;
  tab.root.className = posts.length === 0 ? "posts" : "posts posts-list";
  tab.root.replaceChildren(...(posts.length === 0 ? [nothingOf(lost)] : listOf(posts, lost)));
  if (focusedRef !== undefined) focusRow(focusedRef);
}

function nothingOf(lost) {
  if (lost !== "") return calmOf(`Couldn't reach ${lost}`, "Anything you already OK'd still goes out on its day.", button("pill glass", "Try again", tryAgain));
  const { ask } = tab;
  return calmOf("No posts yet", "When Mars has one ready, it waits here. Nothing goes out until you OK it.", button("pill glass", "Ask Mars for one", () => ask("Can you make a post about ")));
}

function listOf(posts, lost) {
  const waits = (post) => post.state === "waiting" && !isMissed(post);
  const isEarlier = (post) => ["out", "pulled", "failed"].includes(post.state) || isMissed(post);
  const soonest = [...posts].sort((one, other) => Date.parse(one.goesOut) - Date.parse(other.goesOut));
  const parts = [
    ["Waiting on you", soonest.filter(waits)],
    ["Sent back to Mars", soonest.filter((post) => post.state === "changing")],
    ["Coming up", soonest.filter((post) => post.state === "scheduled")],
    ["Earlier", soonest.filter(isEarlier).reverse().slice(0, EARLIER_AT_MOST)],
  ];
  const shown = parts.filter(([, some]) => some.length > 0).flatMap(([heading, some]) => [make("h4", "", heading), rowsOf(some)]);
  return lost === "" ? shown : [calmOf(`Couldn't reach ${lost} just now. This is how it was last time.`), ...shown];
}

function rowsOf(posts) {
  const rows = make("ul", "posts-rows");
  for (const post of posts) {
    const item = make("li");
    item.append(rowOf(post));
    rows.append(item);
  }
  return rows;
}

function rowOf(post) {
  const row = button("posts-row", "", () => {
    tab.listPlace = tab.root.parentElement.scrollTop;
    openOne(post);
    tab.one.back.focus({ preventScroll: true });
  });
  row.dataset.ref = postRefOf(post);
  const { lines, look } = rowWordsOf(post);
  if (look !== "") row.classList.add(look);
  const words = make("span");
  words.append(make("strong", "", post.title), ...lines);
  row.append(thumbOf(post), words);
  return row;
}

function rowWordsOf(post) {
  const when = whenOf(post.goesOut);
  const pages = make("span", "", pagesOf(post));
  if (post.state === "failed" || isMissed(post)) return { look: "posts-dark", lines: [make("span", "posts-bad", "Didn't go out")] };
  if (post.state === "pulled") return { look: "posts-dark", lines: [make("span", "", "Pulled. It didn't go out.")] };
  if (post.state === "out") return { look: "", lines: [make("span", splitPages(post).refused.length > 0 ? "posts-bad" : "", standingOf(post))] };
  if (post.state === "changing") return { look: "", lines: [make("span", "", when), ...marsWordsOf(post)] };
  if (post.state === "scheduled" && splitPages(post).refused.length > 0) return { look: "", lines: [make("span", "posts-bad", standingOf(post))] };
  if (post.state === "scheduled") return { look: "", lines: [make("span", "", when), pages] };
  const day = make("span", "posts-lit-day");
  day.append(make("i", "need-dot"), when);
  return { look: "posts-waits", lines: [day, pages] };
}

function marsWordsOf({ change = null }) {
  if (change === null) return [];
  if (change.state === "stuck") return [make("span", "posts-bad", `${change.who} got stuck`)];
  return [make("span", "", change.state === "working" ? `${change.who} is on it` : "Mars hasn't started")];
}

function thumbOf(post) {
  const address = coverOf(post);
  const empty = make("i", "posts-thumb");
  if (address === null) return empty;
  const thumb = pictureOf("posts-thumb", address, "");
  thumb.addEventListener("error", () => thumb.replaceWith(empty));
  return thumb;
}

function focusRow(ref) {
  [...tab.root.querySelectorAll(".posts-row")].find((row) => row.dataset.ref === ref)?.focus({ preventScroll: true });
}

function backToList() {
  const ref = postRefOf(tab.one.post);
  tab.one.close();
  tab.one = null;
  tab.listKey = "";
  drawList();
  scrollListTo(tab.listPlace);
  focusRow(ref);
}

/** The panel shrinks back slowly, and until it has, the list is too short to scroll all the way to Keani's place. */
function scrollListTo(place) {
  const list = tab.root.parentElement;
  const settling = new ResizeObserver(() => {
    if (tab?.one === null) list.scrollTop = place;
    if (tab?.one !== null || list.scrollTop >= place - 1) stop();
  });
  const stop = () => {
    settling.disconnect();
    list.removeEventListener("pointerdown", stop);
    list.removeEventListener("wheel", stop);
  };
  list.addEventListener("pointerdown", stop);
  list.addEventListener("wheel", stop, { passive: true });
  list.scrollTop = place;
  settling.observe(list);
}

/* ---- one post */

/** What the answers at the bottom depend on. */
const answerKeyOf = (post) => JSON.stringify([post.version, post.state, isMissed(post), post.note, post.change ?? null, splitPages(post).refused.map(({ page, problem }) => [page, problem])]);

function openOne(post) {
  tab.wanted = "";
  const one = { post, page: post.pages[0].page, isNoting: false, answerKey: answerKeyOf(post), places: [0, 0] };
  tab.one = one;
  one.el = make("article", "posts-one");
  one.back = button("class-back posts-back", "Posts", backToList);
  one.read = make("div");
  one.el.append(one.back, one.read);
  one.keyboardGone = whenKeyboardGoes(() => putBack(one));
  one.close = () => {
    one.media.stop();
    one.keyboardGone.disconnect();
  };
  drawRead(one);
  drawFoot(one);
  tab.root.className = "posts";
  tab.root.replaceChildren(one.el);
}

/** Everything above the answers: what the post is called, its picture or clip, and its words. */
function drawRead(one) {
  const { post } = one;
  one.media?.stop();
  one.when = make("p", "posts-when");
  one.media = mediaOf(post);
  one.text = make("div", "posts-text");
  one.text.append(...wordsOf(one));
  const top = make("div", "posts-top");
  top.append(make("h3", "posts-title", post.title), one.when);
  const read = make("div", "posts-read");
  read.append(top, one.media.el, one.text);
  one.read.replaceWith(read);
  one.read = read;
  showStanding(one);
}

function drawFoot(one) {
  one.el.querySelector(":scope > .posts-foot")?.remove();
  const foot = footOf(one.post, footDoors(one));
  if (foot !== null) one.el.append(foot);
}

function footDoors(one) {
  return {
    ask: tab.ask,
    changed(post) {
      // The answer may land after Keani left this post; the list and Mars's dot still need it.
      if (tab?.one === one) moveOnTo(one, post);
      readPosts({ fresh: true }).catch(() => {});
    },
    noteOpened(isOpen) {
      if (tab?.one !== one) return;
      one.isNoting = isOpen;
      if (!isOpen) return putBack(one);
      one.places = placesOf(one);
      one.media.stop();
    },
  };
}

/** The parts that move with its state: the day line, the light on its picture, and where it went. */
function showStanding({ post, el, when, text }) {
  when.textContent = standingOf(post);
  el.classList.toggle("posts-off", post.state === "pulled" || post.state === "failed");
  text.querySelector(".posts-went")?.remove();
  if (post.state === "out") text.prepend(wentOf(post));
}

/** Shows the post as it is now above the answers. A clip keeps playing unless the post itself was changed. */
function moveOnTo(one, post) {
  const isAnother = post.version !== one.post.version;
  one.post = post;
  one.answerKey = answerKeyOf(post);
  if (!isAnother) return showStanding(one);
  one.page = pageStillIn(post, one.page);
  one.places = placesOf(one);
  drawRead(one);
  putBack(one);
}

/** A new read came in under the open post. */
function catchUp(one) {
  const post = postAt(postRefOf(one.post));
  if (post === undefined || one.isNoting || isAnswering(one)) return;
  const needsNewFoot = answerKeyOf(post) !== one.answerKey;
  const hasMoved = needsNewFoot || JSON.stringify(post) !== JSON.stringify(one.post) || one.when.textContent !== standingOf(post);
  if (!hasMoved) return;
  moveOnTo(one, post);
  if (needsNewFoot && !one.el.querySelector(":scope > .posts-foot")?.moveAlong(post)) drawFoot(one);
}

const pageStillIn = (post, page) => (post.pages.some((each) => each.page === page) ? page : post.pages[0].page);
const isAnswering = (one) => one.el.querySelector(".posts-sending, .posts-answered") !== null;

// Upright the whole post scrolls; sideways only the words do.
const placesOf = (one) => [one.read.scrollTop, one.text.scrollTop];
const putBack = (one) => {
  [one.read.scrollTop, one.text.scrollTop] = one.places;
};

/** Runs `then` each time the keyboard goes down: the panel only has its full height back after that. */
function whenKeyboardGoes(then) {
  const panel = document.getElementById("focus");
  let wasTyping = false;
  const watcher = new MutationObserver(() => {
    const isTyping = panel.classList.contains("typing");
    if (wasTyping && !isTyping) then();
    wasTyping = isTyping;
  });
  watcher.observe(panel, { attributeFilter: ["class"] });
  return watcher;
}

/* ---- its words, a page at a time */

function wordsOf(one) {
  const { pages } = one.post;
  if (pages.length === 1) return [make("p", "posts-only", `On ${namesOf(pages)} only`), pageWordsOf(pages[0])];
  const tabs = make("div", "posts-pages");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Which page");
  const show = (next) => {
    const from = pages.findIndex(({ page }) => page === one.page);
    const to = pages.indexOf(next);
    if (next === undefined || to === from) return;
    one.page = next.page;
    markPage();
    const words = pageWordsOf(next);
    words.classList.add(to > from ? "posts-from-right" : "posts-from-left");
    one.text.querySelector(".posts-words").replaceWith(words);
  };
  const markPage = () => {
    for (const each of tabs.children) each.setAttribute("aria-pressed", String(each.dataset.page === one.page));
  };
  for (const page of pages) {
    const each = button("posts-page", PAGE_NAMES[page.page], () => show(page));
    each.dataset.page = page.page;
    tabs.append(each);
  }
  markPage();
  onSideSwipe(one.text, (by) => show(pages[pages.findIndex(({ page }) => page === one.page) + by]));
  return [tabs, pageWordsOf(pages.find(({ page }) => page === one.page))];
}

function pageWordsOf({ words }) {
  const shown = make("p", "posts-words");
  shown.append(...markedParts(words).map(({ text, isMarked }) => (isMarked ? make("b", "", text) : text)));
  return shown;
}

/** `then(1)` for a swipe to the left, which brings the next page; `then(-1)` for one to the right. */
function onSideSwipe(element, then) {
  let from = null;
  element.addEventListener("touchstart", ({ touches }) => (from = touches.length === 1 ? touches[0] : null), { passive: true });
  element.addEventListener("touchend", ({ changedTouches: [to] }) => {
    if (from === null || !document.getSelection().isCollapsed) return;
    const across = to.clientX - from.clientX;
    if (Math.abs(across) >= SWIPE_PX && Math.abs(across) > 2 * Math.abs(to.clientY - from.clientY)) then(across < 0 ? 1 : -1);
  });
}

/* ---- where it went */

function wentOf(post) {
  const list = make("ul", "posts-went");
  for (const page of post.pages) {
    const item = make("li");
    item.append(pageWentOf(page));
    list.append(item);
  }
  return list;
}

function pageWentOf({ page, link, problem }) {
  const name = PAGE_NAMES[page];
  if (problem !== null) {
    const refused = make("div", "", name);
    refused.append(make("span", "posts-bad", "Didn't go out"), make("small", "", problem));
    return refused;
  }
  if (!isHttps(link)) {
    const took = make("div", "", name);
    took.append(make("span", "", "Went out"));
    return took;
  }
  const open = make("a", "", name);
  open.href = link;
  open.target = "_blank";
  open.rel = "noopener";
  open.append(make("span", "", "Open it"));
  return open;
}

const isHttps = (link) => typeof link === "string" && URL.canParse(link) && new URL(link).protocol === "https:";

/* ---- its picture or clip */

// The version is in the address, or the browser could show the old picture for a post Mars changed.
const addressOf = (url, post) => `${url}?v=${encodeURIComponent(post.version)}`;
const mediaAddressOf = (post) => addressOf(post.mediaUrl, post);

/** A still of the post, or null for a clip without a cover. */
function coverOf(post) {
  if (post.coverUrl !== null) return addressOf(post.coverUrl, post);
  return post.media.kind === "picture" ? mediaAddressOf(post) : null;
}

function pictureOf(className, address, alt) {
  const picture = make("img", className);
  picture.alt = alt;
  picture.src = address;
  return picture;
}

/** `{ el, stop }`: `stop` pauses a clip and lets go of it. */
function mediaOf(post) {
  const el = make("div", "posts-media");
  const address = mediaAddressOf(post);
  const isClip = post.media.kind === "video";
  const resize = (wide, high) => {
    el.style.setProperty("--w", wide);
    el.style.setProperty("--h", high);
  };
  const isThisBig = (wide, high) => {
    if (!(wide > 0 && high > 0)) return;
    sizes.set(address, { wide, high });
    resize(wide, high);
  };
  const { wide, high } = sizes.get(address) ?? USUAL_SIZE;
  resize(wide, high);
  const media = { el, stop() {} };

  const fill = () => {
    const frame = make("div", "posts-frame");
    const spill = spillOf(isClip ? coverOf(post) : address, (cover) => {
      // A cover is the clip's shape, and it lands first.
      if (!sizes.has(address)) resize(cover.naturalWidth, cover.naturalHeight);
    });
    if (spill !== null) frame.append(spill);
    if (isClip) {
      const clip = clipOf(post, address, { isThisBig, isMissing });
      media.stop = clip.stop;
      frame.append(clip.video);
      el.replaceChildren(frame, clip.bar);
      return;
    }
    const picture = pictureOf("posts-shot", address, "The picture");
    picture.addEventListener("load", () => isThisBig(picture.naturalWidth, picture.naturalHeight));
    picture.addEventListener("error", isMissing);
    frame.append(picture);
    el.replaceChildren(frame);
  };
  const isMissing = () => {
    media.stop = () => {};
    const frame = make("div", "posts-frame");
    const missing = make("div", "posts-missing");
    missing.append(make("p", "", `The ${isClip ? "clip" : "picture"} didn't load.`), button("pill glass", "Try again", fill));
    frame.append(missing);
    el.replaceChildren(frame);
  };
  fill();
  return media;
}

/** The picture's own light on the black around it. */
function spillOf(address, arrived) {
  if (address === null) return null;
  const spill = pictureOf("posts-spill", address, "");
  spill.setAttribute("aria-hidden", "true");
  spill.addEventListener("load", () => arrived(spill));
  spill.addEventListener("error", () => spill.remove());
  return spill;
}

function clipOf(post, address, { isThisBig, isMissing }) {
  const { hasSound } = post.media;
  const video = make("video", "posts-shot");
  const bar = make("div", "posts-play");
  let slowTimer = 0;
  let controls = null;
  let length = "";

  const fillBar = (...parts) => {
    const hadFocus = bar.contains(document.activeElement);
    bar.replaceChildren(...parts);
    if (hadFocus) bar.querySelector("button").focus({ preventScroll: true });
  };
  const showStill = (words = hasSound ? "Play with sound" : "Play") => {
    clearTimeout(slowTimer);
    slowTimer = 0;
    controls = null;
    const listen = button("pill glass posts-listen", "", start);
    const more = hasSound ? length : "no sound on this one";
    listen.append(iconOf("play"), words);
    if (more !== "") listen.append(make("span", "", more));
    fillBar(listen);
  };
  const sayGetting = () => {
    const listen = bar.querySelector(".posts-listen");
    listen?.replaceChildren(iconOf("play"), "Getting the clip…");
  };
  function start() {
    // Put back inside the tap: iOS only plays sound for a play() the tap itself makes.
    if (!video.hasAttribute("src")) video.src = address;
    clearTimeout(slowTimer);
    if (controls === null) slowTimer = setTimeout(sayGetting, SLOW_MS);
    video.play().catch(() => {
      if (controls === null) showStill();
    });
  }
  const playOrPause = () => (video.paused ? start() : video.pause());
  const stop = () => {
    if (!video.hasAttribute("src")) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.muted = false;
    showStill();
  };

  video.playsInline = true;
  video.preload = "metadata";
  video.setAttribute("aria-label", "The clip");
  if (post.coverUrl !== null) video.poster = coverOf(post);
  video.src = address;
  video.addEventListener("click", playOrPause);
  video.addEventListener("loadedmetadata", () => {
    isThisBig(video.videoWidth, video.videoHeight);
    if (!Number.isFinite(video.duration)) return;
    length = minutesOf(Math.round(video.duration));
    if (controls === null && slowTimer === 0) showStill();
  });
  video.addEventListener("playing", () => {
    clearTimeout(slowTimer);
    slowTimer = 0;
    if (controls === null) {
      controls = controlsOf(video, { hasSound, playOrPause });
      fillBar(...controls.parts);
    }
    controls.follow();
  });
  for (const change of ["pause", "timeupdate", "durationchange"]) video.addEventListener(change, () => controls?.follow());
  video.addEventListener("ended", () => showStill("Play again"));
  video.addEventListener("error", () => {
    clearTimeout(slowTimer);
    if (video.hasAttribute("src")) isMissing();
  });
  showStill();
  return { video, bar, stop };
}

/** Pause, where in the clip, the time and the sound. `follow` catches them up with the clip. */
function controlsOf(video, { hasSound, playOrPause }) {
  const key = button("posts-key", "", playOrPause);
  const scrub = make("input", "posts-scrub");
  scrub.type = "range";
  scrub.min = "0";
  scrub.step = "0.1";
  scrub.setAttribute("aria-label", "Where in the clip");
  scrub.addEventListener("input", () => {
    video.currentTime = Number(scrub.value);
    follow();
  });
  const time = make("span", "posts-time");
  const sound = button("posts-key", "", () => {
    video.muted = !video.muted;
    follow();
  }, "Sound");
  sound.append(iconOf("sound"));
  let shownIcon = "";
  function follow() {
    const icon = video.paused ? "play" : "pause";
    if (icon !== shownIcon) {
      shownIcon = icon;
      key.replaceChildren(iconOf(icon));
      key.setAttribute("aria-label", video.paused ? "Play" : "Pause");
    }
    const long = Number.isFinite(video.duration) ? video.duration : 0;
    scrub.max = String(long);
    scrub.value = String(video.currentTime);
    scrub.style.setProperty("--played", `${long === 0 ? 0 : (video.currentTime / long) * 100}%`);
    time.textContent = minutesOf(video.currentTime);
    scrub.setAttribute("aria-valuetext", time.textContent);
    sound.setAttribute("aria-pressed", String(!video.muted));
  }
  follow();
  return { parts: hasSound ? [key, scrub, time, sound] : [key, scrub, time], follow };
}

const PAUSE_BAR = { width: 3.6, height: 14, rx: 1.2 };
const ICONS = {
  play: { wide: 13, high: 15, shapes: [["path", { d: "M1.5 1.2v12.6c0 .6.7 1 1.2.7l9.4-6.3c.5-.3.5-1 0-1.4L2.7.5c-.5-.3-1.2.1-1.2.7z" }]] },
  pause: { wide: 12, high: 14, shapes: [["rect", { x: 1, ...PAUSE_BAR }], ["rect", { x: 7.4, ...PAUSE_BAR }]] },
  sound: {
    wide: 19,
    high: 16,
    shapes: [
      ["path", { d: "M0 5.6v4.8c0 .5.4.9.9.9h2.5l4 3.5c.6.5 1.5.1 1.5-.7V1.9c0-.8-.9-1.2-1.5-.7l-4 3.5H.9c-.5 0-.9.4-.9.9z" }],
      ["path", { d: "M12 5.1a4 4 0 0 1 0 5.8M14.5 2.6a7.6 7.6 0 0 1 0 10.8", fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round" }],
    ],
  },
};

function iconOf(name) {
  const { wide, high, shapes } = ICONS[name];
  const draw = (tag, attributes) => {
    const made = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value);
    return made;
  };
  const icon = draw("svg", { width: wide, height: high, viewBox: `0 0 ${wide} ${high}`, "aria-hidden": "true" });
  icon.append(...shapes.map(([tag, attributes]) => draw(tag, attributes)));
  return icon;
}
