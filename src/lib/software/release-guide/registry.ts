import gallery from "./scenes/gallery-of-you";
import rocket from "./scenes/rocket-launch";
import command from "./scenes/command-center";
import monitor from "./scenes/monitor-pile";
import tiny from "./scenes/tiny-planet";
import neon from "./scenes/neon-arcade";
import scary from "./scenes/scary-corridor";
import pink from "./scenes/pink-memory-lane";
import kitchen from "./scenes/kitchen-sink";
import type { Scene } from "./types";

// Only import values from the authenticated server page. Keep workstation paths
// and scene notes out of the browser's public static JavaScript.
export const registry = {
  scenes: [gallery, rocket, command, monitor, tiny, neon, scary, pink] as Scene[],
  reference: kitchen as Scene,
  reviewed: "16 December 2026",
  nativeRoot: "/Users/joegilmore/Develop/3dnames",
  sharedRoot: "/Users/joegilmore/Develop/JoeMore",
  deployHelper: "/Users/joegilmore/Scripts/deploy-site",
  afterglow: [
    "16 December 2026 • Afterglow worked example. These numbers describe the handoff only.",
    "Native 7bbd334 on main • Viewer ca5b1c5 on prod • Studio 4a9941a on prod. Work ran in isolated native, viewer and studio trees under /private/tmp/afterglow. Those trees were removed.",
    "Asset and template v0.0.4-1579fec0190a retained content scene version 0.0.1. Verified 47 CDN objects, retained and uploads-only playback, 24 original photos, 28 dark editable monitors and seven Studio catalogue and thumbnail images.",
    "Orion matched all 352 files on the mount and over HTTPS. Both public applications initially served old builds after CI. Served files established adoption.",
    "Customer software 0.0.4 • 31,723,326 bytes • SHA-256 d28ddb98bd0e9f69d1dc2776126e69e3a6c5ff483dbb4f48574a4211eac12461. See native/archive.json and admin/draft.json under the handoff.",
    "Private Stable draft • Tier 8 • no current stable. The test download matched. Commercial distribution approval remained outstanding. The review archive cannot be sold as issued.",
    "The pinned nginx package was unavailable in Alpine. The separate Viewer image fix was a historical exception. Check container prerequisites only when relevant.",
  ],
};
export type Registry = typeof registry;
