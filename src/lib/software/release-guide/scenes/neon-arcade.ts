import type { Scene } from "../types";

const website = "04-nextjs-website";
const renderer = "03-browser-model-viewer";
const integratedWebsite = "apps/neon-arcade/04-nextjs-website";

export default {
  id: "neon-arcade",
  name: "Neon Arcade",
  folder: "scene-neon-arcade",
  repository: "3d-scene-neon-arcade",
  branch: "main",
  website,
  renderer,
  customerRepo: "viewer",
  customer: integratedWebsite,
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  orion: "test-neon-arcade.joemore.com",
  runbook: "docs/releases/NEON-ARCADE-RELEASE-RUNBOOK.md",
  sources: [
    "Start with 04-nextjs-website/src/components/ArcadeExperience.tsx and src/app/globals.css. The shared loading bar lives in 03-browser-model-viewer/src/Viewer.tsx and src/style.css (.loading-track). Scope website styling to .arcade-experience.",
    "The website uses npm and webpack. Its prebuild verifies and copies 03-browser-model-viewer/public/assets/ into public/neon-assets/. The standalone renderer has a separate pnpm lockfile.",
    "For original art, check 02-blender-files/assets/screens/, the packed screens in neon-arcade.blend and PERSONALISATION.md. Verify both GLBs against 03-browser-model-viewer/public/assets/personalisation-surfaces.json.",
  ],
  checks: [
    "Test six cabinet images from left to right using Screen.portfolios, Screen.brands, Screen.creators, Screen.websites, Screen.images and Screen.blender. Check cover and contain against measured UV corners.",
    "Check 14 independent text fields across six titles, six lower panels and two upper signs. Allow 12 characters per line and 1, 3 and 4 lines respectively. Omission inherits text and an empty string hides only that field.",
    "Check text-only edits, explicit image clears and Reset. A legacy null image keeps the artwork. Test loading, retry, FlowZones scrolling, reduced motion and High/Standard switching in XR.",
  ],
  viewer: [
    "Compare the native diff since upstreamRevision in apps/neon-arcade/SOURCE.json with both integrated folders. Port only the reviewed changes and refresh the file hashes. Preserve SOURCE.json. Never rerun the one-time scripts/sync-neon.mjs importer on this integration.",
    "Retain the /neon-arcade/ mount, font and asset routing, image CORS rules, preview expiry, personalisation and guarded WebXR repair. Test the mounted build with the receiver.",
    "For Studio originals, verify the pinned Viewer and Neon revisions in scripts/generate-studio-original-thumbnails.mjs. Match the six embedded screens to their packed PNG hashes.",
    "On 7 November 2026 the landing page and camera changed while the permanent inventory stayed identical. See docs/releases/NEON-GALLERY-WEBSITE-REFRESH.md. Keep the pin for a styling-only change.",
  ],
  packaging: [
    "The task-09 private product paired the Viewer’s 03 and 04 sources with a root-mounted LOCAL website, inventory and notices. Compare artifacts/task-09/neon/ and the extracted README. A repeatable source ZIP builder remains unverified.",
    "Rebuild from source/04-nextjs-website with an empty base path. Check artwork rights and font notices. The separate CDN ZIP needs an approved origin. Test independent hosting with LOCAL.",
  ],
  exceptions: [
    "On 16 December 2026 the local Blender master differed from 03-browser-model-viewer/config/source-lock.json. Keep the accepted assets for UI work. The standalone build blocks on this mismatch. Resolve it with the owner before any new export.",
  ],
  commands: [
    { repo: "native", dir: website, purpose: "native", command: "npm ci && npm run build && npm run typecheck" },
    { repo: "native", dir: website, purpose: "native", command: "npm start", note: "Serve the export on port 4180. Run the next checks in another terminal." },
    { repo: "native", dir: website, purpose: "native", command: "npm run check:browser && npm run check:flowzones && node tools/check-camera-spring.mjs" },
    { repo: "native", dir: website, purpose: "native", command: "npm run check:xr -- production && npm run check:xr:loading", note: "Targets the local production build." },
    { repo: "native", dir: renderer, purpose: "media", command: "node tools/derive-personalisation.mjs --check", note: "Use the renderer’s frozen pnpm install." },
    { repo: "viewer", dir: integratedWebsite, purpose: "viewer", command: "npm ci && npm run typecheck && npm test && npm run build" },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio:neon", note: "Use isolated loopback STUDIO_URL and VIEWER_URL with a disposable receiver." },
    { repo: "viewer", purpose: "assets", command: 'npm run release:neon -- --destination "${FRESH_OUTPUT:?}"', note: "Set FRESH_OUTPUT to a new directory for both local and CDN builds." },
  ],
} satisfies Scene;
