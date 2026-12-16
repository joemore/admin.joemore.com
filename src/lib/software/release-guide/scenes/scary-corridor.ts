import type { Scene } from "../types";

const renderer = "03-browser-model-viewer";
const website = "04-nextjs-website";

export default {
  id: "scary-corridor",
  name: "Scary Corridor",
  folder: "scene-scary-corridor",
  repository: "3d-scene-scary-corridor",
  branch: "main",
  website,
  renderer,
  customer: website,
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  orion: "test-scary-corridor.joemore.com",
  runbook: "docs/releases/SCARY-CORRIDOR-RELEASE-RUNBOOK.md",
  sources: [
    "The Next.js website’s src/components/CorridorWebsite.tsx imports the Vite lab’s src/CorridorExperience.tsx. Keep both sibling packages and run npm ci in each with Node 22.13+.",
    "Follow 02-blender-files/SIX-PHOTOS.md. Map SC_Photo_01–06 to photo.left.near, photo.right.near, photo.left.middle, photo.right.middle, photo.left.far, photo.right.far. Each opening measures 0.60 × 0.90 m.",
    "For new portraits, update the hardcoded provenance in tools/prepare-photo-art.mjs and subjects in 02-blender-files/scripts/corridor_photos.py. Check textures/photos/ PNGs, delivery JPEGs and renderer assets/photos/ WebPs.",
    "Refresh the packed portraits in a working copy of corridor-master.blend. Use Update Photos and verify the re-exported assets/corridor.glb includes the new JPEGs. Check scene-settings.json and corridor-poster.webp. Preserve pending surface edits and all 3,639 tiles.",
  ],
  checks: [
    "Preview both / (out/) and /scary-corridor/ (out-prefixed/) on port 3100. Check six upright images, cards and enlargements, independent Cover/Contain, keyboard focus, 800 ms return, reduced motion, Breathing Wave clearance and fullscreen recovery.",
    "Check sparse and reordered assignments by physical ID. In creation.json, omission inherits and null clears. Legacy image:null keeps the original. Reject captions and keep temporary images off the permanent resolver.",
  ],
  viewer: [
    "Compare both app folders against SOURCE.json and its runtimeUpdate hashes. Preserve the preview adapter, accessible enlargement and Studio link. The first import predates the current camera controls.",
    "Review scripts/releases/scary-assets.mjs with the new source evidence. Changed GLB or settings require a reviewed lock update. Verify the 15-file inventory including Draco, and keep the existing template playable.",
    "For new portraits, review the shared Git pin in Studio’s scripts/generate-studio-original-thumbnails.mjs. Verify only Corridor thumbnails change. Match their URLs and descriptions in Viewer templates before syncing Studio. Check lib/studio-tool/scary-corridor.ts.",
  ],
  packaging: [
    "Follow REVIEW.md and inspect release/latest.json in an isolated build. The native package ID differs from the shared asset ID. Check website/, viewer/scary-corridor/, editable Blender, both source packages and their inventories. Rebuild both mounts from the extraction.",
    "The packager expects ignored verification files, including historical reveal evidence. Reconcile missing evidence and outdated START-HERE text, exclude stray test outputs, and review portrait rights, Draco and dependency notices before distribution.",
  ],
  exceptions: [
    "The historical runbook predates current sharing. tests/scary.mjs still builds a legacy manifest.json fixture. Use the Studio sharing test to exercise current creation.json playback.",
  ],
  commands: [
    { repo: "native", purpose: "media", command: 'node tools/prepare-photo-art.mjs "$LEFT_NEAR" "$RIGHT_NEAR" "$LEFT_MIDDLE" "$RIGHT_MIDDLE" "$LEFT_FAR" "$RIGHT_FAR"',
      note: "Set all six paths to approved 1024 × 1536 PNGs in measured order after reviewing provenance. Requires cwebp and ImageMagick." },
    { repo: "native", dir: renderer, purpose: "native", command: "npm run typecheck && npm run verify:input && npm run verify:wave && npm run verify:photos && npm run verify:clearance" },
    { repo: "native", dir: website, purpose: "native", command: "npm run typecheck && npm test && npm run build:exports && npm run verify:assets" },
    { repo: "native", dir: website, purpose: "native", command: "npm run preview" },
    { repo: "native", dir: website, purpose: "native", command: "npm run verify:browser", note: "Use a second terminal while preview runs. Confirm fullscreen in foreground Chrome." },
    { repo: "viewer", purpose: "assets", command: 'npm run release:scary -- --destination "$FRESH_RELEASE"', note: "Use a fresh empty destination for LOCAL and CDN builds. This only prepares files." },
    { repo: "viewer", purpose: "assets", command: "node --experimental-strip-types --test tests/releases/scary-assets.test.mjs tests/releases/scary-paths.test.mjs" },
    { repo: "studio", purpose: "studio", command: "node scripts/generate-studio-original-thumbnails.mjs --check && yarn test:studio:scary" },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio:scary", note: "Set STUDIO_URL and VIEWER_URL to isolated loopback services with a disposable receiver." },
    { repo: "native", purpose: "package", command: "node tools/package-corridor.mjs", note: "Only after both exports and evidence checks in a fresh worktree. Reusing a package ID replaces its local folder and ZIP." },
  ],
} satisfies Scene;
