// Installs the floating village. Run it with `npm run widget:install`, or
// `npm run widget:install -- <widgets folder>` for a folder other than
// Übersicht's own. Running it again updates the widget.
// Plain JavaScript, so it can name install.ts with the ending Node needs, which
// the hub's type check would refuse in a .ts file.

import { DEFAULT_WIDGETS_FOLDER, installWidget } from "./install.ts";

try {
  const widgetFolder = installWidget({ widgetsFolder: process.argv[2] ?? DEFAULT_WIDGETS_FOLDER });
  console.log(`The floating village is installed in ${widgetFolder}. Übersicht shows it within a few seconds.`);
} catch (problem) {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
}
