import { describe, expect, it } from "vitest";
import { dayOf, isMissed, namesOf, scheduledWords, splitPages, standingOf, whenInside, whenOf } from "../../phone/versions/stage/posts-words.js";

const NOW = new Date(2026, 11, 27, 13, 0);
const at = (month: number, day: number, hour: number, minutes = 0) => new Date(2026, month, day, hour, minutes).toISOString();

describe("a post's words (step 186)", () => {
  it("says the day the way Keani would", () => {
    expect(whenOf(at(11, 27, 16), NOW)).toBe("Today, 4pm");
    expect(whenOf(at(11, 28, 9), NOW)).toBe("Tomorrow, 9am");
    expect(whenOf(at(11, 31, 16, 30), NOW)).toBe("Thursday, 4:30pm");
    expect(whenOf(at(11, 26, 0), NOW)).toBe("Yesterday, 12am");
    expect(dayOf(new Date(2027, 0, 8, 12).toISOString(), NOW)).toBe("Jan 8");
    expect(whenInside(at(11, 28, 9), NOW)).toBe("tomorrow, 9am");
  });

  it("splits the pages that took it from the ones that didn't", () => {
    const pages = [{ page: "linkedin", problem: null }, { page: "facebook", problem: "Too long." }, { page: "instagram", problem: "Too big." }];
    const { took, refused } = splitPages({ pages });
    expect([namesOf(took), namesOf(refused), namesOf(refused, "or")]).toEqual(["LinkedIn", "Facebook and Instagram", "Facebook or Instagram"]);
  });

  it("says which pages a scheduled post isn't going to, and why", () => {
    const linkedin = { page: "linkedin", problem: null };
    const facebook = { page: "facebook", problem: "Taken out." };
    const instagram = { page: "instagram", problem: "Never scheduled." };
    const post = { state: "scheduled", goesOut: at(11, 31, 16), note: null, pages: [linkedin] };
    expect(scheduledWords(post, NOW)).toEqual({ title: "You OK'd it", words: "Goes out Thursday, 4pm.", isBad: false });
    expect(standingOf(post, NOW)).toBe("Thursday, 4pm");
    const partly = { ...post, note: "Not every page.", pages: [linkedin, facebook, instagram] };
    expect(scheduledWords(partly, NOW)).toEqual({ title: "Not going out on Facebook or Instagram", words: "Goes out Thursday, 4pm on LinkedIn. Facebook: Taken out. Instagram: Never scheduled.", isBad: true });
    expect(standingOf(partly, NOW)).toBe("Thursday, 4pm, not on Facebook or Instagram");
  });

  it("knows a post whose day passed with no answer", () => {
    expect(isMissed({ state: "waiting", goesOut: at(11, 27, 12) }, NOW)).toBe(true);
    expect(isMissed({ state: "scheduled", goesOut: at(11, 27, 12) }, NOW)).toBe(false);
  });
});
