/**
 * Two checks every resume line has to pass before Keani sees it (step 182). Plain code, so a run can't talk its way past them:
 * nothing made up (each line against the person's own words it names) and nothing that sounds like an AI resume.
 */
export type Fact = { id: string; text: string; asked?: string };
export type Wording = "plain" | "polished";
export type Problem = { kind: "made-up" | "wording"; words: string };
export type Fit = "good" | "stretch" | "reach";

export const LINE_LETTERS_AT_MOST = 110;

const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

type Amount = { value: number; percent: boolean; money: boolean; rounded: boolean; shown: string };

/** Spelled-out numbers become digits, so "forty" in an answer proves "40" on the resume. */
function withDigits(text: string): string {
  return text
    .replace(new RegExp(`\\b(${TENS.join("|")})(?:[- ](${UNITS.slice(1, 10).join("|")}))?\\b`, "gi"), (_, ten: string, unit?: string) =>
      String((TENS.indexOf(ten.toLowerCase()) + 2) * 10 + (unit ? UNITS.indexOf(unit.toLowerCase()) : 0)))
    .replace(new RegExp(`\\b(${UNITS.slice(2).join("|")})\\b`, "gi"), (word) => String(UNITS.indexOf(word.toLowerCase())))
    .replace(/\b(\d+) hundred\b/gi, (_, many: string) => String(Number(many) * 100))
    .replace(/\ba hundred\b/gi, "100")
    .replace(/\b(\d+) thousand\b/gi, (_, many: string) => String(Number(many) * 1000))
    .replace(/\ba thousand\b/gi, "1000");
}

const ROUNDED_BEFORE = /(?:over|more than|at least|nearly|almost|up to|about|around|roughly|like|maybe)\s+\$?$/i;

function amountsOf(text: string): Amount[] {
  const words = withDigits(text);
  return [...words.matchAll(/(\$\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k\b|m\b|million\b)?(\+)?(\s?%|\s?percent\b|\s?(?:dollars|bucks)\b)?(\+)?/gi)].map((found) => {
    const [whole, dollar, digits, size, plusBefore, after = "", plusAfter] = found;
    const times = !size ? 1 : size.toLowerCase() === "k" ? 1000 : 1_000_000;
    return {
      value: Number(digits!.replaceAll(",", "")) * times,
      percent: /%|percent/i.test(after),
      money: Boolean(dollar) || /dollars|bucks/i.test(after),
      rounded: Boolean(plusBefore ?? plusAfter) || ROUNDED_BEFORE.test(words.slice(0, found.index)),
      shown: whole.trim(),
    };
  });
}

const VAGUE_AMOUNTS = ["dozens", "hundreds", "thousands", "millions", "doubled", "tripled", "halved", "countless", "numerous"];
const RATES: readonly (readonly [string, RegExp])[] = [
  ["an hour", /\bhourly\b|\b(?:an|per|each|every) hour\b|\/ ?h(?:ou)?r\b/i],
  ["a day", /\bdaily\b|\b(?:a|per|each|every) (?:day|shift|night)\b|\/ ?day\b/i],
  ["a week", /\bweekly\b|\b(?:a|per|each|every) (?:week|weekend)\b|\/ ?w(?:ee)?k\b|\bweekends\b/i],
  ["a month", /\bmonthly\b|\b(?:a|per|each|every) month\b|\/ ?mo(?:nth)?\b/i],
  ["a year", /\b(?:yearly|annually|annual)\b|\b(?:a|per|each|every) (?:year|summer)\b|\/ ?y(?:ea)?r\b/i],
];

