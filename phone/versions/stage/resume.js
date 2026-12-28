// Resumes (step 182): Big Bro's third tab. Keani's own resume, and one for anybody they meet who needs it.
// Everything here saves on the Mac as it goes; Claude runs only on a button that says so.
import { at, button, get, make, post, postBytes } from "../home/api.js";

const POLL_MS = 4000;
const ONE_RUN = "One Claude run on your plan.";
const ONE_OR_TWO_RUNS = "One Claude run on your plan, two if he has to fix something.";
const NO_ANSWER = "Couldn't reach the Mac. Try again.";

const FIT_WORDS = { good: "Good fit", stretch: "It's a stretch", reach: "It's a reach" };
const RUN_WORDS = { answer: "He's reading the job post.", write: "He's writing it.", fix: "He's fixing what the checks caught." };

let box = null;
/** Where Keani was, so switching tabs or a closed panel comes back to the same page. */
let place = { page: "list" };
let polling = 0;
let say = "plain";
/** Goes up with every page, so an answer that comes back late never draws over a newer one. */
let visit = 0;

const words = (tag, className, text) => make(tag, className, text);
const whose = (person) => (person.mine ? "your" : "their");

export function resumesOf() {
  box = make("div", "resumes");
  void open(place);
  return [box];
}

async function open(next) {
  // A poll draws the same page again: it stays where Keani scrolled it.
  const isAgain = next === place && box.childElementCount > 0;
  place = next;
  clearTimeout(polling);
  visit += 1;
  const mine = visit;
  const draw = { list: drawList, new: drawNew, person: drawPerson, start: drawStart, resume: drawResume, ask: drawAsk, job: drawJob, contact: drawContact }[next.page];
  try {
    const parts = await draw(next, () => mine === visit);
    if (mine === visit && parts !== null) fill(parts, isAgain);
  } catch {
    if (mine === visit) fill([words("p", "resume-why", NO_ANSWER), button("pill", "Try again", () => void open(next))]);
  }
}

function fill(parts, isAgain = false) {
  const scroller = box.closest(".tab-page");
  const top = isAgain ? (scroller?.scrollTop ?? 0) : 0;
  box.replaceChildren(...parts.filter(Boolean));
  if (scroller !== null) scroller.scrollTop = top;
}

const backTo = (label, next) => button("class-back resume-back", label, () => void open(next));
const heading = (text) => words("h3", "resume-title", text);
const note = (text) => words("p", "resume-note", text);

/** The one thing to do next is the only button in the accent colour. */
const go = (text, press) => button("resume-go", text, press);

/** Runs `press` with every button held, and shows the reason when the Mac says no. */
async function send(holder, why, press) {
  const held = [...holder.querySelectorAll("button, input, textarea")].filter((one) => !one.disabled);
  for (const one of held) one.disabled = true;
  why.textContent = "";
  let reply = null;
  try {
    reply = await press();
  } catch {
    reply = { reason: NO_ANSWER };
  }
  for (const one of held) one.disabled = false;
  if (reply?.reason) {
    why.textContent = reply.reason;
    return null;
  }
  return reply;
}

const whyLine = () => {
  const line = words("p", "resume-why", "");
  line.setAttribute("role", "alert");
  return line;
};

function field(label, value, { rows = 0, type = "text", hint = "", autocomplete = "off" } = {}) {
  const holder = make("label", "resume-field");
  holder.append(words("span", "", label));
  const input = make(rows > 0 ? "textarea" : "input");
  if (rows > 0) input.rows = rows;
  else input.type = type;
  input.value = value;
  input.placeholder = hint;
  input.autocomplete = autocomplete;
  holder.append(input);
  return { holder, input };
}

const buttons = (...all) => {
  const row = make("div", "resume-buttons");
  row.append(...all.filter(Boolean));
  return row;
};

// ---- Everyone

