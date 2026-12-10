import { palette } from "../../lib/village/engine/palette";

// Plain CSS for the clipboard page, in the village's own dusk colours. Its
// class names date from the desk screen it shared them with (cut in step 51).
// It is kept as text and put on the page by the page itself, so it never
// restyles the plaza.
export const pageCss = `
html:has(.desk) { background: ${palette.ink}; }
html:has(.desk) body { margin: 0; background: ${palette.ink}; }

.desk {
  box-sizing: border-box;
  min-height: 100vh;
  max-width: 960px;
  margin: 0 auto;
  padding: 24px 20px 64px;
  color: ${palette.cream};
  font-family: system-ui, sans-serif;
  font-size: 16px;
  line-height: 1.5;
}
.desk *, .desk *::before, .desk *::after { box-sizing: border-box; }

.desk a { color: ${palette.lamp}; text-underline-offset: 3px; }
.desk a:hover { color: ${palette.peach}; }
.desk :focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 3px; border-radius: 2px; }
/* The heading takes focus on arrival so reading starts at the top; it is not a control, so it wears no ring. */
.desk h1:focus { outline: none; }

.desk-top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px 24px; }
.desk-top p { margin: 0; color: ${palette.mist}; font-size: 14px; }
.desk h1 { margin: 20px 0 4px; font-size: 32px; line-height: 1.2; }
.desk-lead { margin: 0; color: ${palette.cloud}; }
.desk kbd {
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  letter-spacing: 0.06em;
}
.desk kbd {
  padding: 1px 6px;
  border: 1px solid ${palette.stone};
  border-bottom-width: 2px;
  border-radius: 3px;
  color: ${palette.cream};
  background: ${palette.night};
}

.desk section { margin-top: 40px; }
.desk h2 {
  margin: 0 0 4px;
  padding-bottom: 8px;
  border-bottom: 2px solid ${palette.plum};
  font-size: 22px;
  color: ${palette.peach};
}
.desk-count { color: ${palette.mist}; font-weight: 400; }
.desk-hint { margin: 8px 0 16px; color: ${palette.mist}; font-size: 14px; }

.desk-note {
  margin: 12px 0;
  padding: 10px 14px;
  border-left: 4px solid ${palette.mauve};
  background: ${palette.night};
  color: ${palette.cloud};
}
.desk-note-trouble { border-left-color: ${palette.sunset}; }
.desk-empty {
  margin: 16px 0;
  padding: 24px 16px;
  border: 1px dashed ${palette.stone};
  border-radius: 6px;
  color: ${palette.cloud};
  text-align: center;
}
`;
