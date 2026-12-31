// The bottom bar of one post (step 186): OK it, change it, or pull it.
import { button, make } from "../home/api.js";
import { answerPost, isMarsOn, postRefOf, readPosts, startMars } from "./posts-data.js";
import { isMissed, oneSidedWords, projectNameOf, scheduledWords, splitPages } from "./posts-words.js";

const SAY_SENDING_MS = 1_000;
const STILL_TRYING_MS = 10_000;
const GIVE_UP_MS = 20_000;
const READ_LIMIT_MS = 10_000;
const LINE_CLOSES_MS = 520;
/** The hub refuses a longer note (NOTE_MAX_LENGTH in lib/decisions/words.ts). */
const LONGEST_NOTE = 500;

const OUTCOMES = ["accepted", "refused", "no_answer", "not_sent", "unreachable"];

const NOT_SURE = "Not sure it landed";
const NOT_THROUGH = "That didn't get through";

/** What a rework goes through: the first three come from what the run really did. */
const STEPS = [["looking", "Reading"], ["building", "Rewriting"], ["checking", "Checking"], ["ready", "Ready"]];
const PICTURE_STEPS = [["looking", "Looking"], ["building", "Making it"], ["checking", "Checking"], ["ready", "Ready"]];

/** Half-typed notes by post, for this visit only. */
const drafts = new Map();
/** Answers still on their way, by post: leaving a post and coming back must not offer a second one. */
const underway = new Map();

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const within = (work, ms) => Promise.race([work, pause(ms).then(() => Promise.reject(new Error("too slow")))]);
const movesLess = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The post as its project has it right now, or undefined when it's gone. Throws when the project can't be asked. */
async function readAgain(post) {
  const { posts, unreachable } = await within(readPosts({ fresh: true }), READ_LIMIT_MS);
  if (unreachable?.includes(post.project)) throw new Error("project unreachable");
  return posts.find((each) => postRefOf(each) === postRefOf(post));
}

/** The post, once it's no longer the one that was answered; null when that can't be seen. */
async function readMovedOn(post) {
  const now = await readAgain(post).catch(() => undefined);
  return now !== undefined && (now.state !== post.state || now.version !== post.version) ? now : null;
}

async function replyTo(post, choice, note) {
  const lost = { outcome: "no_answer", words: "" };
  try {
    const reply = await within(answerPost(post, choice, note), GIVE_UP_MS);
    return OUTCOMES.includes(reply?.outcome) ? reply : lost;
  } catch {
    return lost;
  }
}

function sendOnce(post, choice, note) {
  const ref = postRefOf(post);
  const already = underway.get(ref);
  if (already !== undefined) return already;
  const reply = replyTo(post, choice, note).then((said) => {
    if (choice === "change" && said.outcome === "accepted") drafts.delete(ref);
    return said;
  });
  // Even without an answer it may have landed, so the post itself is asked before anything is said.
  const movedOn = reply
    .then(({ outcome }) => (outcome === "accepted" || outcome === "no_answer" ? readMovedOn(post) : null))
    .then((now) => {
      if (now?.state === "changing") drafts.delete(ref);
      return now;
    })
    .finally(() => underway.delete(ref));
  const sent = { choice, startedAt: Date.now(), reply, movedOn };
  underway.set(ref, sent);
  return sent;
}

function say(title, words, { bad = false } = {}) {
  const line = make("p", bad ? "posts-say posts-bad" : "posts-say");
  if (title !== "") line.append(make("strong", "", title));
  line.append(words);
  if (bad) line.setAttribute("role", "alert");
  return line;
}

function row(className, ...parts) {
  const made = make("div", className);
  made.append(...parts);
  return made;
}

/** How far it is: filled steps are done, the glowing one is now. */
function stepsOf({ step, who }) {
  const steps = make("ol", "fix-steps");
  const names = who === "Sora" ? PICTURE_STEPS : STEPS;
  const now = names.findIndex(([each]) => each === step);
  names.forEach(([, name], place) => {
    const each = make("li", place < now ? "done" : place === now ? "now" : "", name);
    if (place === now) each.setAttribute("aria-current", "step");
    steps.append(each);
  });
  return steps;
}

function soFarOf({ minutes, doing, who }) {
  const time = `${minutes < 1 ? "Just started." : `${minutes} min so far.`}${who === "Sora" ? " A new clip can take an hour." : ""}`;
  return make("p", "fix-minutes", doing === null ? time : `${time} ${doing}`);
}

const answers = (...buttons) => row("posts-answers", ...buttons);
const side = (line, action) => row("posts-side", line, action);