async function drawList(_, isCurrent) {
  const { people } = await get("resumes");
  if (!isCurrent()) return null;
  const list = make("ul", "resume-people");
  for (const person of people) {
    const row = make("li");
    const open_ = button("resume-person", "", () => void open({ page: "person", id: person.id }));
    open_.append(words("strong", "", person.name), words("span", "", person.running ? "He's working on it" : person.ready ? "Ready to send" : person.failed ? "Didn't finish" : "Not written yet"));
    row.append(open_);
    list.append(row);
  }
  const hasMine = people.some((person) => person.mine);
  if (people.some((person) => person.running)) polling = setTimeout(() => box.isConnected && isCurrent() && void open(place), POLL_MS);
  const addMine = async () => {
    const added = await send(box, why, () => post("resumes", { mine: true }));
    if (added) void open({ page: "start", id: added.id });
  };
  const why = whyLine();
  return [
    people.length === 0 && note("Yours, or one for somebody who doesn't have one. It all stays on your Mac."),
    people.length > 0 && list,
    why,
    buttons(!hasMine && go("Add mine", addMine), hasMine ? go("Someone new", () => void open({ page: "new" })) : button("pill", "Someone new", () => void open({ page: "new" }))),
  ];
}

function drawNew() {
  const why = whyLine();
  const form = make("form", "resume-page");
  const consent = [heading("Ask them first"), words("p", "resume-aloud", "Is it okay if I save your details on my computer? Nobody else sees them, and I can delete them any time."), buttons(go("They said yes", () => askName()), button("pill", "Not now", () => void open({ page: "list" })))];
  const askName = () => {
    const name = field("What's their first name?", "");
    form.replaceChildren(name.holder, why, buttons(go("Next", () => form.requestSubmit())));
    name.input.focus();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const added = await send(form, why, () => post("resumes", { name: name.input.value, okToSave: true }));
      if (added) void open({ page: "start", id: added.id });
    };
  };
  form.append(...consent);
  return [backTo("Resumes", { page: "list" }), form];
}

// ---- What they've done

async function drawStart({ id }) {
  const person = await get(at("resumes", id));
  if (person.reason) return gone();
  return [
    backTo("Resumes", { page: "list" }),
    heading(person.mine ? "Do you have a resume?" : `Does ${person.name} have a resume?`),
    buttons(go("Yes, add it", () => void open({ page: "resume", id })), button("pill", "No, start from nothing", () => void open({ page: "ask", id, step: 0 }))),
    note("Starting from nothing is a few short questions you can read out loud."),
  ];
}

const gone = () => [note("They're not in here anymore."), buttons(go("Resumes", () => void open({ page: "list" })))];

async function drawResume({ id }) {
  const person = await get(at("resumes", id));
  if (person.reason) return gone();
  const why = whyLine();
  const holder = make("div", "resume-page");
  const text = field(person.mine ? "Your resume" : `${person.name}'s resume`, person.resume, { rows: 4, hint: "Paste it here" });
  const told = note("PDF, Word or plain text.");
  const pick = make("label", "pill resume-pick");
  const file = make("input");
  file.type = "file";
  file.accept = ".pdf,.doc,.docx,.rtf,.txt,application/pdf";
  pick.append("Pick a file", file);
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    told.textContent = "Reading it…";
    const read = await send(holder, why, () => postBytes(at("resumes", id, "file"), chosen));
    told.textContent = read ? "Check that it read right, then save." : "PDF, Word or plain text.";
    if (read) text.input.value = read.words;
    file.value = "";
  });
  const save = async () => {
    if (text.input.value.trim() === "") return void (why.textContent = "Paste it or pick a file first.");
    const saved = await send(holder, why, () => post(at("resumes", id), { resume: text.input.value }));
    if (saved) void open({ page: "person", id });
  };
  holder.append(text.holder, buttons(pick), told, why, buttons(go("Save", save)));
  return [backTo(person.start === null ? "Back" : person.name, { page: person.start === null ? "start" : "person", id }), holder];
}