/** A word that claims a rank, a paper or a result needs one of its own kind in the person's words. */
const CLAIMS: readonly (readonly [RegExp, RegExp])[] = [
  [/\b(?:manag\w+|led|lead|leads|leading|leader\w*|supervis\w+|oversaw|oversee\w*|directed|headed|head of|in charge|director|chief|boss)\b/i, /\b(?:manag\w+|led|lead\w*|supervis\w+|oversaw|oversee\w*|direct\w+|head\w*|in charge|chief|boss|ran|run|running|captain)\b/i],
  [/\b(?:train(?:ed|er|ing)|mentor\w*|coach\w*|taught|onboard\w*)\b/i, /\b(?:train\w*|mentor\w*|coach\w*|taught|teach\w*|show(?:ed|ing)?|onboard\w*|tutor\w*)\b/i],
  [/\b(?:certifi\w+|licen[cs]e\w*|accredited|qualified)\b/i, /\b(?:certif\w+|licen[cs]e\w*|accredited|qualif\w+|permit|card)\b/i],
  [/\b(?:degree|bachelor\w*|master'?s|ph\.?d|diploma|graduat\w+|ged)\b/i, /\b(?:degree|bachelor\w*|ba|bs|master\w*|ma|mba|ph\.?d|diploma|graduat\w+|finished|ged)\b/i],
  [/\b(?:fluent|bilingual|native speaker)\b/i, /\b(?:fluent\w*|bilingual|native|speak\w*|grew up speaking)\b/i],
  [/\b(?:award\w*|honou?rs?|prize|won|scholarship|employee of the month)\b/i, /\b(?:award\w*|honou?rs?|prize|won|scholarship|of the month|picked|chosen)\b/i],
  [/\b(?:senior|expert\w*|specialist|principal|professional|advanced|experienced|skilled)\b/i, /\b(?:senior|expert\w*|specialist|principal|professional\w*|advanced|experienced|skilled)\b/i],
  [/\b(?:found(?:ed|er)|co-?found\w*|launched|started|owner|owned)\b/i, /\b(?:found\w*|launch\w*|start\w*|own\w*|began|opened|my business)\b/i],
  [/\b(?:increas\w+|grew|boost\w*|improv\w+|reduc\w+|saved|cut|lowered|raised|faster|exceeded|surpassed)\b/i, /\b(?:increas\w+|gr[eo]w\w*|boost\w*|improv\w+|reduc\w+|sav(?:e|ed|ing)\w*|cut|lower\w*|rais\w+|faster|quicker|more|less|fewer|better|beat|up|down|went from)\b/i],
  [/\b(?:hired|recruited|promoted|fired)\b/i, /\b(?:hir\w+|recruit\w*|promot\w+|fired)\b/i],
];

const TOOLS = ["excel", "powerpoint", "outlook", "quickbooks", "photoshop", "illustrator", "figma", "canva", "salesforce", "hubspot", "shopify", "square", "toast", "wordpress", "python", "javascript", "typescript", "java", "sql", "react", "html", "css", "aws", "azure", "docker", "tableau", "jira", "slack", "zoom", "notion", "capcut", "premiere", "blender", "autocad", "forklift", "cpr", "spanish", "french", "mandarin", "cantonese", "tagalog", "japanese", "korean", "arabic", "german", "portuguese", "vietnamese"];

const SMALL_WORDS = new Set("a an the and or of to in on at for with by from as is was were be been it its this that these those their his her our my your i we they them he she you me us who which when while after before than then so but not no up out off over into about around each every per all any some more most other also both between during plus own".split(" "));
const SAME_WORD: Record<string, string> = { ran: "run", taught: "teach", sold: "sell", made: "make", drove: "drive", built: "build", fed: "feed", took: "take", kept: "keep", led: "lead", wrote: "write", bought: "buy", swept: "sweep", did: "do", gave: "give", got: "get", kids: "child", kid: "child", children: "child", cared: "care", shop: "store" };

const plainOf = (word: string): string => {
  const low = word.toLowerCase().replace(/['’]s$/, "").replaceAll(/[^a-z0-9]/g, "");
  return SAME_WORD[low] ?? low;
};

function wordsOf(text: string): string[] {
  return withDigits(text).split(/[^\p{L}\p{N}'’]+/u).map(plainOf).filter((word) => word.length > 0);
}

/** The same word in another form: "served" and "service", "cook" and "cooking". */
function isSameWord(one: string, other: string): boolean {
  if (one === other || one.replace(/ing$/, "e") === other || other.replace(/ing$/, "e") === one) return true;
  const shorter = Math.min(one.length, other.length);
  let same = 0;
  while (same < shorter && one[same] === other[same]) same += 1;
  if (shorter < 4) return shorter === 3 && same === 3 && Math.max(one.length, other.length) <= 7;
  return same >= 4 && same / shorter >= 0.6;
}

const isIn = (word: string, facts: readonly string[]): boolean => facts.some((fact) => isSameWord(word, fact));
const contentOf = (text: string): string[] => wordsOf(text).filter((word) => !SMALL_WORDS.has(word) && !/^\d+$/.test(word));
const flat = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();

function amountProblems(text: string, facts: string): string[] {
  const known = amountsOf(facts);
  const problems: string[] = [];
  for (const amount of amountsOf(text)) {
    const same = known.filter((one) => one.value === amount.value);
    if (same.length === 0) problems.push(`"${amount.shown}" isn't in their words.`);
    else if (amount.percent && !same.some((one) => one.percent)) problems.push(`"${amount.shown}" is a percent they never gave.`);
    else if (amount.money && !same.some((one) => one.money)) problems.push(`"${amount.shown}" is money they never gave.`);
    else if (amount.rounded && !same.some((one) => one.rounded)) problems.push(`They said ${same[0]!.shown}, not more or less than it.`);
  }
  for (const word of VAGUE_AMOUNTS) if (new RegExp(`\\b${word}\\b`, "i").test(text) && !new RegExp(`\\b${word}\\b`, "i").test(facts)) problems.push(`"${word}" isn't in their words.`);
  for (const [words, rate] of RATES) if (rate.test(text) && !rate.test(facts)) problems.push(`They never said it was "${words}".`);
  return problems;
}

const monthsOf = (text: string): string[] =>
  [...text.matchAll(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/g)].map((found) => found[1]!.slice(0, 3).toLowerCase());

function monthProblems(text: string, facts: string): string[] {
  const known = new Set(facts.toLowerCase().split(/[^a-z]+/).map((word) => word.slice(0, 3)));
  // A resume often writes "2023-06" or "06/2023" for a month.
  for (const found of facts.matchAll(/\b(?:(\d{1,2})\/\d{4}|\d{4}-(\d{2}))\b/g)) known.add(MONTHS[Number(found[1] ?? found[2]) - 1] ?? "");
  return monthsOf(text).filter((month) => !known.has(month)).map((month) => `The month "${month}" isn't in their words.`);
}

function nameProblems(text: string, factWords: readonly string[]): string[] {
  const problems: string[] = [];
  const known = (name: string): boolean => name.split(/[^\p{L}\p{N}'’]+/u).map(plainOf).every((word) => word === "" || SMALL_WORDS.has(word) || factWords.includes(word) || isIn(word, factWords));
  for (const found of text.matchAll(/\p{Lu}[\p{L}\p{N}'’&.-]*/gu)) {
    const name = found[0].replace(/[.'’-]+$/, "");
    const isFirst = found.index === 0;
    const isShouted = /^\p{Lu}{2,}/u.test(name);
    if (isFirst && !isShouted) continue;
    if (monthsOf(name).length > 0) continue;
    if (!known(name)) problems.push(`"${name}" isn't in their words.`);
  }
  for (const tool of TOOLS) if (new RegExp(`\\b${tool}\\b`, "i").test(text) && !factWords.includes(tool)) problems.push(`"${tool}" isn't in their words.`);
  return [...new Set(problems)];
}

const claimProblems = (text: string, facts: string): string[] =>
  CLAIMS.flatMap(([claim, proof]) => {
    const found = claim.exec(text);
    return found && !proof.test(facts) ? [`"${found[0]}" claims more than they said.`] : [];
  });

const BUZZWORDS = /\b(?:spearhead\w*|leverag\w+|utili[sz]\w+|optimi[sz]\w+|streamlin\w+|synerg\w+|results?[- ](?:driven|oriented)|detail[- ]oriented|self[- ](?:starter|motivated)|team player|go[- ]getter|passionate|dynamic|proactive\w*|innovative|cutting[- ]edge|best[- ]in[- ]class|world[- ]class|seamless\w*|robust|holistic\w*|strategic\w*|impactful|proven track record|track record|hard[- ]?working|highly motivated|motivated individual|fast[- ]paced|cross[- ]functional\w*|stakeholders?|deliverables|value[- ]add\w*|orchestrat\w+|championed|pioneered|fostered|cultivated|facilitat\w+|harness\w*|empower\w*|elevat\w+|transformative|comprehensive|exceptional|outstanding|excellent|strong (?:communication|work ethic|interpersonal)|excellent communication|interpersonal|dedicated|dependable professional|drive results|driving results|showcas\w+|demonstrat\w+|adept|adeptly|meticulous\w*|diverse|vibrant|various)\b/i;

function pairProblems(text: string, facts: string, factWords: readonly string[]): string[] {
  const problems: string[] = [];
  if (/^\p{L}+(?:ed|ing|s)?(?:, \p{L}+)*,? (?:and|&) \p{L}+(?:ed|ing)\b/iu.test(text) && !flat(facts).includes(flat(/^\S+(?: \S+)*? (?:and|&) \S+/.exec(text)![0]))) problems.push("It opens with a pair of verbs. Say one thing.");
  for (const found of text.matchAll(/(\S+) (?:and|&) (?:the |a |an |their |my )?(\S+)/gi)) {
    const sides = [found[1]!, found[2]!].map(plainOf);
    if (sides.some((side) => side !== "" && !/^\d+$/.test(side) && !isIn(side, factWords))) problems.push(`"${found[0]}" pads one thing into two.`);
  }
  return problems.slice(0, 1);
}

function wordingProblems(text: string, facts: string, factWords: readonly string[]): string[] {
  const problems: string[] = [];
  const buzz = BUZZWORDS.exec(text);
  if (buzz) problems.push(`"${buzz[0]}" is resume filler.`);
  // Their own words stay as they are, apart from filler.
  if (flat(facts).includes(flat(text)) && text.length <= LINE_LETTERS_AT_MOST) return problems;
  if (/—|\s–\s|;/.test(text)) problems.push("No long dashes or semicolons.");
  if (/\bnot (?:just|only|merely|simply)\b|\bmore than just\b/i.test(text)) problems.push(`No "not just this but that".`);
  if (/,\s*(?:thereby |thus |while )?(?:ensuring|resulting|driving|leading to|enabling|allowing|improving|increasing|helping|contributing|creating|providing|maintaining|fostering|delivering|supporting|boosting|enhancing)\b/i.test(text)) problems.push("It has a tail that explains why it mattered. Stop at what was done.");
  if (/\bto (?:drive|deliver|maximi[sz]e|ensure|enhance|achieve|foster|support business|meet business)\b/i.test(text)) problems.push("It explains why it mattered. Stop at what was done.");
  if (/^(?:I|My|The|A|An|Was|Were|Responsible for|Tasked with|In charge of|Worked to|Successfully|Effectively|Efficiently)\b/.test(text)) problems.push("Start with what was done.");
  if (text.length > LINE_LETTERS_AT_MOST) problems.push("Too long. One short line.");
  return [...problems, ...pairProblems(text, facts, factWords)];
}

/** At least this share of a line's own words has to come from what the person said. */
const SHARE_FROM_THEM: Record<Wording, number> = { plain: 0.5, polished: 1 / 3 };

function driftProblems(text: string, factWords: readonly string[], wording: Wording): string[] {
  const content = contentOf(text).slice(1);
  if (content.length === 0) return [];
  return content.filter((word) => isIn(word, factWords)).length / content.length < SHARE_FROM_THEM[wording] ? ["Most of this isn't what they said."] : [];
}

const asked = (kind: Problem["kind"], words: readonly string[]): Problem[] => words.map((one) => ({ kind, words: one }));

function proofOf(from: readonly string[], facts: readonly Fact[]): string | null {
  const cited = facts.filter((fact) => from.includes(fact.id));
  return cited.length === 0 || cited.length !== new Set(from).size ? null : cited.map((fact) => fact.text).join("\n");
}

const NO_PROOF: Problem = { kind: "made-up", words: "It names no real line it came from." };

const madeUpIn = (text: string, proof: string, factWords: readonly string[]): string[] => [
  ...amountProblems(text, proof), ...monthProblems(text, proof), ...nameProblems(text, factWords), ...claimProblems(text, proof),
];

export function lineProblemsOf(text: string, from: readonly string[], facts: readonly Fact[], wording: Wording): Problem[] {
  const proof = proofOf(from, facts);
  if (proof === null) return [NO_PROOF];
  const factWords = wordsOf(proof);
  return [...asked("made-up", [...madeUpIn(text, proof, factWords), ...driftProblems(text, factWords, wording)]), ...asked("wording", wordingProblems(text, proof, factWords))];
}

/** A job title, a place, a school or a skill: every word of it has to be theirs. */
export function nameOfThingProblemsOf(text: string, from: readonly string[], facts: readonly Fact[]): Problem[] {
  const proof = proofOf(from, facts);
  if (proof === null) return [NO_PROOF];
  const factWords = wordsOf(proof);
  const isUnpaid = /\b(?:unpaid|not paid|for free|volunteer\w*|didn'?t get paid)\b/i.test(proof);
  const strange = contentOf(text).filter((word) => !monthsOf(word).length && !isIn(word, factWords) && !(isUnpaid && word.startsWith("volunteer")));
  const buzz = BUZZWORDS.exec(text);
  return [
    ...asked("made-up", [...new Set([...strange.map((word) => `"${word}" isn't in their words.`), ...madeUpIn(text, proof, factWords)])]),
    ...(buzz ? asked("wording", [`"${buzz[0]}" is resume filler.`]) : []),
  ];
}

/** When something happened: only the numbers, months and seasons they gave. */
export function whenProblemsOf(text: string, from: readonly string[], facts: readonly Fact[]): Problem[] {
  const proof = proofOf(from, facts);
  if (proof === null) return [NO_PROOF];
  const isNow = /\b(?:now|present|today|current(?:ly)?)\b/i;
  const seasons = ["summer", "winter", "spring", "fall", "autumn", "weekend"].filter((season) => new RegExp(season, "i").test(text) && !new RegExp(season, "i").test(proof));
  return asked("made-up", [
    ...amountProblems(text, proof), ...monthProblems(text, proof), ...seasons.map((season) => `"${season}" isn't in their words.`),
    ...(isNow.test(text) && !/\b(?:now|present|today|current(?:ly)?|still)\b/i.test(proof) ? ["They never said it's still going."] : []),
  ]);
}

export type JobAsk = { ask: string; must: boolean; from: string[]; onlyYouKnow?: true };

const RANK: Record<Fit, number> = { good: 0, stretch: 1, reach: 2 };

const yearsAskedOf = (ask: string): number | null => Number(/\b(\d+)(?:\s*(?:-|to)\s*\d+)?\+?\s*(?:or more\s*)?(?:years?|yrs?)\b/i.exec(withDigits(ask))?.[1] ?? 0) || null;
const ageAskedOf = (ask: string): number | null => {
  const found = /\b(\d{2})\+?\s*(?:years?|yrs?)(?: old| of age)|\b(?:at least|be|over|age[d]?)\s*(\d{2})\b(?!\+?\s*(?:years?|yrs?) (?:of )?exp)(?:\s*(?:or older|or over|and over|\+|years? old|$))/i.exec(withDigits(ask)) ?? /\b(\d{2})\s*(?:\+$|or older|or over|and older|and over)/i.exec(withDigits(ask));
  return found ? Number(found[1] ?? found[2]) : null;
};
const ageToldIn = (facts: readonly Fact[]): number | null => {
  const found = /\b(?:i'?m|i am|age:?|aged)\s*(\d{1,2})\b(?!\s*(?:years? (?:of|in)|%|\+))|\b(\d{1,2})\s*(?:years?|yrs?)[ -]old\b|\b(\d{1,2})\s*yo\b/i.exec(withDigits(facts.map((fact) => fact.text).join("\n")));
  return found ? Number(found[1] ?? found[2] ?? found[3]) : null;
};

/**
 * What the run said each ask is proven by, minus proof that doesn't hold: a line that isn't theirs, years with no number or date behind
 * them, a licence or degree nobody mentioned. An age is never guessed: it counts only when they said how old they are.
 */
export function provenAsksOf(asks: readonly JobAsk[], facts: readonly Fact[]): JobAsk[] {
  const age = ageToldIn(facts);
  return asks.map(({ ask, must, from }) => {
    const cited = facts.filter((fact) => from.includes(fact.id));
    const proof = cited.map((fact) => fact.text).join("\n");
    const oldEnough = ageAskedOf(ask);
    if (oldEnough !== null) return age === null ? { ask, must, from: [], onlyYouKnow: true } : { ask, must, from: age >= oldEnough ? cited.map((fact) => fact.id) : [] };
    const needsYears = yearsAskedOf(ask) !== null && !/\d/.test(withDigits(proof));
    const needsPaper = [2, 3].some((at) => CLAIMS[at]![0].test(ask) && !CLAIMS[at]![1].test(proof));
    return { ask, must, from: needsYears || needsPaper ? [] : cited.map((fact) => fact.id) };
  });
}

/** The straighter of the two answers: the run's own, or what the proven asks add up to. Code can only make it less rosy. */
export function fitOf(asks: readonly JobAsk[], said: Fit, facts: readonly Fact[]): Fit {
  const counted = asks.filter((one) => !one.onlyYouKnow);
  const musts = counted.filter((one) => one.must);
  const missing = musts.filter((one) => one.from.length === 0);
  const age = ageToldIn(facts);
  const isTooYoung = age !== null && asks.some((one) => (ageAskedOf(one.ask) ?? 0) > age);
  const added: Fit = isTooYoung || (missing.length > 0 && missing.length * 2 >= musts.length) ? "reach"
    : missing.length > 0 || (counted.length > 0 && counted.every((one) => one.from.length === 0)) ? "stretch" : "good";
  return RANK[added] > RANK[said] ? added : said;
}