/** No bar at all once it went out on every page. */
const needsFoot = (post) => post.state !== "out" || splitPages(post).refused.length > 0;

/**
 * The `.posts-foot` for this post, or null when it has none (it went out everywhere).
 * It swaps itself as Keani answers, then calls `changed(post)` with the post as it is now.
 * While Mars is on it, `foot.moveAlong(post)` moves her steps without redrawing the bar; false when there's more to show than that.
 */
export function footOf(firstPost, { ask, changed, noteOpened }) {
  if (!needsFoot(firstPost)) return null;
  let post = firstPost;
  let noteIsOpen = false;
  const foot = make("div", "posts-foot");
  const project = () => projectNameOf(post.project);
  // A press that takes the cursor out of the note drops the keyboard, the bar moves, and the tap lands on nothing.
  foot.addEventListener("mousedown", (event) => {
    if (noteIsOpen && event.target.closest("button") !== null) event.preventDefault();
  });
  const ref = () => postRefOf(post);

  function swap(parts, { rises = false } = {}) {
    const focused = document.activeElement;
    const takesFocus = foot.isConnected && (focused === null || focused === document.body || foot.contains(focused));
    const hasNote = parts.some((part) => part.matches(".posts-field"));
    foot.className = `posts-foot${post.state === "waiting" ? " posts-lit" : ""}${rises ? " posts-new" : ""}`;
    foot.replaceChildren(...parts);
    if (takesFocus) focusFirst();
    if (hasNote !== noteIsOpen) {
      noteIsOpen = hasNote;
      // Not in place yet: whoever asked for the bar hears it once they have it.
      if (foot.isConnected) noteOpened(hasNote);
      else queueMicrotask(() => noteOpened(hasNote));
    }
  }

  function focusFirst() {
    const first = foot.querySelector("textarea") ?? foot.querySelector("button") ?? foot.querySelector(".posts-say");
    if (first === null) return;
    if (first.matches(".posts-say")) first.tabIndex = -1;
    first.focus({ preventScroll: true });
  }

  const changeButton = (className = "posts-other") => button(className, "Change this", () => showNote());
  const lookButton = () => button("posts-other", "See where it is", lookAgain);
  const keepButton = () => button("posts-other", "Keep it", () => showPost({ rises: true }));

  function showWaiting(moves) {
    const line = post.change?.state === "done" ? say("Changed after your note", `“${post.change.note}” It only goes out if you OK it.`) : say("", "It only goes out if you OK it.");
    swap([line, answers(button("posts-go", "OK, post it", () => send("ok")), changeButton())], moves);
  }

  function showMissed(moves) {
    const askForDay = button("posts-go", "Ask for a new day", () => ask(`Can we pick a new day for “${post.title}”? `));
    swap([say("It didn't go out", "The day passed without your OK."), answers(askForDay)], moves);
  }

  /** The note goes with a new "Change this"; on a post already sent back it starts Mars again. */
  function showNote() {
    const isSentBack = post.state === "changing";
    if (!isSentBack && isMissed(post)) return showMissed();
    const field = make("label", "posts-field");
    const box = make("textarea");
    box.rows = 3;
    box.maxLength = LONGEST_NOTE;
    box.placeholder = "The words, picture, clip or sound";
    box.value = drafts.get(ref()) ?? (isSentBack ? (post.change?.note ?? "") : "");
    // Sideways, an error takes the question's line, so the box carries its own name too.
    box.setAttribute("aria-label", "What should Mars change?");
    const question = make("span", "", "What should Mars change?");
    question.append(make("small", "", "She starts right away, on your Claude plan."));
    field.append(question, box);
    const sendIt = button("posts-go", "Send to Mars", () => (isSentBack ? startAgain(box.value.trim()) : send("change", box.value.trim())));
    const needsWords = () => (sendIt.disabled = box.value.trim() === "");
    box.addEventListener("input", () => {
      drafts.set(ref(), box.value);
      needsWords();
    });
    needsWords();
    swap([field, answers(sendIt, button("posts-quiet", "Never mind", () => showPost()))]);
  }

  /** Said inside the open note: a fresh box would drop the iPhone's keyboard. */
  function showNoteProblem(line) {
    const box = foot.querySelector("textarea");
    putLine(line);
    foot.querySelector(".posts-sending").classList.remove("posts-sending");
    foot.querySelector(".posts-go").textContent = "Try again";
    for (const each of foot.querySelectorAll("button")) each.disabled = false;
    box.readOnly = false;
    if (document.activeElement === document.body) box.focus({ preventScroll: true });
  }

  /** The bar's one line of words, in place of the last one. */
  function putLine(line) {
    const before = foot.querySelector(".posts-say");
    if (before === null) foot.querySelector(".posts-answers").before(line);
    else before.replaceWith(line);
  }

  function showChanging(moves) {
    const { change = null } = post;
    const note = change?.note || post.note;
    const said = note ? `You said: “${note}” ` : "";
    const held = "It won't go out until you see it again.";
    if (change === null) return swap([say("Sent back to Mars", `${said}${held} She can't start on this one from here, so tell Claude it's there.`)], moves);
    if (change.state === "working") {
      const line = say(`${change.who} is on it`, `${said}${held}`);
      line.setAttribute("role", "status");
      return swap([line, stepsOf(change), soFarOf(change)], moves);
    }
    if (change.state === "stuck") return showStuck(say(`${change.who} got stuck`, `${change.why} ${held}`, { bad: true }), moves);
    const start = note ? button("posts-go", "Start Mars", () => startAgain()) : button("posts-go", "Tell her what to change", () => showNote());
    swap([say("Mars hasn't started", `${said}${held}`), answers(start)], moves);
  }

  function showStuck(line, moves) {
    const again = post.change?.note ? [button("posts-go", "Try again", () => startAgain())] : [];
    swap([line, answers(...again, button("posts-other", "Say it differently", () => showNote()))], moves);
  }

  /** Starts Mars on a post that's already sent back, with a new note or the one she had. */
  async function startAgain(note) {
    // Sora already has this note's picture half; new words go to Mars first.
    const who = note === undefined ? (post.change?.who ?? "Mars") : "Mars";
    const stopSaying = showSending({ startedAt: Date.now() }, `Starting ${who}…`);
    const reply = await within(startMars(post, note), GIVE_UP_MS).catch(() => null);
    const now = await readAgain(post).catch(() => undefined);
    stopSaying();
    if (!foot.isConnected) return;
    const hasMoved = now !== undefined && (isMarsOn(now) || now.state !== post.state || now.version !== post.version);
    if (now !== undefined && (hasMoved || reply?.outcome === "started")) {
      if (note !== undefined) drafts.delete(ref());
      return settleOn(now);
    }
    const line = say(reply === null ? NOT_THROUGH : `${who} didn't start`, reply?.words || "Try again in a moment.", { bad: true });
    if (note !== undefined) return showNoteProblem(line);
    showStuck(line);
  }

  foot.moveAlong = (now) => {
    const steps = foot.querySelector(".fix-steps");
    if (steps === null || !isMarsOn(now) || now.version !== post.version || now.change.note !== post.change.note || now.change.who !== post.change.who) return false;
    post = now;
    steps.replaceWith(stepsOf(now.change));
    foot.querySelector(".fix-minutes").replaceWith(soFarOf(now.change));
    return true;
  };

  function showScheduled(moves) {
    const { title, words, isBad } = scheduledWords(post);
    const line = say(title, words);
    line.classList.toggle("posts-bad", isBad);
    const pullButton = button("posts-other", "Pull it", () => showPullAsk({ rises: true }));
    // Beside the button there's only room for the day.
    swap(isBad || post.note !== null ? [line, answers(pullButton)] : [side(line, pullButton)], moves);
  }

  function showPullAsk(moves) {
    swap([say("Pull this post?", "It won't go out on any page."), answers(button("posts-pull", "Yes, pull it", () => send("pull")), keepButton())], moves);
  }

  function showPulled(moves) {
    // With a note it was pulled some other way, like in Buffer's own app.
    swap([post.note === null ? say("You pulled it", "It didn't go out on any page.") : say("It was pulled", post.note)], moves);
  }

  function showTellMars(line, draft, moves) {
    swap([side(line, button("posts-other", "Tell Mars", () => ask(draft)))], moves);
  }

  function showOneSided(moves) {
    const { title, words, draft } = oneSidedWords(post);
    showTellMars(say(title, words), draft, moves);
  }

  function showFailed(moves) {
    const line = say("It didn't go out", post.note ?? "");
    line.classList.add("posts-bad");
    showTellMars(line, `“${post.title}” didn't go out. `, moves);
  }

  function showPost(moves) {
    const views = { waiting: isMissed(post) ? showMissed : showWaiting, changing: showChanging, scheduled: showScheduled, pulled: showPulled, out: showOneSided, failed: showFailed };
    views[post.state](moves);
  }

  /** The post moved on: the bar first, so the page around it finds it ready. */
  function settleOn(now) {
    post = now;
    if (post.state !== "pulled") foot.closest(".posts-one")?.classList.remove("posts-off");
    if (needsFoot(post)) showPost({ rises: true });
    else swap([]);
    changed(post);
    if (!needsFoot(post)) foot.remove();
  }

  async function lookAgain() {
    for (const each of foot.querySelectorAll("button")) each.disabled = true;
    try {
      const now = await readAgain(post);
      if (!foot.isConnected) return;
      if (now === undefined) swap([say("It isn't here any more", `${project()} doesn't have this post now.`)]);
      else settleOn(now);
    } catch {
      if (foot.isConnected) swap([side(say("Couldn't get through", `Can't reach ${project()} right now.`, { bad: true }), button("posts-other", "Try again", lookAgain))]);
    }
  }

  function send(choice, note) {
    if (choice !== "pull" && isMissed(post)) return showMissed();
    follow(sendOnce(post, choice, note));
  }

  /** Locks the bar while an answer is on its way, and says so once it takes a while. Returns what stops that. */
  function showSending({ startedAt }, words = `Telling ${project()}…`) {
    foot.querySelector(".posts-go, .posts-pull").classList.add("posts-sending");
    for (const each of foot.querySelectorAll("button")) each.disabled = true;
    const box = foot.querySelector("textarea");
    if (box !== null) box.readOnly = true;
    const sayNow = (words) => {
      const line = make("p", "posts-say", words);
      line.setAttribute("role", "status");
      putLine(line);
    };
    const after = (ms, words) => setTimeout(() => sayNow(words), Math.max(0, startedAt + ms - Date.now()));
    const timers = [after(SAY_SENDING_MS, words), after(STILL_TRYING_MS, "Still trying…")];
    return () => timers.forEach(clearTimeout);
  }

  async function follow(sent) {
    const stopSaying = showSending(sent);
    const reply = await sent.reply;
    const accepted = reply.outcome === "accepted";
    if (accepted) stopSaying();
    const closed = accepted ? showAccepted(sent.choice) : null;
    const now = await sent.movedOn;
    await closed;
    stopSaying();
    if (!foot.isConnected) return;
    // Another version means other words than the ones on screen: never put an OK under those.
    const isAnother = now !== null && now.version !== post.version;
    if (now !== null && !isAnother) settleOn(now);
    else if (accepted) showAcceptedUnseen(sent.choice, reply.words);
    else if (isAnother) swap([side(say("This post changed", "Have a look again."), lookButton())]);
    else if (reply.outcome === "no_answer") showLost(sent.choice, NOT_SURE, reply.words);
    else if (reply.outcome === "unreachable") showLost(sent.choice, NOT_THROUGH, reply.words);
    else if (reply.outcome === "not_sent") swap([side(say("Nothing was sent", reply.words, { bad: true }), lookButton())]);
    else showRefused(sent.choice, reply.words);
  }

  function showAccepted(choice) {
    if (choice === "pull") return void foot.closest(".posts-one")?.classList.add("posts-off");
    foot.classList.add("posts-answered");
    return movesLess() ? null : pause(LINE_CLOSES_MS);
  }

  /** Accepted, but the post can't be seen as changed yet: only the project's own words are safe to repeat. */
  function showAcceptedUnseen(choice, words) {
    const title = { ok: "You OK'd it", change: "Mars has your note", pull: "You pulled it" }[choice];
    swap([side(say(title, words), lookButton())], { rises: true });
    foot.classList.remove("posts-lit");
  }

  function showLost(choice, title, words) {
    if (choice === "change") return showNoteProblem(say(title, words || "Your note is still here.", { bad: true }));
    if (choice === "ok") {
      const line = say(title, words || `I can't tell if your OK reached ${project()}. Try again.`, { bad: true });
      return swap([line, answers(button("posts-go", "Try again", () => send("ok")), changeButton())]);
    }
    const line = say(title, words || "I can't tell if it was pulled. Pull it in Buffer's app, or try again.", { bad: true });
    swap([line, answers(button("posts-pull", "Try again", () => send("pull")), keepButton())]);
  }

  function showRefused(choice, words) {
    const line = say(`${project()} couldn't do it`, words, { bad: true });
    if (choice === "change") return showNoteProblem(line);
    // Often it only needs a moment, like a clip still on its way up, so the OK stays on offer.
    swap(choice === "ok" ? [line, answers(button("posts-go", "OK, post it", () => send("ok")), changeButton())] : [side(line, lookButton())]);
  }

  /** Back on a post whose answer is still on its way: the bar it was sent from, still locked. */
  function pickUp(sent) {
    if (sent.choice === "change") showNote();
    else if (sent.choice === "pull") showPullAsk();
    else showWaiting();
    follow(sent);
  }

  const onItsWay = underway.get(ref());
  if (onItsWay === undefined) showPost();
  else pickUp(onItsWay);
  return foot;
}
