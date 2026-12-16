import type { ProductListItem } from "../types";
import type { Registry } from "./registry";
import type { Command, Scene } from "./types";

export type Product = Pick<ProductListItem, "id" | "slug" | "title" | "studio_scene_id" | "product_type" |
  "studio_url" | "demo_url" | "archived" | "current_stable_version" | "has_draft" | "included_in_shop" | "price_tier_id">;

export const standards = "https://www.joemore.com/studio-tool/scene-standards";
export const referenceEditor = "https://www.joemore.com/studio-tool?kitchen-sink=1";
const viewerGit = "https://github.com/joemore/3d-scenes-demo-tool";
const publicGit = "https://github.com/joemore/joemore.com";
const adminGit = "https://github.com/joemore/admin.joemore.com";

export function websites(products: Product[]) {
  return products.filter(p => p.product_type === "website_3d" && !p.archived && p.studio_scene_id !== "kitchen-sink");
}

export function sceneFor(registry: Registry, product: Product) {
  return registry.scenes.find(s => s.id === product.studio_scene_id);
}

export function productFacts(p: Product) {
  return [
    p.current_stable_version ? "Stable " + p.current_stable_version : "No current stable",
    p.has_draft ? "Draft exists" : "No draft",
    p.included_in_shop ? "Included in shop" : "Outside shop",
    p.price_tier_id ? "Tier assigned" : "No tier assigned",
  ];
}

type Destination = { label: string; value: string; href?: string };
const path = (label: string, value: string): Destination => ({ label, value });
const link = (label: string, value: string, href = value): Destination => ({ label, value, href });

// Only canonical product paths can become links. No supplied authority, arbitrary
// query parameter, redirect, token or fragment is ever carried into the guide.
function validSlug(value: string | null): value is string {
  return !!value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function productLinks(p: Product, known: boolean) {
  const links: Destination[] = [];
  const id = p.studio_scene_id;
  if (validSlug(id)) {
    const editor = "https://www.joemore.com/studio-tool?scene=" + id;
    const demo = "https://3d-scenes.joemore.com/" + id + "/";
    if (known || p.studio_url === editor) links.push(link("Studio editor", editor));
    if (known || p.demo_url === demo || p.demo_url === demo.slice(0, -1)) links.push(link("Shared Viewer demo", demo));
  }
  if (validSlug(p.slug) && !["cart", "checkout"].includes(p.slug)) {
    links.push(link("Public product", "https://www.joemore.com/software/" + p.slug));
  }
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(p.id)) {
    links.push(link("Manage product", "https://admin-jg.joemore.com/software/" + p.id, "/software/" + p.id));
  }
  return links;
}

function roots(r: Registry, scene?: Scene) {
  return {
    native: scene ? r.nativeRoot + "/" + scene.folder : "",
    viewer: r.sharedRoot + "/3d-scenes-demo-tool",
    studio: r.sharedRoot + "/joemore.com",
    admin: r.sharedRoot + "/admin.joemore.com",
  };
}

export function destinations(r: Registry, scene?: Scene, product?: Product) {
  const dirs = roots(r, scene);
  const rows = product ? productLinks(product, !!scene) : [];
  if (scene) {
    const { id } = scene;
    if (scene.id === r.reference.id) rows.push(link("Reference Viewer", "https://3d-scenes.joemore.com/" + id + "/"));
    if (scene.orion) rows.push(link("Orion full website", "https://" + scene.orion + "/"));
    rows.push(
      link("Native GitHub · " + scene.branch, "https://github.com/3dnames/" + scene.repository),
      path("Native repository", dirs.native),
      path("Native website", dirs.native + "/" + scene.website),
    );
    if (scene.renderer) rows.push(path("Renderer", dirs.native + "/" + scene.renderer));
    if (scene.customer) rows.push(path(scene.id === "command-center" ? "Customer pilot source" : "Customer source", dirs[scene.customerRepo ?? "native"] + "/" + scene.customer));
    if (scene.blender) rows.push(path("Blender authoring", dirs.native + "/" + scene.blender));
    rows.push(
      path("Native export", dirs.native + "/" + scene.output),
      path("Viewer application", dirs.viewer + "/apps/" + id),
      path("Release manifest", dirs.viewer + "/releases/" + id + ".json"),
      link("CDN release receipt", viewerGit + "/blob/prod/releases/" + id + ".json"),
      path("Immutable prefix", "https://cdn-3d-scenes.joemore.com/" + id + "/releases/{releaseId}/"),
      link("Viewer runbook", viewerGit + "/blob/prod/" + scene.runbook),
    );
  }
  rows.push(
    path("Shared Viewer", dirs.viewer), link("Viewer GitHub · prod", viewerGit),
    path("Public website", dirs.studio), link("Website GitHub · prod", publicGit),
    path("Studio catalogue", dirs.studio + "/lib/studio-tool/scenes.ts"),
    path("Studio templates", dirs.studio + "/lib/studio-tool/templates.ts"),
    path("Admin", dirs.admin), link("Admin GitHub · prod", adminGit),
    link("Scene Standards", standards),
    link("Original content", standards + "/original-content-and-studio-readiness"),
    link("Studio readiness", standards + "/studio-readiness-checklist"),
    link("Compatibility", standards + "/compatibility-checklist"),
    link("Catalogue authoring", publicGit + "/blob/prod/docs/scene-standards/catalogue-authoring.md"),
  );
  return rows;
}

export function commandReference(registry: Registry, scene: Scene) {
  const dirs = roots(registry, scene);
  const commands: Command[] = [...scene.commands];
  if (scene.orion) commands.push({
    repo: "native", purpose: "orion",
    command: registry.deployHelper + " --site " + scene.orion + " --dry-run",
    note: "Live scope only. This reads the helper’s mapped build, regardless of your working directory.",
  });
  if (["monitor-pile", "pink-memory-lane"].includes(scene.id)) commands.push({
    repo: "studio", purpose: "media",
    command: "node scripts/sync-studio-photo-originals.mjs && node scripts/sync-studio-photo-originals.mjs --check",
    note: "Set VIEWER_REPO to the reviewed Viewer worktree. Reads both candidate receipts. Verify the other scene is unchanged.",
  });
  commands.push(
    { repo: "viewer", purpose: "viewer", command: "npm run check && npm run check:config && npm run test:releases && npm run build",
      note: "Use the pinned toolchain and prepared workspace. Investigate any failures, including the recorded Tiny Planet inventory mismatch." },
    { repo: "studio", purpose: "templates", command: "node scripts/sync-studio-templates.mjs && node scripts/sync-studio-templates.mjs --check",
      note: "Only for changed templates. Set VIEWER_REPO to the reviewed Viewer worktree. Check apps/preview-api/src/catalogue/templates.json against lib/studio-tool/templates.json." },
    { repo: "studio", purpose: "catalogue", command: "node scripts/capture-studio-catalogue-assets.mjs " + scene.id,
      note: "For changed images only. Review the pinned source revisions first. Use a fresh evidence destination and set VIEWER_URL to the matching loopback Viewer." },
    { repo: "studio", purpose: "catalogue", command: "node scripts/capture-studio-catalogue-assets.mjs --check" },
    { repo: "studio", purpose: "studio", command: "corepack yarn test:studio && corepack yarn typecheck && corepack yarn lint && corepack yarn build" },
  );
  return commands.map(c => ({ ...c, cwd: dirs[c.repo] + (c.dir ? "/" + c.dir : "") }));
}
