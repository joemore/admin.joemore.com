import type { Scene } from "../types";

const website = "04-nextjs-website";

export default {
  id: "kitchen-sink",
  name: "Kitchen Sink",
  folder: "scene-kitchen-sink",
  repository: "3d-scene-kitchen-sink",
  branch: "main",
  website,
  renderer: "04-nextjs-website/src/scene",
  blender: "02-blender-files",
  output: "04-nextjs-website/out",
  runbook: "docs/releases/KITCHEN-SINK-06.md",
  sources: [
    "Unlisted technical reference. See 04-nextjs-website/REFERENCE.md, docs/local-content.md inside that website and Studio’s docs/scene-standards/kitchen-sink-adoption.md. The 03-browser-model-viewer directory is a placeholder.",
    "Trace kitchen-sink-master.blend to public/assets/kitchen-sink.glb and src/scene/export-metadata.json. The model embeds the framed photo and phone poster. The original phone has no clip.",
  ],
  checks: [
    "Four slots expose five fields. Test frame.photo at 5:4 and frame.caption separately. The caption allows 80 printable ASCII characters plus ♡ and ♥. The extruded counter.word allows 18 printable ASCII characters.",
    "Check phone.clip and phone.poster separately and together on the 6:13 display. Test Cover/Contain, poster fallback, muted looping, reduced-motion playback, replacement, reset and expiry during playback.",
    "Studio accepts JPEG, PNG or WebP up to 8 MiB and 2048 px per side, and H.264 MP4 or VP8/VP9 WebM up to 32 MiB, 1920 px per side and 120 seconds. Keep combined media within 48 MiB.",
  ],
  viewer: [
    "Current creation.json v1 inherits omitted defaults. Null clears media and an empty string hides supported lettering. In the historical schema 2 fixtures, null restores the original. Test the scene-local v1 contract separately. The local editor has different limits and rejects blank text.",
    "Preserve SOURCE.json, VIEWER-OVERLAYS.json and 04-nextjs-website/share-metadata.json in apps/kitchen-sink. Check the opt-in Studio route, direct Viewer, noindex and absence from ordinary pickers.",
  ],
  packaging: [
    "The Task 09 release matrix records separate static LOCAL and CDN examples. Retain the image credits, font licences and runtime notices. Keep this reference outside the commercial catalogue.",
  ],
  exceptions: [
    "Orion deployment is blocked. The local helper points to a nonexistent cene-kitchen-sink folder. Compare DEPLOYMENT.md and the actual checkout before considering any future deployment.",
  ],
  commands: [
    { repo: "native", dir: website, purpose: "native", command: "npm ci && npm run lint && npm run typecheck && npm run build", note: "Node 22.13+. Use the standalone root build with Kitchen delivery variables unset." },
    { repo: "native", dir: website, purpose: "native", command: "node evidence/content/check-content.mjs && node evidence/content/check-runtime.mjs" },
    { repo: "native", dir: website, purpose: "native", command: "npm run preview", note: "Check both / and /?kitchen-sink=1 on port 4317." },
    { repo: "viewer", purpose: "viewer", command: "node scripts/sync-kitchen-sink.mjs", note: "Verifies the imported snapshot without replacing it." },
    { repo: "viewer", purpose: "viewer", command: "npm run test:studio:kitchen-sink", note: "Use isolated loopback STUDIO_URL and VIEWER_URL with ffprobe available to the disposable receiver." },
  ],
} satisfies Scene;
