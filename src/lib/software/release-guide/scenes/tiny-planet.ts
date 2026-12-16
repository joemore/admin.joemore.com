import type { Scene } from "../types";

const website = "04-nextjs-website";
const customer = "apps/tiny-planet/04-nextjs-website";

export default {
  id: "tiny-planet",
  name: "Tiny Planet",
  folder: "scene-tiny-planet",
  repository: "3d-scene-tiny-planet",
  branch: "main",
  website,
  renderer: "03-browser-model-viewer/src/scene",
  customerRepo: "viewer",
  customer,
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  orion: "test-tiny-planet.joemore.com",
  runbook: "docs/releases/TINY-PLANET-RELEASE-RUNBOOK.md",
  sources: [
    "Read docs/PIPELINE.md and 04-nextjs-website/README.md. Next imports the sibling renderer directly. Keep websiteCamera.tsx and the loading UI in the website, and material ownership in the shared SignageCorrections.tsx.",
    "Trace 02-blender-files/textures/users-images/ through 03-browser-model-viewer/public/models/phase-4e2b-sign/manifest.json and phase-4e2ar artwork and bases. The native build prepares public/asset-manifest.json. Keep sign artwork independent of baked lighting.",
  ],
  checks: [
    "Fit only the hanging photograph to its 4:5 opening (1024 × 1280). Test cover, contain and restoring the original.",
    "Check left-top, left-middle and left-bottom with one line each, and make-it-yours with up to two. Allow 40 Unicode code points per line. Preserve the full sign textures without recropping. Test sign-only edits, blank text and a mixed photo edit.",
    "Compare the final Phase 4E.2B scene against the approved poster. Test water, vegetation, elastic zoom, touch scrolling, failed loads and texture disposal. This scene has no WebXR implementation.",
  ],
  viewer: [
    "Check the imported website’s config/source-pin.json. Viewer verifies the prepared manifest and poster fixture. Keep its shared renderer, LOCAL/CDN resolver and fallbacks. Test current textLines overrides and legacy ZIPs with generated sign images separately.",
    "Keep docs/release-v0.0.1.json and the scene content version distinct from the npm scaffold version. Review protected changes against the source contract before a new release.",
  ],
  packaging: [
    "scripts/releases/package-tiny-product.py requires the clean reviewed native revision, ignored tiny-planet.master.blend and exact dependencies in scripts/releases/tiny-authoring-inputs.json. Use docs/ARCHIVE.md for missing inputs.",
    "Test website/ at the domain root and rebuild source/website/04-nextjs-website alongside its shared renderer. Check the editable master, sign bases, generator and notices. Review scene, artwork, materials, Bradley Hand Bold, Bfont and dependency rights.",
  ],
  exceptions: [
    "16 December 2026 · Viewer tests/releases/tiny-assets.test.mjs expected 82 files and found 83. The Afterglow viewer/tiny-baseline.log records the failure. A source comparison still finds public/brand/joemore-logo-dark.svg outside the manifest. Recheck and resolve the discrepancy before release. Keep the validation gate intact.",
  ],
  commands: [
    { repo: "native", dir: "03-browser-model-viewer", purpose: "model", command: "npm ci && npm run build && npm run verify:assets && npm run verify:signage", note: "Technical viewer checks. Orion uses the Next export." },
    { repo: "native", dir: website, purpose: "native", command: "npm ci && npm run build && npm run typecheck && npm run verify:static && npm run check:elastic", note: "Node 22.12+ and Python 3. Keep the protected files and reviews/release-v001/raw/approved-poster-desktop.png available as real files." },
    { repo: "native", dir: website, purpose: "native", command: "npm start", note: "Serve the export at http://127.0.0.1:4300/ with the dev server stopped." },
    { repo: "native", dir: website, purpose: "native", command: "TINY_PLANET_URL=http://127.0.0.1:4300/ npm run check:browser", note: "Use a second terminal. With the same URL run check:interaction, check:touch, check:settings, check:loading and check:scene." },
    { repo: "viewer", dir: customer, purpose: "viewer", command: "npm ci && npm run typecheck && npm test && npm run check:elastic && npm run build && npm run verify:static" },
    { repo: "viewer", purpose: "viewer", command: "node --experimental-strip-types --test tests/releases/tiny-assets.test.mjs", note: "Recheck the dated inventory failure." },
    { repo: "viewer", purpose: "viewer", command: "BASE_URL=http://127.0.0.1:3035 npm run test:tiny-planet", note: "Confirm the mounted scene and disposable local receiver are on this port first." },
    { repo: "studio", purpose: "studio", command: "node scripts/generate-studio-original-thumbnails.mjs --check", note: "Review the pinned signage manifest before checking the five original previews. Preserve all other scene inputs." },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio:tiny-planet", note: "Set STUDIO_URL and VIEWER_URL to isolated loopback services with a disposable receiver." },
    { repo: "viewer", purpose: "assets", command: "node --experimental-strip-types scripts/releases/tiny-assets.mjs prepare --destination artifacts/tiny-assets-NEW", note: "Use a fresh directory. Compare the candidate with the active pin, including both base models and all sign bases." },
    { repo: "viewer", purpose: "package", command: "npm run release:scene -- tiny-planet --upstream /Users/joegilmore/Develop/3dnames/scene-tiny-planet --destination artifacts/tiny-release-NEW", note: "Requires passing release tests. Use a clean source and fresh directory for LOCAL and CDN builds, ZIP, extraction and browser reports." },
  ],
} satisfies Scene;