/** The fixed questions, in the order they're read out loud. Each work question repeats for every job they name. */
function questionsOf(answers) {
  const jobs = answers.jobs.length === 0 ? [blankJob()] : answers.jobs;
  return [
    ...jobs.flatMap((_, job) => [
      { job, key: "what", ask: job === 0 ? "What work have you done? Paid or not: a job, helping family, a club, something of your own." : "What was the next one?" },
      { job, key: "paid", ask: "Were you paid for it?", choices: [["Yes", true], ["No", false]] },
      { job, key: "when", ask: "When was that? Rough is fine.", short: true },
      { job, key: "did", ask: "What did you do there? One thing on each line.", rows: 3 },
      { job, key: "amount", ask: "How much, or how many? Like people served a day, or hours a week." },
      ...(job === jobs.length - 1 && jobs.length < 6 ? [{ job, key: "more", ask: "Any other work?", choices: [["Yes", true], ["No", false]] }] : []),
    ]),
    { key: "school", ask: "Where did you go to school, or what have you studied?" },
    { key: "goodAt", ask: "What are you good at? What do people ask you for help with?" },
    { key: "lookingFor", ask: "What kind of work are you looking for?" },
    { contact: "fullName", ask: "What's your full name?", short: true },
    { contact: "phone", ask: "What's your phone number?", short: true, type: "tel" },
    { contact: "email", ask: "What's your email?", short: true, type: "email" },
    { contact: "city", ask: "What city are you in?", short: true },
  ];
}

const blankJob = () => ({ what: "", paid: null, when: "", did: "", amount: "" });

async function drawAsk({ id, step, answers: kept, contact: keptContact }) {
  const person = kept ? null : await get(at("resumes", id));
  if (person?.reason) return gone();
  const answers = kept ?? { ...person.answers, jobs: person.answers.jobs.length > 0 ? person.answers.jobs : [blankJob()] };
  const contact = keptContact ?? person.contact;
  const questions = questionsOf(answers);
  const question = questions[step];
  if (question === undefined) return void open({ page: "person", id }), null;
  const job = question.job === undefined ? null : answers.jobs[question.job];
  const why = whyLine();
  const form = make("form", "resume-page");
  const move = (to) => open({ page: "ask", id, step: to, answers, contact });

  /** Saved after every answer, so a closed phone never loses what somebody already said. */
  const answered = async (value) => {
    let next = step + 1;
    if (question.contact) contact[question.contact] = value;
    else if (question.key === "more") {
      // "Any other work?" is only asked after the last one, so the new job's first question lands where it was.
      if (value) {
        answers.jobs.push(blankJob());
        next = step;
      }
    } else if (job !== null) {
      job[question.key] = value;
      // Nothing there: that one goes, and it's on to the next job, or to school.
      if (question.key === "what" && value === "") {
        answers.jobs.splice(question.job, 1);
        const isLast = question.job === answers.jobs.length;
        if (answers.jobs.length === 0) answers.jobs.push(blankJob());
        next = isLast ? questionsOf(answers).findIndex((one) => one.key === "school") : step;
      }
    } else answers[question.key] = value;
    const saved = await send(form, why, () => post(at("resumes", id), { answers, contact }));
    if (saved) void (next >= questionsOf(answers).length ? open({ page: "person", id }) : move(next));
  };

  const back = button("class-back resume-back", "Back", () => void (step === 0 ? open({ page: "list" }) : move(step - 1)));
  const count = words("p", "resume-count", `${step + 1} of ${questions.length}`);
  if (question.choices) {
    form.append(words("p", "resume-aloud", question.ask), why, buttons(...question.choices.map(([label, value]) => button("pill", label, () => void answered(value))), question.key === "paid" && button("resume-quiet", "Don't know", () => void answered(null))));
  } else {
    const value = question.contact ? contact[question.contact] : job !== null ? job[question.key] : answers[question.key];
    const input = make(question.short ? "input" : "textarea");
    if (question.short) input.type = question.type ?? "text";
    else input.rows = question.rows ?? 2;
    input.value = value;
    input.autocomplete = "off";
    input.setAttribute("aria-label", question.ask);
    const holder = make("div", "resume-field");
    holder.append(input);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (input.value.trim() === "") return void (why.textContent = "Type what they said, or tap Don't know.");
      void answered(input.value.trim());
    };
    form.append(words("p", "resume-aloud", question.ask), holder, why, buttons(go("Next", () => form.requestSubmit()), button("resume-quiet", "Don't know", () => void answered(""))));
  }
  const top = make("div", "resume-top");
  top.append(back, count);
  return [top, form];
}

