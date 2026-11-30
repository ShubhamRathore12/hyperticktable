// Assemble the static demo site into _site/ (used by the GitHub Pages workflow).
// Run after `npm run build`. Layout keeps the demo's relative imports working:
//   _site/dist/*            library build
//   _site/examples/dom-grid demo page
//   _site/index.html        redirects to the demo
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";

if (!existsSync("dist/index.js")) throw new Error("dist/ missing: run `npm run build` first");
rmSync("_site", { recursive: true, force: true });
mkdirSync("_site/examples", { recursive: true });
cpSync("dist", "_site/dist", { recursive: true });
cpSync("examples/dom-grid", "_site/examples/dom-grid", { recursive: true });
writeFileSync("_site/.nojekyll", "");
writeFileSync(
  "_site/index.html",
  `<!doctype html><meta charset="utf-8"><title>hypertick</title>
<meta http-equiv="refresh" content="0; url=examples/dom-grid/">
<link rel="canonical" href="examples/dom-grid/">
<p>Redirecting to the <a href="examples/dom-grid/">hypertick markets terminal demo</a>…</p>`,
);
console.log("site assembled in _site/");
