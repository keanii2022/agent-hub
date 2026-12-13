// Step 77b: the community hall's pure pieces, kept apart from the page so
// they can be tested alone: who looks like what, what a turn says, and the
// @names in a message.

/** A crew member's palette colour: their cottage's if they have one, else one picked from the name, the same every time. */
export function colourNameFor(agent, cottages) {
  const own = cottages.find((cottage) => cottage.name === agent)?.colour;
  if (own !== undefined) return own;
  const choices = [...new Set(cottages.map((cottage) => cottage.colour))];
  if (choices.length === 0) return "cloud";
  let hash = 0;
  for (const letter of String(agent)) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return choices[hash % choices.length];
}

/** True when an answer has the hall's shape; an older hub answers something else for /api/hall. */
export function isHallRead(read) {
  return read !== null && typeof read === "object" && Array.isArray(read.turns) && Array.isArray(read.roster) && typeof read.topic?.title === "string";
}

/** What one turn shows: whose it is, the name and role to print, and its words. */
export function turnLookOf(turn, roster) {
  if (turn.who === "landed") return { kind: "landed", name: null, role: null, text: `Landed on: ${turn.text}` };
  if (turn.who === "you") return { kind: "you", name: null, role: null, text: turn.text };
  const member = roster.find((each) => each.agent === turn.agent);
  return { kind: "agent", name: turn.name ?? member?.name ?? turn.agent, role: member?.role ?? null, text: turn.text };
}

/** The words "That's a project" starts from: the last thing the crew landed on, else the last thing said. */
export function ideaStartOf(turns) {
  const landed = turns.findLast((turn) => turn.who === "landed");
  return (landed ?? turns.at(-1))?.text ?? "";
}

/** The composer's words with "@name " added: in place of a lone "@" just typed, else after a space. */
export function withMention(text, name) {
  const tag = `@${name} `;
  if (text.endsWith("@")) return text.slice(0, -1) + tag;
  if (text === "" || /\s$/.test(text)) return text + tag;
  return `${text} ${tag}`;
}

/**
 * A message cut into plain words and @mentions of roster members, longest
 * name first so "@Big Bro" is one mention. Case doesn't matter; an @ that
 * names nobody, or sits inside a word (an email), stays plain.
 */
export function mentionPartsOf(text, roster) {
  const names = roster.map((member) => member.name).sort((one, other) => other.length - one.length);
  const parts = [];
  let plain = "";
  let at = 0;
  while (at < text.length) {
    const startsWord = at === 0 || /\s|[(\[{"']/.test(text[at - 1]);
    const named = text[at] === "@" && startsWord ? names.find((name) => text.slice(at + 1, at + 1 + name.length).toLowerCase() === name.toLowerCase() && !/[\p{L}\p{N}_-]/u.test(text[at + 1 + name.length] ?? "")) : undefined;
    if (named === undefined) {
      plain += text[at];
      at += 1;
      continue;
    }
    if (plain !== "") parts.push({ text: plain });
    plain = "";
    const member = roster.find((each) => each.name === named);
    parts.push({ text: text.slice(at, at + 1 + named.length), agent: member.agent });
    at += 1 + named.length;
  }
  if (plain !== "") parts.push({ text: plain });
  return parts;
}