async function drawJob({ id }) {
  const person = await get(at("resumes", id));
  if (person.reason) return gone();
  const why = whyLine();
  const holder = make("div", "resume-page");
  const text = field("The job post", person.job, { rows: 5, hint: "Paste the whole thing" });
  const save = (job) => async () => {
    if (await send(holder, why, () => post(at("resumes", id), { job }))) void open({ page: "person", id });
  };
  holder.append(text.holder, why, buttons(go("Save", () => void save(text.input.value)()), person.job !== "" && button("pill", "Remove it", save(""))));
  return [backTo(person.name, { page: "person", id }), holder];
}

async function drawContact({ id }) {
  const person = await get(at("resumes", id));
  if (person.reason) return gone();
  const why = whyLine();
  const holder = make("div", "resume-page");
  const fields = {
    fullName: field("Full name", person.contact.fullName),
    phone: field("Phone", person.contact.phone, { type: "tel" }),
    email: field("Email", person.contact.email, { type: "email" }),
    city: field("City", person.contact.city),
    link: field("Link", person.contact.link, { hint: "LinkedIn or a website" }),
  };
  const save = async () => {
    const contact = Object.fromEntries(Object.entries(fields).map(([key, one]) => [key, one.input.value]));
    if (await send(holder, why, () => post(at("resumes", id), { contact }))) void open({ page: "person", id });
  };
  holder.append(...Object.values(fields).map((one) => one.holder), why, buttons(go("Save", () => void save())));
  return [backTo(person.name, { page: "person", id }), holder];
}

// ---- One person

async function drawPerson({ id }, isCurrent) {
  const person = await get(at("resumes", id));
  if (!isCurrent()) return null;
  if (person.reason) return gone();
  if (person.start === null) return void open({ page: "start", id }), null;
  if (person.running !== null) polling = setTimeout(() => box.isConnected && isCurrent() && void open(place), POLL_MS);
  const holder = make("div", "resume-page");
  const name = heading(person.mine ? "Your resume" : person.name);
  holder.append(...[name, ...nextOf(person, holder), person.running === null && person.made && !person.made.stale && madeOf(person), person.running === null && answerOf(person), detailsOf(person), deleteOf(person, holder)].filter(Boolean));
  return [backTo("Resumes", { page: "list" }), holder];
}

