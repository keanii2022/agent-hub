import { spriteFromRows, type ColourKey, type Sprite } from "../engine";
import type { AskType } from "./asks";

const colours: ColourKey = {
  k: "ink",
  c: "cream",
  m: "mist",
  u: "cloud",
  w: "wood",
  b: "bark",
  s: "sand",
  y: "lamp",
  e: "ember",
};

const envelope = spriteFromRows(
  [
    "kkkkkkkkkkkk",
    "kmccccccccmk",
    "kcmccccccmck",
    "kccmccccmcck",
    "kcccmccmccck",
    "kccccmmcccck",
    "kcccccccccck",
    "kcccccccccck",
    "kkkkkkkkkkkk",
  ],
  colours,
);

const briefcase = spriteFromRows(
  [
    "...kkkkkk...",
    "...k....k...",
    "kkkkkkkkkkkk",
    "kwwwwwwwwwwk",
    "kwwwwwwwwwwk",
    "kbbbbssbbbbk",
    "kwwwwsswwwwk",
    "kwwwwwwwwwwk",
    "kwwwwwwwwwwk",
    "kkkkkkkkkkkk",
  ],
  colours,
);

const coin = spriteFromRows(
  [
    "...kkkkk...",
    ".kkyyyyykk.",
    ".kyyysyyyk.",
    "kyyssssyyyk",
    "kyysysyyyyk",
    "kyyysssyyyk",
    "kyyyysysyyk",
    "kyyssssyyyk",
    ".kyyysyyyk.",
    ".kkyyyyykk.",
    "...kkkkk...",
  ],
  colours,
);

const megaphone = spriteFromRows(
  [
    ".......kk...",
    ".....kkuk...",
    "kkkkkuuuk.k.",
    "keeeeuuuuk.k",
    "keeeeuuuuk.k",
    "kkkkkuuuk.k.",
    ".kk..kkuk...",
    ".kk....kk...",
  ],
  colours,
);

/** The small picture in the dialog's portrait corner: envelope, briefcase, coin or megaphone. */
export const askTypeIcons: Readonly<Record<AskType, Sprite>> = {
  email: envelope,
  outreach: briefcase,
  money: coin,
  post: megaphone,
};

/** The "!" over an agent whose ask is urgent: the desk's yellow mark, in red. */
export const urgentMark = spriteFromRows(
  [".kkkk.", "kceeek", "keeeek", "keeeek", "keeeek", ".keek.", ".keek.", "..kk..", ".kkkk.", ".keek.", ".keek.", ".kkkk."],
  colours,
);
