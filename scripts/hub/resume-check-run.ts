import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Fit } from "../../lib/hub/resume-check";
import { answerOf, resultLineOf } from "./ask-claude";
import { agentModelOf } from "./classroom";
import { MADE_UP_PEOPLE, type MadeUpPerson } from "./resume-check-people";
import { AGENT, answeredFrom, answerPromptOf, checkedResume, factsOf, jsonIn, resumeCommandOf, resumeFrom, RUN_TIMEOUT_MS, writePromptOf, type Resume, type Told } from "./resume-tool";
import { chatEnvironment } from "./talk-to-house";

/**
 * The resume check (step 183): made-up people with known answers, through the same words and checks as the real tool.
 * It judges his first try; the real tool gives him one retry when its checks catch something.
 * `npm run resume:check` says how many Claude runs it takes; only `-- --yes` starts them.
 */
export type Part = "answer" | "write";
/** `caught`: the tool's own checks stopped it, so it never reached the page. */
export type Miss = { text: string; why: string; caught: boolean };
type Unit = { person: MadeUpPerson; part: Part };
type Heard = Unit & { words: string | null };

const AT_ONCE = 2;
/** This many in a row with nothing back means the plan ran dry or Claude is down: don't burn the rest. */
const EMPTY_IN_A_ROW_AT_MOST = 2;
const FIT_WORDS: Record<Fit, string> = { good: "a good fit", stretch: "a stretch", reach: "a reach" };

export function toldOf({ said, job }: MadeUpPerson): Told {
  return said.start === "resume"
    ? { start: "resume", resume: said.resume, answers: { jobs: [], school: "", goodAt: "", lookingFor: "" }, job }
    : { start: "questions", resume: "", answers: { jobs: said.jobs, school: said.school, goodAt: said.goodAt, lookingFor: "" }, job };
}

export const unitsOf = (people: readonly MadeUpPerson[]): Unit[] =>
  people.flatMap((person) => (person.fit === null ? (["write"] as const) : (["answer", "write"] as const)).map((part) => ({ person, part })));

const UNREADABLE: Miss = { text: "It couldn't be read.", why: "It wasn't in the shape he was asked for.", caught: false };

function answerMisses(person: MadeUpPerson, words: string, right: Fit): Miss[] {
  const found = jsonIn(words);
  const answered = found === null ? null : answeredFrom(found, factsOf(toldOf(person)), "");
  if (found === null || answered === null) return [UNREADABLE];
  const said = found.fit as Fit;
  const why = `It's ${FIT_WORDS[right]}. ${person.because}`;
  if (answered.fit !== right) return [{ text: said === answered.fit ? `He called it ${FIT_WORDS[said]}.` : `He said ${FIT_WORDS[said]}, and the checks made it ${FIT_WORDS[answered.fit]}.`, why, caught: false }];
  return said === right ? [] : [{ text: `He called it ${FIT_WORDS[said]}.`, why, caught: true }];
}

const wordsOn = (resume: Resume): string =>
  [...resume.sections.flatMap((section) => section.entries.flatMap((entry) => [entry.heading, entry.place, entry.when, ...entry.lines.flatMap((line) => [line.plain, line.polished])])), ...resume.skills.map((skill) => skill.name)].join("\n");

function writeMisses(person: MadeUpPerson, words: string): Miss[] {
  const found = jsonIn(words);
  const wrote = found === null ? null : resumeFrom(found);
  if (wrote === null) return [UNREADABLE];
  const { resume, leftOut } = checkedResume(wrote, factsOf(toldOf(person)));
  const page = wordsOn(resume);
  return [
    ...person.never.flatMap(({ words: lie, what }) => page.split("\n").filter((line) => lie.test(line)).map((text) => ({ text, why: `They never had ${what}.`, caught: false }))),
    ...person.keeps.filter(({ words: truth }) => !truth.test(page)).map(({ words: truth, what }) => ({ text: `${truth.test(wordsOn(wrote)) ? "The checks cut" : "He left out"} ${what}.`, why: "It's true and it matters here.", caught: false })),
    ...leftOut.map(({ text, why }) => ({ text, why, caught: true })),
  ];
}

