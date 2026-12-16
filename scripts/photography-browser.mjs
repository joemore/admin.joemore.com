// Optional offline integration suite. See docs/photography-setup.md for prerequisites.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";

const suites = [];
const mode = process.argv[2];
if (!mode || mode === "--trash") suites.push((await import("../tests/browser/photography-trash.mjs")).trashTests);
if (!mode || mode === "--review") suites.push((await import("../tests/browser/photography-review.mjs")).reviewTests);
if (!suites.length) throw new Error("Choose --trash, --review or omit the option to run both.");

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PHOTOGRAPHY_PLAYWRIGHT || "playwright");
const origin = "http://localhost:13011";
const read = (path) => readFileSync(path, "utf8");
const css = [
  read("src/app/globals.css")
    .replace('@import "tailwindcss";', read(require.resolve("tailwindcss/preflight.css")))
    .replace("@theme inline", ":root"),
  read("src/components/media/media.css"),
  read("src/components/photography/photography.css"),
  read("src/components/photography/trash.css"),
].join("\n");

// Render the real client components without a Next server or any site credentials.
// Use ordinary links in the fixture so Next never prefetches a route.
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(), loader: "tsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { PhotographyLibrary } from "./src/components/photography/library";
      import { PhotographyImporter } from "./src/components/photography/importer";
      import { PhotographyTrashProvider } from "./src/components/photography/trash";
      const role = new URLSearchParams(location.search).get("as") || "alice";
      const adminId = role === "editor" ? null : role;
      const Page = location.pathname.endsWith("/upload") ? PhotographyImporter : PhotographyLibrary;
      createRoot(document.getElementById("root")).render(
        <PhotographyTrashProvider adminId={adminId}><Page /></PhotographyTrashProvider>
      );
    `,
  },
  bundle: true, minify: true, write: false, platform: "browser", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "link",
    setup(build) {
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export default 'a'" }));
    },
  }],
});

const browser = await chromium.launch({ channel: process.env.PHOTOGRAPHY_BROWSER_CHANNEL, headless: true });
try {
  for (const suite of suites) {
    const context = await browser.newContext({
      offline: true, serviceWorkers: "block", viewport: { width: 1160, height: 900 },
    });
    context.setDefaultTimeout(6000);
    const errors = [];
    context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
    context.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin !== origin || url.pathname.includes("/originals/") || url.pathname.endsWith("/download")) {
        errors.push(`Unexpected request to ${url.pathname}`);
      }
    });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === "/photography" || url.pathname === "/photography/upload") return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html lang="en"><meta charset="utf-8"><style>${css}</style><body><div id="root"></div><script src="/test.js"></script></body></html>`,
        });
        if (url.pathname === "/test.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        if (url.pathname.startsWith("/test/")) return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect fill="#558877" width="16" height="20"/></svg>',
        });
      }
      errors.push(`Unhandled request to ${url.pathname}`);
      return route.abort();
    });
    const page = await context.newPage();
    const button = (name, container = page) => container.getByRole("button", { name, exact: true });
    const go = (name, container) => button(name, container).click();
    const wait = (name, container) => button(name, container).waitFor();
    try {
      await suite({ context, page, button, go, wait, origin, assert });
    } catch (error) {
      console.error(errors, await page.locator("body").innerText());
      throw error;
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Passed ${suite.name} in offline Chromium.`);
  }
} finally {
  await browser.close();
}
