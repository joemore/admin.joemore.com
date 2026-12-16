import type { Scene } from "../types";

const website = "04-nextjs-website";

export default {
  id: "gallery-of-you",
  name: "Gallery of You",
  folder: "scene-the-gallery-of-you",
  repository: "3d-scene-the-gallery-of-you",
  branch: "main",
  website,
  renderer: "04-nextjs-website/src/runtime",
  customer: website,
  blender: "02-blender-files/blender",
  output: "04-nextjs-website/out",
  orion: "test-gallery-of-you.joemore.com",
  runbook: "docs/releases/GALLERY-RELEASE-RUNBOOK.md",
  sources: [
    "Read PROJECT_HANDOFF.md, DEPLOYMENT.md and 04-nextjs-website/docs/CONTENT.md. The website owns the HTML in src/app/, the lazy GalleryClient and a single renderer in src/runtime/.",
    "Use 02-blender-files/assets/artworks/ for originals. In the website, prepare High and Reduced WebPs under public/content/images/. Update the image, alt text, label, caption, crop and revision in public/content/gallery.local.json.",
    "Keep the linked rings of Confluence. Protect gallery-of-you-v1.blend and the guarded Three.js WebXR transform. Website artwork edits leave public/gallery/manifest.json and room lighting intact.",
  ],
  checks: [
    "Keep six 127∶290 portrait frames and 12 independent text fields. Match each title and subtitle to its physical artwork ID in src/content/scene-definition.ts. Check Landscapes, Portraits, Travel, Cities, Wildlife and Art.",
    "Select each frame from its card and the 3D room. Check focus, camera return, captions and crop in both qualities. Verify all six fit the phone overview and fullscreen preserves the selection and personalised images.",
  ],
  viewer: [
    "Compare apps/gallery-of-you/SOURCE.json and INTEGRATION.md with the native app. Preserve the /gallery-of-you/ mount, gallery:content event, caption bands and preview adapter. Test portable sceneVersion “1”.",
    "Photos ship beside the HTML. Retain every earlier URL and hash in apps/preview-api/src/catalogue/gallery-originals.json. For changed defaults, check scripts/share-releases.mjs before deciding on a new pin. The first template revision must still match the active receipt.",
  ],
  packaging: [
    "The approved December 2026 edition contains website-ready/, website-nextjs/, start-here.html, guides and blender-files/gallery-of-you-editable.blend. The neutral Confluence scene includes tools for six independent edits. Test packed edits after relocation in Blender 5.2.0 LTS.",
    "Follow the customer section of 04-nextjs-website/docs/PRODUCT_PACKAGING.md. The local customer script at 30f23c5 is ahead of the recorded main branch. Reconcile its fixed filename, artwork, licence and version checks for the next edition before staging.",
    "Verify the untouched extraction with docs/verify-package.py. Test the ready site and rebuilt copy with packaging/check-customer.mjs. Keep the earlier Viewer pilot separate.",
  ],
  exceptions: [
    "A synthetic Gallery preview returned 404 before expiry during the 26 November 2026 rollout. Recheck unexpired creations across the release boundary. See Studio docs/scene-standards/evidence/task-09/release-matrix.md.",
  ],
  commands: [
    { repo: "native", dir: website, purpose: "native", command: "npm ci" },
    { repo: "native", dir: website, purpose: "media", command: 'node scripts/prepare-local-image.mjs "${PHOTO:?}" "${ASSET_ID:?}"', note: "After npm ci, supply a still image path and a stable image ID. Review the printed image object." },
    { repo: "native", dir: website, purpose: "native", command: "npm run typecheck && npm test && npm run verify:assets && npm run build && npm run verify:runtime" },
    { repo: "native", dir: website, purpose: "native", command: "npm run preview", note: "Serve out/ on port 4175." },
    { repo: "native", dir: website, purpose: "native", command: "npm run check:website && npm run check:content", note: "Run against the local preview in another terminal." },
    { repo: "viewer", dir: "apps/gallery-of-you", purpose: "viewer", command: "npm ci && npm run typecheck && npm test && npm run verify:assets && npm run build && npm run verify:runtime" },
    { repo: "viewer", purpose: "assets", command: 'node --experimental-strip-types scripts/releases/gallery-assets.mjs prepare --version "${ASSET_VERSION:?}" --destination "${FRESH_OUTPUT:?}"', note: "Set the reviewed asset version and fresh output path. Compare the environment inventory before planning any pin change." },
    { repo: "viewer", purpose: "studio", command: "npm run test:studio -- gallery-of-you", note: "Use isolated loopback STUDIO_URL and VIEWER_URL with a disposable receiver." },
    { repo: "native", dir: website, purpose: "package", command: 'npm run package:product -- customer --destination "${STAGE:?}" --output "${ZIP:?}"', note: "Edition-specific reference. First review all release gates. Use fresh paths outside the checkout and keep the ZIP separate from the stage." },
    { repo: "native", dir: website, purpose: "package", command: 'python3 "${EXTRACTED:?}/docs/verify-package.py" "$EXTRACTED"', note: "Set EXTRACTED to the fresh extraction root." },
  ],
} satisfies Scene;