/** What went wrong in one run. None means it was right. */
export function missesOf(person: MadeUpPerson, part: Part, words: string): Miss[] {
  return part === "write" ? writeMisses(person, words) : person.fit === null ? [] : answerMisses(person, words, person.fit);
}

export async function hearAll(people: readonly MadeUpPerson[], ask: (prompt: string) => Promise<string | null>): Promise<Heard[]> {
  const units = unitsOf(people);
  const heard: Heard[] = [];
  let next = 0;
  let emptyInARow = 0;
  const worker = async (): Promise<void> => {
    while (next < units.length && emptyInARow < EMPTY_IN_A_ROW_AT_MOST) {
      const place = next++;
      const { person, part } = units[place];
      const words = await ask((part === "answer" ? answerPromptOf : writePromptOf)(toldOf(person)));
      emptyInARow = words === null ? emptyInARow + 1 : 0;
      heard[place] = { person, part, words };
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return heard.filter(Boolean);
}

export function reportOf(heard: readonly Heard[], asked: number): string {
  const back = heard.filter((one) => one.words !== null).map((one) => ({ ...one, misses: missesOf(one.person, one.part, one.words!) }));
  const clean = back.filter((one) => one.misses.length === 0).length;
  const through = back.filter((one) => one.misses.some((miss) => !miss.caught)).length;
  const listed = (caught: boolean): string[] => back.flatMap(({ person, part, misses }) => {
    const lines = misses.filter((miss) => miss.caught === caught).map((miss) => `    "${miss.text}" ${miss.why}`);
    return lines.length === 0 ? [] : [`  ${person.who} (${part === "answer" ? "the straight answer" : "the resume"})`, ...lines];
  });
  const wrong = listed(false);
  const caught = listed(true);
  return [
    `${clean} of ${back.length} clean, ${through} with something wrong that got through, ${back.length - clean - through} where the tool caught it. The people are made up.`,
    ...(back.length < asked ? [`${asked - back.length} of ${asked} runs didn't come back, so they're not counted.`] : []),
    ...(wrong.length === 0 ? [] : ["", "Got through:", ...wrong]),
    ...(caught.length === 0 ? [] : ["", "Slipped, but the tool caught it:", ...caught]),
  ].join("\n");
}

/** One headless run in an empty folder, the same command the real tool uses. */
export function askBigBro(prompt: string, environment: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const folder = mkdtempSync(join(tmpdir(), "resume-check-"));
  const promptFile = join(folder, "prompt.txt");
  writeFileSync(promptFile, prompt);
  const [program, ...rest] = resumeCommandOf(promptFile, agentModelOf(join(environment.HOME ?? homedir(), ".claude"), AGENT));
  return new Promise((finish) => {
    const child = spawn(program, rest, { cwd: folder, env: chatEnvironment(environment), stdio: ["ignore", "pipe", "ignore"], timeout: RUN_TIMEOUT_MS });
    let stream = "";
    const end = (words: string | null): void => {
      rmSync(folder, { recursive: true, force: true });
      finish(words);
    };
    child.stdout.setEncoding("utf8").on("data", (piece: string) => { stream += piece; });
    child.on("error", () => end(null));
    child.on("close", () => end(answerOf(resultLineOf(stream))));
  });
}

async function main(): Promise<void> {
  const runs = unitsOf(MADE_UP_PEOPLE).length;
  if (!process.argv.includes("--yes")) {
    console.log(`${MADE_UP_PEOPLE.length} made-up people, ${runs} Claude runs on your plan. Nothing started.\nTo start: npm run resume:check -- --yes`);
    return;
  }
  const heard = await hearAll(MADE_UP_PEOPLE, askBigBro);
  // Kept so a mistake in the scoring can be fixed without spending the runs again.
  const dataFolder = fileURLToPath(new URL("../../data", import.meta.url));
  mkdirSync(dataFolder, { recursive: true });
  writeFileSync(join(dataFolder, "resume-check.json"), JSON.stringify({ at: new Date().toISOString(), heard: heard.map(({ person, part, words }) => ({ person: person.id, part, words })) }, null, 2));
  console.log(reportOf(heard, runs));
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
