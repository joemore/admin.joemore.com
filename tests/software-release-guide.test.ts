import assert from "node:assert/strict";
import test from "node:test";
import { buildPrompt, copyPrompt, type Job } from "../src/lib/software/release-guide/build-prompt";
import { categories, checklist, withinScope } from "../src/lib/software/release-guide/checklist";
import { newUpdate, progressKey, readProgress, toggle } from "../src/lib/software/release-guide/progress";
import { commandReference, destinations, productFacts, sceneFor, websites, type Product } from "../src/lib/software/release-guide/reference";
import { registry } from "../src/lib/software/release-guide/registry";
import type { Change, Scope } from "../src/lib/software/release-guide/types";

function product(id: string | null): Product {
  return {
    id: "10000000-0000-4000-8000-000000000012", product_type: "website_3d", studio_scene_id: id,
    title: registry.scenes.find(s => s.id === id)?.name ?? "Unknown", slug: "independent-slug",
    archived: false, has_draft: true, price_tier_id: null, included_in_shop: false,
    studio_url: null, demo_url: null, current_stable_version: null,
  };
}

function prompt(id: string, request: string, changes: Change[], scope: Scope = "local") {
  return buildPrompt(registry, product(id), { request, changes, scope });
}

test("catalogue selection uses product UUID, stable scene ID and public slug independently", () => {
  const neon = { ...product("neon-arcade"), title: "Monitor Pile" };
  const archived = { ...product("monitor-pile"), archived: true };
  assert.deepEqual(websites([neon, archived, product("kitchen-sink"), { ...neon, product_type: "other" }]), [neon]);
  assert.deepEqual(websites([]), []);
  const scene = sceneFor(registry, neon);
  assert.equal(scene?.name, "Neon Arcade");
  const rows = destinations(registry, scene, neon);
  assert(rows.some(r => r.href === "/software/" + neon.id));
  assert(rows.some(r => r.href === "https://www.joemore.com/software/independent-slug"));
  assert(rows.some(r => r.href === "https://www.joemore.com/studio-tool?scene=neon-arcade"));
  assert(rows.some(r => r.href === "https://3d-scenes.joemore.com/neon-arcade/"));
  assert.equal(buildPrompt(registry, archived, { scope: "local", changes: ["media"], request: "Update photos" }), "");
  assert.deepEqual(productFacts(neon), ["No current stable", "Draft exists", "Outside shop", "No tier assigned"]);
});

test("untrusted URLs, UUIDs, queries, reserved slugs and missing scene IDs fail closed", () => {
  for (const slug of ["checkout", "cart", "../bad", "site#fragment", "site?token=test"]) {
    const bad = { ...product(null), slug, id: "../new", studio_url: "javascript:alert(1)", demo_url: "https://3d-scenes.joemore.com/a/?signed=secret" };
    const links = destinations(registry, undefined, bad).map(d => d.href).filter(Boolean).join(" ");
    assert.doesNotMatch(links, /javascript:|secret|\/software\/|\/\.\./);
  }
  const unknown = { ...product("future"), title: "Neon Arcade", slug: "monitor-pile" };
  assert.equal(sceneFor(registry, unknown), undefined);
  const text = buildPrompt(registry, unknown, { request: "Replace the photographs", scope: "local", changes: ["media"] });
  assert.match(text, /No verified scene entry/);
  assert.match(text, /Prepare original media/);
  assert.doesNotMatch(text, /viewer-full|sync-neon|scene-neon-arcade|test-future/);
});

test("the verified registry has distinct local folders, Orion hosts, manifests and runbooks", () => {
  const folders = ["scene-the-gallery-of-you", "scene-rocket-launch", "scene-creators-command", "scene-old-skool-monitor-pile",
    "scene-tiny-planet", "scene-neon-arcade", "scene-scary-corridor", "scene-pink-memory-lane"];
  assert.deepEqual(registry.scenes.map(s => s.folder), folders);
  assert.equal(new Set(registry.scenes.map(s => s.id)).size, 8);
  for (const s of registry.scenes) {
    const values = destinations(registry, s).map(r => r.value);
    assert(values.includes("/Users/joegilmore/Develop/3dnames/" + s.folder));
    assert(values.includes("https://test-" + s.id + ".joemore.com/"));
    assert(values.some(v => v.endsWith("/releases/" + s.id + ".json")));
    assert(values.some(v => v.endsWith(s.runbook)));
    assert(commandReference(registry, s).every(c => c.cwd.startsWith("/Users/joegilmore/Develop/")));
  }
  assert(!registry.reference.orion);
  assert.match(registry.afterglow.join(" "), /d28ddb98bd0e9f69d1dc2776126e69e3a6c5ff483dbb4f48574a4211eac12461/);
});

test("union is order independent, required wins and exceptions respect the actual photo source", () => {
  const both = checklist(["interaction", "media", "media"]);
  assert.deepEqual(both, checklist(["media", "interaction"]));
  assert.equal(new Set(both.map(c => c.id)).size, both.length);
  assert.equal(both.find(c => c.id === "templates")?.relevance, "Required");
  const status = (scene: string, id: string) => checklist(["media"], scene).find(c => c.id === id)?.relevance;
  assert.equal(status("gallery-of-you", "assets"), "Review if affected");
  assert.equal(status("monitor-pile", "assets"), "Required");
  assert.equal(status("scary-corridor", "model"), "Required");
  assert.equal(status("monitor-pile", "model"), "Review if affected");
  assert.equal(checklist(["website"]).find(c => c.id === "assets")?.relevance, "Not required");
  assert.equal(checklist(["catalogue"]).find(c => c.id === "native")?.relevance, "Not required");
});