/** The one next thing for this person, with what it costs said beside it. */
function nextOf(person, holder) {
  const why = whyLine();
  if (person.running !== null) {
    const busy = make("div", "resume-busy");
    busy.setAttribute("role", "status");
    busy.append(words("strong", "", RUN_WORDS[person.running]), words("span", "", "You can close this. It keeps going."));
    return [busy];
  }
  const start = (what, body) => async () => {
    if (await send(holder, why, () => post(at("resumes", person.id, what), body))) void open({ page: "person", id: person.id });
  };
  const failed = person.failed && words("p", "resume-why", person.failed);
  if (!person.hasFacts) return [failed, buttons(go(person.mine ? "Add what you've done" : "Add what they've done", () => void open({ page: "start", id: person.id })))];
  const isWritten = person.made && !person.made.stale;
  if (isWritten) return [failed];
  const old = person.made?.stale && note("Something changed since the last one, so it needs writing again.");
  if (person.job !== "" && (!person.answer || person.answer.stale)) {
    return [failed, old, buttons(go("Get the straight answer", start("answer"))), note(`Before anything's written: does this job fit? ${ONE_RUN}`), why];
  }
  if (person.job === "") return [failed, old, buttons(go("Write the resume", start("write")), button("pill", "Add a job post", () => void open({ page: "job", id: person.id }))), note(`With no job post it's a good general one. ${ONE_OR_TWO_RUNS}`), why];
  const { fit, why: reason, missing, closer } = person.answer;
  const verdict = make("div", "resume-fit");
  verdict.dataset.fit = fit;
  verdict.append(words("strong", "", FIT_WORDS[fit]), words("p", "", reason));
  if (missing.length > 0) verdict.append(words("p", "resume-missing", `Missing: ${missing.join(" · ")}`));
  if (closer) verdict.append(words("p", "", `Closer to what's here: ${closer}.`));
  if (fit === "good") return [failed, old, verdict, buttons(go("Write the resume", start("write"))), note(ONE_OR_TWO_RUNS), why];
  return [failed, old, verdict, words("p", "resume-still", "Still want to do it?"), buttons(go("Yes, write it", start("write", { anyway: true })), button("pill", "Try another job", () => void open({ page: "job", id: person.id }))), note(ONE_OR_TWO_RUNS), why];
}

function answerOf(person) {
  if (!person.answer || person.answer.stale) return null;
  const part = make("section", "resume-part");
  part.append(words("h4", "", "What the job asks for"));
  if (person.made && !person.made.stale) part.append(note(`${FIT_WORDS[person.answer.fit]}. ${person.answer.why}`));
  const list = make("ul", "resume-pairs");
  for (const one of person.answer.asks) {
    const row = make("li");
    row.append(words("strong", "", one.must ? one.ask : `${one.ask} (nice to have)`));
    const has = one.proof.length > 0;
    const proof = words("span", has ? "" : "resume-none", has ? one.proof.join(" · ") : one.onlyYouKnow ? "It doesn't say. Check this one yourself." : "Nothing here");
    row.append(proof);
    list.append(row);
  }
  part.append(list);
  return part;
}

/** A short stamp of what's on the page, so a changed name or line asks for a fresh picture. */
const stampOf = (person) => [...JSON.stringify([person.made, person.contact])].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) >>> 0, 7).toString(36);

