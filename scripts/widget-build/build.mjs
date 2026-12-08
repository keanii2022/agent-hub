// Builds the widget package. Run it with `npm run build:widget` from the repo's top folder.
// Plain JavaScript, so it can name package.ts with the ending Node needs, which
// the hub's type check would refuse in a .ts file.

import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "./package.ts";

await buildWidgetPackage();
console.log(`Widget package built in ${WIDGET_PACKAGE_FOLDER}`);
