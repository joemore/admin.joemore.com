import type { Scene } from "../types";

export default {
  id: "command-center",
  name: "Command Center",
  folder: "scene-creators-command",
  repository: "3d-scene-creators-command-centre",
  branch: "main",
  website: "04-nextjs-website",
  renderer: "packages/scene-runtime",
  customerRepo: "viewer",
  customer: "apps/command-center/04-nextjs-website",
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  orion: "test-command-center.joemore.com",
  runbook: "docs/releases/COMMAND-CENTER-RELEASE-RUNBOOK.md",
  sources: [
    "Use main for releases. GitHub’s recorded default is the historic feat/command-centre-stage00-brief branch. Keep the native spelling command-centre and the public ID command-center distinct.",
    "Use the root Yarn workspace, scene-release.json and camera-settings.ts. The website has its own 04-nextjs-website/scene-settings.ts. The engineering viewer shares the renderer but produces a separate build.",
    "Keep 02-blender-files/command-centre.blend protected. For displays, follow 02-blender-files/textures/users-images/README.md and images.json. Update the five textures and embedded fallbacks without changing prop atlases or room lighting.",
  ],
  checks: [
    "Check the main monitor (1280 × 720), left and right portrait monitors (941 × 1672 each), tablet (1024 × 768) and shelf sign (1032 × 348, preserve alpha). Test Fit, Centre Crop and individual reset.",
    "Switch light and dark themes independently of On, Focus and Off lighting. Enter fullscreen with a personalised scene, retain the canvas and camera, then verify scroll and focus return. Check gesture ownership, first-frame loading and retry.",
  ],
  viewer: [
    "Start with apps/command-center/UPSTREAM.md. Keep /command-center/ paths, five preview bindings, private fallback and expiry. Check older portable manifests with omitted version or 0.0.1.",
    "Compare runtime-assets/command-centre/scene.manifest.json with the integrated copy. The three public/posters/ images are permanent assets. If they change, recapture against the static preview, rebuild and verify a fresh inventory.",
  ],
  packaging: [
    "The customer source path identifies the earlier Viewer pilot. Its scripts/releases/package-command-product.py checks a specific native revision and master hash. Its archive is for private review.",
    "Confirm the current commercial builder before staging. The approved edition described in joemore.com/lib/software/editorial.ts also includes a packed editable Blender project, main-monitor tool, static site, pinned Next.js workspace, prompts and guides. Verify all of them after extraction.",
  ],
  exceptions: [
    "The Orion helper delegates to scripts/deploy-static-site.py. Check staging and backups outside the served share per DEPLOYMENT.md. Only the complete Next.js out/ belongs on this host.",
  ],
  commands: [
    { repo: "native", purpose: "native", command: "corepack yarn install --immutable && corepack yarn test && corepack yarn build && corepack yarn build:website" },
    { repo: "native", purpose: "native", command: "corepack yarn start:website", note: "Serve the verified static export on port 3100." },
    { repo: "native", purpose: "native", command: 'CC_EVIDENCE_DIR="${FRESH_OUTPUT:?}/showcase" corepack yarn node scripts/test-showcase-website.mjs', note: "With the preview running, set FRESH_OUTPUT to a new evidence directory." },
    { repo: "native", purpose: "native", command: 'CC_EVIDENCE_DIR="${FRESH_OUTPUT:?}/loader" corepack yarn node scripts/test-website-loader.mjs', note: "Use the same preview and fresh evidence root." },
    { repo: "native", purpose: "media", command: 'CC_RELEASE_RUN="${CC_RELEASE_RUN:?}" python3 scripts/update-display-images.py', note: "Set CC_RELEASE_RUN to the directory name under evidence/ from the manifest’s source_build path. Inspect the staged candidate before local runtime promotion." },
    { repo: "viewer", dir: "apps/command-center", purpose: "viewer", command: "corepack yarn install --immutable && corepack yarn typecheck && corepack yarn test && corepack yarn build" },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio -- command-center", note: "Use isolated loopback STUDIO_URL and VIEWER_URL with a disposable receiver." },
    { repo: "viewer", purpose: "assets", command: "node --experimental-strip-types scripts/releases/prepare-photo-pins.mjs command-center", note: "Prepare a local candidate only after verifying integrated bytes and preserving previous candidate evidence." },
  ],
} satisfies Scene;