function madeOf(person) {
  const part = make("section", "resume-made");
  const why = whyLine();
  const picture = make("img", "resume-picture");
  const sendIt = go("Getting it ready…", () => void share());
  let pdf = null;
  let turn = 0;
  const share = async () => {
    if (pdf === null) return;
    const file = new File([pdf], `${person.contact.fullName || (person.mine ? "My" : person.name)} resume.pdf`, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) {
      // Closing the share sheet without sending isn't a problem to report.
      return navigator.share({ files: [file] }).catch((problem) => {
        if (problem?.name !== "AbortError") why.textContent = "That didn't open. Try again.";
      });
    }
    const link = make("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  const lines = make("ul", "resume-pairs");
  const show = async () => {
    turn += 1;
    const mine = turn;
    pdf = null;
    why.textContent = "";
    sendIt.textContent = "Getting it ready…";
    sendIt.disabled = true;
    const query = `say=${say}&v=${stampOf(person)}`;
    picture.src = `/api/resumes/${person.id}/page.png?${query}`;
    picture.alt = `The resume, ${say} wording. Every line is written out below.`;
    lines.replaceChildren(...linesOf(person.made));
    // The PDF is fetched ahead: iOS opens its share sheet only straight from a tap.
    try {
      const answer = await fetch(`/api/resumes/${person.id}/resume.pdf?${query}`, { credentials: "same-origin" });
      const got = answer.ok ? await answer.blob() : null;
      if (mine !== turn) return;
      if (got === null) throw new Error("no page");
      pdf = got;
      sendIt.textContent = "Send it";
      sendIt.disabled = false;
    } catch {
      if (mine !== turn) return;
      sendIt.textContent = "Send it";
      why.textContent = "The page couldn't be made. Close this and open it again.";
    }
  };
  const how = make("div", "resume-say");
  how.setAttribute("role", "group");
  how.setAttribute("aria-label", "How it says it");
  for (const [key, label] of [["plain", "Plain"], ["polished", "Polished"]]) {
    const one = button("resume-way", label, () => {
      if (say === key) return;
      say = key;
      for (const each of how.children) each.setAttribute("aria-pressed", String(each === one));
      void show();
    });
    one.setAttribute("aria-pressed", String(say === key));
    how.append(one);
  }
  part.append(picture, how, buttons(sendIt), why);
  if (person.contact.fullName === "" || (person.contact.email === "" && person.contact.phone === "")) part.append(note(`It's missing ${whose(person)} ${person.contact.fullName === "" ? "full name" : "phone or email"}. Add it below.`));
  part.append(words("h4", "", "Each line, and where it came from"), lines);
  const { leftOut } = person.made;
  if (leftOut.length > 0) {
    const out = make("details", "resume-out");
    const list = make("ul", "resume-pairs");
    for (const one of leftOut) {
      const row = make("li");
      row.append(words("strong", "", one.text), words("span", "", one.why));
      list.append(row);
    }
    out.append(words("summary", "", leftOut.length === 1 ? "1 thing was left out" : `${leftOut.length} things were left out`), list);
    part.append(out);
  }
  void show();
  return part;
}

function linesOf(made) {
  const pairs = [...made.sections.flatMap((section) => section.entries.flatMap((entry) => entry.lines.map((line) => [line[say], line.proof]))), ...made.skills.map((skill) => [skill.name, skill.proof])];
  return pairs.map(([line, proof]) => {
    const row = make("li");
    row.append(words("strong", "", line), words("span", "", proof.join(" · ")));
    return row;
  });
}

/** What's saved about them, each with a way to change it. Held while he's working, so he never writes about words that just changed. */
function detailsOf(person) {
  const part = make("section", "resume-part");
  part.append(words("h4", "", person.mine ? "What it's made from" : `What ${person.name} gave you`));
  const { answers, contact } = person;
  const done = person.start === "resume" ? person.resume.split("\n").find((line) => line.trim() !== "") : answers.jobs.map((job) => job.what).filter(Boolean).join(", ");
  const isTyped = person.start === "questions";
  const rows = [
    [isTyped ? "Answers" : "Resume", done || "Nothing yet", { page: isTyped ? "ask" : "resume", id: person.id, step: 0 }],
    ["Job post", person.job.split("\n").find((line) => line.trim() !== "") ?? "None", { page: "job", id: person.id }],
    ["On top of the page", [contact.fullName, contact.phone, contact.email, contact.city].filter(Boolean).join(", ") || "Nothing yet", { page: "contact", id: person.id }],
  ];
  for (const [label, value, to] of rows) {
    const row = button("resume-row", "", () => void open(to), `Change ${label.toLowerCase()}`);
    row.append(words("strong", "", label), words("span", "", value));
    row.disabled = person.running !== null;
    part.append(row);
  }
  return part;
}

function deleteOf(person, holder) {
  const part = make("div", "resume-delete");
  const why = whyLine();
  const ask = button("resume-quiet", person.mine ? "Delete mine" : `Delete everything about ${person.name}`, () => {
    const sure = async () => {
      if (await send(holder, why, () => post(at("resumes", person.id, "delete")))) void open({ page: "list" });
    };
    part.replaceChildren(words("p", "", `This deletes everything saved here${person.mine ? "" : ` about ${person.name}`} and can't be undone.`), buttons(button("pill resume-sure", "Delete it", () => void sure()), button("pill", "Keep it", () => part.replaceChildren(ask, why))), why);
  });
  part.append(ask, why);
  return part;
}
