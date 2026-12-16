import type { Scene } from "../types";

const website = "04-nextjs-website";
const customer = "apps/rocket-launch/04-nextjs-website";

export default {
  id: "rocket-launch",
  name: "Rocket Launch",
  folder: "scene-rocket-launch",
  repository: "3d-scene-rocket-launch",
  branch: "main",
  website,
  renderer: "04-nextjs-website/src/runtime",
  customerRepo: "viewer",
  customer,
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  orion: "test-rocket-launch.joemore.com",
  runbook: "docs/releases/ROCKET-LAUNCH-RELEASE-RUNBOOK.md",
  sources: [
    "Read DEPLOYMENT.md and 04-nextjs-website/docs/LOCAL_UPGRADE.md. Edit the page in src/app and the reveal in src/components/RocketExperience.tsx. For camera controls, inspect src/runtime/CameraRig.tsx and src/runtime/camera-spring.ts.",
    "Trace 02-blender-files/assets/screens/ to public/images/ and the embedded originals in both quality GLBs. Check public/assets/manifest.json, the locks under config/ and docs/ASSET_WORKFLOW.md before changing assets. Protect rocket-launch.blend.",
  ],
  checks: [
    "Test the launchpad sequence from poster and progress to a drawable frame, one-time gesture cue and responsive controls. The rocket stays stationary. There is no countdown or lift-off animation.",
    "Compare mobile pan, orbit and pinch against desktop. Check spring return at 30, 60, 90 and 120 Hz, reduced motion, reset, scroll rails, fullscreen and WebXR exit. Measure idle and offscreen frames after settling.",
    "Verify six photo destinations top to bottom by rocketSourceObject. Left tower — Screen.astronaut, Screen.castle, Screen.names. Right — Screen.car, Screen.landscape, Screen.robot. Test cover and contain at 1024 × 699, both qualities and lights, with no captions or flickering at zoom limits.",
  ],
  viewer: [
    "Compare the native diff against apps/rocket-launch/SOURCE.json and docs/releases/ROCKET-LAUNCH-UPGRADE-2026-11-08.md. Preserve the camera edits, mount, asset resolver and preview adapter. Test 1, 3 and 6 replacements, expiry and restoration. Legacy null images inherit. Current explicit clears must stay blank.",
    "A camera-only change can keep the pin and template. Review screenshots if framing changed. For changed permanent bytes, include the locked badge and poster in the inventory and compare LOCAL and CDN pixels with scripts/releases/check-rocket-modes.mjs.",
  ],
  packaging: [
    "scripts/releases/package-rocket-product.py requires a clean native revision approved for the asset ID in SOURCE_REVISIONS. The asset version follows the integrated app version. Review those gates for a new edition before packaging.",
    "Check website/ at the domain root and rebuild source/website/04-nextjs-website with pnpm. Verify the editable master, lossless inputs and pipeline. Review artwork, packed fonts, AgX LUT and software notices for redistribution.",
  ],
  commands: [
    { repo: "native", dir: website, purpose: "native", command: "pnpm install --frozen-lockfile", note: "Node 22.13+ and pnpm 10.29.2." },
    { repo: "native", dir: website, purpose: "media", command: "pnpm prepare:images", note: "Regenerates all six 900 × 600 showcase WebPs. Review the GLB originals separately." },
    { repo: "native", dir: website, purpose: "native", command: "pnpm typecheck && pnpm verify:source && pnpm verify:assets && pnpm check:camera && pnpm build" },
    { repo: "native", dir: website, purpose: "model", command: "pnpm check:scene-updates", note: "Requires the retained work/bake/source-audit.json." },
    { repo: "native", dir: website, purpose: "native", command: "pnpm preview", note: "Serve the export at http://127.0.0.1:4178/ with the dev server stopped." },
    { repo: "native", dir: website, purpose: "native", command: "pnpm check:browser && pnpm check:visual && pnpm check:xr", note: "Use a second terminal with Chrome and Immersive Web Emulator. Record headset testing separately." },
    { repo: "viewer", dir: customer, purpose: "viewer", command: "pnpm test && pnpm check:camera && pnpm verify:assets && pnpm build" },
    { repo: "viewer", purpose: "viewer", command: "BASE_URL=http://127.0.0.1:3035 npm run test:rocket", note: "Confirm the mounted scene and disposable local receiver are on this port first." },
    { repo: "studio", purpose: "studio", command: "node scripts/generate-studio-original-thumbnails.mjs --check", note: "The script reads pinned Git files. For changed originals, review the six Rocket inputs before generating thumbnails and verify unrelated scenes stay unchanged." },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio:rocket", note: "Set STUDIO_URL and VIEWER_URL to isolated loopback services with a disposable receiver." },
    { repo: "viewer", purpose: "assets", command: "node --experimental-strip-types scripts/releases/rocket-assets.mjs prepare --destination artifacts/rocket-assets-NEW", note: "Choose a fresh directory. Compare the candidate inventory with the active pin." },
    { repo: "viewer", purpose: "package", command: "npm run release:scene -- rocket-launch --upstream /Users/joegilmore/Develop/3dnames/scene-rocket-launch --destination artifacts/rocket-launch-release-NEW", note: "Use a clean checkout and fresh destination. Resolve any shared release-suite failures before the ZIP rebuild and dual-mode tests." },
  ],
} satisfies Scene;