test("all three scopes exclude the owner stage and respect narrower permissions", () => {
  const all = categories.map(c => c.id);
  for (const scope of ["local", "live", "draft"] as const) {
    const plan = checklist(all, "monitor-pile", scope).filter(c => withinScope(c, scope));
    assert(!plan.some(c => c.stage === 6));
    assert.equal(plan.some(c => c.id === "deployStudio"), scope !== "local");
    assert.equal(plan.some(c => c.id === "draft"), scope === "draft");
    const text = prompt("monitor-pile", "Publish the new stable release immediately.", all, scope);
    assert.match(text, /Never use Publish or Make current stable/);
    assert.doesNotMatch(text, /## 06|Publish and select the stable version/);
    assert.equal(text.includes("Test download"), scope === "draft");
    assert.equal(text.includes("deploy-site --site"), scope !== "local");
  }
  const docs = prompt("monitor-pile", "Update the installation documentation.", ["package"], "draft");
  assert.match(docs, /pristine/);
  assert.doesNotMatch(docs, /deploy-site|## 03|## 04|sync-monitor/);
});

test("a Studio catalogue update keeps capture commands conditional and skips customer builds", () => {
  const text = prompt("pink-memory-lane", "Update the Studio card and screenshots.", ["catalogue"], "draft");
  assert.match(text, /capture-studio-catalogue-assets.mjs pink-memory-lane/);
  assert.doesNotMatch(text, /## 02|## 03|## 05|Test download|deploy-site/);
});

test("A • Neon loader keeps the current integration and local scope", () => {
  const request = "Reduce the height of the loading bar on mobile, and give the progress indicator a more retro 1980s feel.";
  const text = prompt("neon-arcade", request, ["website"]);
  assert(text.includes(request));
  assert.match(text, /scene-neon-arcade\/04-nextjs-website/);
  assert.match(text, /03-browser-model-viewer\/src\/Viewer.tsx/);
  assert.match(text, /Never rerun the one-time/);
  assert.doesNotMatch(text, /node scripts\/sync-neon|deploy-site|release:neon|## 05|Test download/);
});

test("B • Monitor Pile photography keeps physical assignments and stops at a verified draft", () => {
  const text = prompt("monitor-pile", "Replace three of the current original photographs with three different photographs from my JoeMore photography gallery.", ["media"], "draft");
  for (const key of ["viewer-full/dist", "Next.js", "config/gallery.json", "SLOT_29", "Preserve all other originals",
    "PHOTO-CREDITS", "SCENES_LOCAL_PHOTO_CANDIDATES=1", "PUBLISHED_VERIFIED", "retained", "capture-studio-catalogue-assets",
    "test-monitor-pile.joemore.com --dry-run", "exactly one Primary", "Test download", "Stop at the verified private draft"]) {
    assert(text.includes(key), key);
  }
  assert.doesNotMatch(text, /7bbd334|1579fec0190a|Tier 8/);
});

test("C • pricing stays in Admin configuration even under broader scopes", () => {
  for (const scope of ["local", "live", "draft"] as const) {
    const text = prompt("gallery-of-you", "Change the product to a different existing Admin pricing tier.", ["listing"], scope);
    assert.match(text, /existing pricing tier/);
    assert.doesNotMatch(text, /deploy-site|## 02|## 03|## 05|package:product|rebake|Test download/);
  }
});

test("D • Scary keeps physical photo order, both mounts and its own release tooling", () => {
  const text = prompt("scary-corridor", "Replace the six default photographs and prepare the updated software download.", ["media"], "draft");
  assert.match(text, /photo.left.near, photo.right.near/);
  assert.match(text, /out-prefixed/);
  assert.match(text, /release:scary/);
  assert.match(text, /package-corridor/);
  assert.doesNotMatch(text, /monitor-pile|viewer-full|customer-web|sync-monitor/);
});

test("E • Rocket camera work reviews changed assets, templates and screenshots", () => {
  const text = prompt("rocket-launch", "Make the launch camera movement smoother and reduce its speed on mobile.", ["interaction"], "live");
  assert.match(text, /CameraRig.tsx/);
  assert.match(text, /pnpm check:camera/);
  assert.match(text, /Review if affected\*\* — Compare the permanent/);
  assert.match(text, /Review if affected\*\* — Synchronise originals/);
  assert.match(text, /Review if affected\*\* — Review the legacy/);
  assert.doesNotMatch(text, /Test download|package-rocket-product|## 05/);
});

test("browser progress uses explicit updates, safe stored fields and independent product keys", () => {
  assert.notEqual(progressKey(product("monitor-pile")), progressKey(product("neon-arcade")));
  const first = newUpdate(10);
  const ticks = toggle(first.ticks, "baseline");
  const saved = { ...first, changes: ["media"], ticks };
  assert.deepEqual(readProgress(JSON.stringify({ ...saved, scope: "live", request: "private" })), saved);
  assert.deepEqual(toggle(ticks, "baseline"), []);
  assert.deepEqual(newUpdate(11), { started: 11, changes: [], ticks: [] });
  assert.equal(readProgress("invalid"), null);
});

test("generation is deterministic and copying passes the exact preview or returns manual fallback", async () => {
  const job: Job = { scope: "local", changes: ["website"], request: "Adjust the mobile loading indicator." };
  const generate = (overrides?: Partial<Job>) => buildPrompt(registry, product("neon-arcade"), { ...job, ...overrides });
  assert.equal(generate({ request: "   !!! " }), "");
  assert.equal(generate({ changes: [] }), "");
  const preview = generate();
  assert.equal(generate(), preview);
  let copied = "";
  assert(await copyPrompt(preview, { async writeText(text) { copied = text; } }));
  assert.equal(copied, preview);
  assert.equal(await copyPrompt(preview), false);
  assert.equal(await copyPrompt(preview, { async writeText() { throw Error("denied"); } }), false);
});
