import type { Scene } from "../types";

const website = "04-nextjs-website";

export default {
  id: "pink-memory-lane",
  name: "Pink Memory Lane",
  folder: "scene-pink-memory-lane",
  repository: "3d-scene-pink-memory-lane",
  branch: "main",
  website,
  renderer: "04-nextjs-website/src/runtime",
  customer: website,
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  orion: "test-pink-memory-lane.joemore.com",
  runbook: "docs/releases/PINK-LOCAL-INTEGRATION.md",
  sources: [
    "Use the Next.js website’s src/components/Homepage.tsx, MemoryLane.tsx and src/runtime/memory-lane.ts. The Vite experiment in 03-browser-model-viewer is separate. Photo edits leave pink-memory-lane-master.blend and kit.glb unchanged.",
    "Follow docs/original-photographs.md and the website’s verification/original-photo-sources.json. The six CC0 originals in order show Shinobazu Pond, koi, Yoyogi blossoms, Shinjuku reflections, pink flowers and Mount Fuji. Retain source hashes, crops and notices.",
    "Under public/pink-memory-lane/, verify photos/manifest.json, scene-definition.json, both posters and asset-inventory.json. Each image has a 256 px thumbnail and a 768 px display variant by long edge. Full sizes in order are 1024 × 1536, 1086 × 1448 twice, 1536 × 1024, 1122 × 1402 and 1536 × 1024.",
  ],
  checks: [
    "Preserve slot-1 through slot-50. Test Add frame, reject 51 and reset to six. Keep lane.frameCount independent of uploads, including trailing blanks. Replace, swap and clear individual slots without closing gaps. Only the first six inherit originals.",
    "Check automatic square, portrait and landscape frames with independent Cover/Contain. Match enlarged photos and editorial slots 3, 4 and 2. Test touch travel, footsteps, Home and bounded seven-section streaming. Pink has no VR.",
  ],
  viewer: [
    "Compare apps/pink-memory-lane/04-nextjs-website with native. Preserve its 50-slot definition and hosted previews. The six-slot standalone inventory and shared Viewer have distinct immutable IDs. Keep compatible 0.1.0 content and historical photo sets readable.",
    "For new originals, check scripts/releases/pink-assets.mjs and docs/releases/PHOTO-ORIGINALS-CANDIDATES.md. Sync Studio photo originals and templates from matching inputs. The photo script reads two scenes, so check the other one remains unchanged.",
  ],
  packaging: [
    "Archive the complete native LOCAL out/ contents at the ZIP root. Build the separate CDN edition against the verified standalone prefix and exclude pink-memory-lane/* from that ZIP. Check origin permission before recommending CDN hosting.",
    "Serve each extracted archive over HTTP. Verify six defaults, a local replacement, reset and fresh reload. The standalone editor keeps changes in the current page session. Check THIRD-PARTY-NOTICES.txt and exclude source JPEGs.",
  ],
  exceptions: [
    "The shared app lacks SOURCE.json. Trace its source through releases/pink-memory-lane.json and the actual files. The initial runbook predates the six CC0 photos. Recheck version guards in the photo script, asset resolver and tests.",
  ],
  commands: [
    { repo: "native", dir: website, purpose: "media", command: 'node scripts/prepare-original-photos.mjs "$SOURCE_JPEGS"', note: "Set SOURCE_JPEGS to the directory containing 01.jpg–06.jpg after reviewing the ledger. ImageMagick and cwebp generate 18 WebPs." },
    { repo: "native", dir: website, purpose: "native", command: "npm ci && npm run typecheck && npm test && npm run build", note: "Use Node 22.13+ with the Pink delivery variables unset for the root LOCAL export." },
    { repo: "native", dir: website, purpose: "native", command: "npm run preview", note: "Use port 4186 with dev stopped." },
    { repo: "native", dir: website, purpose: "native", command: "npm run check:browser", note: "Use a second terminal with the preview running." },
    { repo: "viewer", purpose: "assets", command: "node --experimental-strip-types scripts/releases/prepare-photo-pins.mjs pink-memory-lane", note: "Review the local candidate independently of the active pin." },
    { repo: "viewer", purpose: "assets", command: 'npm run release:pink -- --destination "$FRESH_RELEASE"', note: "Use a fresh directory for both shared exports. Keep builds sequential." },
    { repo: "viewer", purpose: "viewer", command: "npm run test:pink", note: "Set BASE_URL to the mounted Viewer and disposable loopback receiver." },
    { repo: "studio", purpose: "studio", command: "node scripts/sync-studio-photo-originals.mjs --check && yarn test:studio:pink", note: "Set VIEWER_REPO to the matching Viewer checkout." },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio:pink", note: "Set STUDIO_URL and VIEWER_URL to isolated loopback services with a disposable receiver." },
    { repo: "native", dir: "04-nextjs-website/out", purpose: "package", command: 'zip -X -qr "$LOCAL_ZIP" .', note: "Use a fresh absolute archive path outside the full LOCAL export." },
    { repo: "native", dir: "04-nextjs-website/out", purpose: "package", command: "zip -X -qr \"$CDN_ZIP\" . -x 'pink-memory-lane/*'", note: "Only for the separate standalone CDN build. Choose a new absolute path outside out/." },
  ],
} satisfies Scene;
