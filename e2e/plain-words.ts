import type { Page } from "@playwright/test";

/** The hard rules' and open questions' labels: H1 to H13 and Q1 to Q8, and any like them. */
export const RULE_CODE = /\b[HQ]\d{1,2}\b/;

/**
 * Everything a person can read or hear on the page: its title, its visible
 * text, and every accessible name and description, each as its own piece.
 */
export async function wordsOnScreen(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const pieces = [document.title, document.body.innerText];
    const spoken = ["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "title", "alt", "placeholder"];
    for (const element of Array.from(document.querySelectorAll("*"))) {
      for (const attribute of spoken) {
        const value = element.getAttribute(attribute);
        if (value) pieces.push(value);
      }
      for (const attribute of ["aria-labelledby", "aria-describedby"]) {
        for (const id of (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) {
          const named = document.getElementById(id);
          if (named?.textContent) pieces.push(named.textContent);
        }
      }
    }
    return pieces;
  });
}
