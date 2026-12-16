import type { Change, Scope } from "./types";

export const categories: { id: Change; title: string; hint: string }[] = [
  { id: "website", title: "Website design, styling or copy", hint: "Layout, loading screen, navigation or wording" },
  { id: "media", title: "Original photographs, video or media", hint: "Authored content, crops, fitted images or credits" },
  { id: "model", title: "3D models, materials, textures or baked lighting", hint: "Authoring files, runtime exports or asset budgets" },
  { id: "interaction", title: "Camera, controls, performance or interactions", hint: "Motion, gestures, fullscreen, recovery or VR" },
  { id: "fields", title: "Studio personalisation and editable fields", hint: "Field IDs, defaults, validation or preview behaviour" },
  { id: "catalogue", title: "Studio catalogue screenshots and thumbnails", hint: "Cards, descriptions, accessible text or captures" },
  { id: "package", title: "Customer download package and documentation", hint: "Source, installation guides, licences or ZIP contents" },
  { id: "listing", title: "Software listing, product details or pricing", hint: "Shop copy, imagery or an existing Admin tier" },
];

export const scopes: Record<Scope, { title: string; hint: string; boundary: string }> = {
  local: {
    title: "Local development only",
    hint: "Build and test locally. Leave live sites and releases untouched.",
    boundary: "Implement and test only in isolated local worktrees or fixtures. Leave production branches, live infrastructure and Admin releases untouched. No pushes, deployments, remote writes, uploads or live settings changes. Return working local review URLs.",
  },
  live: {
    title: "Update live demonstrations",
    hint: "Promote affected demonstrations after validation. Preserve customer releases.",
    boundary: "The owner requests applicable live demonstration updates only. Validate each local candidate and branch before promoting it. Preserve existing customer releases and all commercial settings. No Admin writes, customer package release or stable version changes.",
  },
  draft: {
    title: "Prepare software release",
    hint: "Update affected demos and prepare a verified private draft. Stop before publication.",
    boundary: "The owner requests validated live demonstration updates where affected and a verified private software draft for package changes. Use the existing Admin workflow. Stop at the verified private draft and report outstanding commercial approvals. Preserve earlier releases and the current stable version.",
  },
};

export const stages = [
  "Prepare", "Update the native website", "Update demonstrations and Viewer",
  "Update Studio", "Prepare the software download", "Approve and release",
];

type Gate = "local" | "live" | "draft" | "owner";
type Rule = {
  id: string; stage: number; title: string; detail: string;
  required: Change[]; review: Change[]; gate: Gate;
};

function task(stage: number, id: string, title: string, detail: string,
  required: Change[], review: Change[] = [], gate: Gate = "local"): Rule {
  return { stage, id, title, detail, required, review, gate };
}

const all = categories.map(c => c.id);
const site: Change[] = ["website", "media", "model", "interaction"];
const integrated: Change[] = [...site, "fields"];
const download: Change[] = ["media", "model", "package"];
const possibleDownload: Change[] = ["website", "interaction", "fields"];

const rules = [
  task(1, "source", "Confirm the source, branches and standards",
    "Read current Scene Standards, AGENTS.md, installed framework guides, runbooks and lockfiles. Check remotes, release heads, deployment triggers and working trees. Isolate unrelated edits.", all),
  task(1, "baseline", "Record versions, affected destinations and rollback inputs",
    "Compare native, Viewer, Studio, active receipt and software history. Save known-good commits, digests, prior exports, templates and baseline screenshots. Measure requests, bytes, memory, ready time and idle frames where relevant.", all),
  task(1, "rights", "Check rights and redistribution limits",
    "Trace authors, permitted uses and required notices for media, fonts, models, baked or embedded assets and code. Record any unresolved restrictions.", ["media", "model", "package"], ["website", "catalogue", "listing"]),
  task(1, "pricing", "Check the product’s Details and existing pricing tier",
    "Compare the exact active option in Admin with the requested tier. Document proposed changes using a fixture. Preserve global tier amounts, shop inclusion and live pricing until separately authorised.", ["listing"]),
  task(1, "shop", "Check the product page and compatibility text",
    "Check lib/software/editorial.ts and components/Software/ShopLayout.tsx in joemore.com. Rehearse version-specific imagery, descriptions, links, compatibility and terms locally. Preserve the live sale state.", ["listing", "package"], integrated),

  task(2, "native", "Edit the authoritative source and preserve unrelated behaviour",
    "Trace the native website and renderer, shared components and customer source. Apply only the requested changes. Recheck source locks and original configuration.", site, ["fields"]),
  task(2, "media", "Prepare original media and derivative files",
    "Confirm licences, physical destinations, fit and crop. Regenerate derived images, credits, hashes, provenance and manifests. Compare untouched assignments byte for byte.", ["media"], ["model"]),
  task(2, "model", "Validate the 3D export and dependencies",
    "Use approved sources and the established export tools. Verify geometry, materials, textures, lighting and asset budgets. Re-export only affected files. Require evidence before any rebake.", ["model"], ["media"]),
  task(2, "customerImpact", "Identify customer source changes",
    "Compare the shipped website source with the changed code. Report whether a future customer build is needed. Keep customer binaries intact unless package work is explicitly in scope.", possibleDownload),
  task(2, "build", "Build and test the original and customer websites",
    "Use locked tools for each output. Verify originals and a personalisation at desktop, tablet, portrait and short landscape widths. Compare measurements to baseline and record the tested revision.", site, ["fields"]),
  task(2, "controls", "Test the loader, controls and recovery",
    "Check cold and cached loads, missing assets, context loss and keyboard retry. Test focus, gestures, scrolling, reduced motion, fullscreen preservation, offscreen pause and resume, and VR entry, exit and re-entry where supported.", site, ["fields"]),

  task(3, "promote", "Promote the tested native revision",
    "Confirm clean diff, branch protections, successful validation and expected remote ancestry. Use the repository’s established release process. Read back the remote head before import.", site, ["fields"], "live"),
  task(3, "export", "Check the mapped Orion export",
    "Build the native static tree for the correct root and compare its inventory to the helper mapping. Preserve the previous mapped build. A scratch worktree may differ from the mapped checkout.", site, ["fields"]),
  task(3, "orion", "Back up, dry-run and verify Orion",
    "Archive and verify the prior mounted tree. Stage only the tested output, review the exact host, source and deletions in deploy-site --dry-run. Confirm only that host through the supported helper. Compare every mounted file and public HTTPS response by hash.", site, ["fields"], "live"),
  task(3, "viewer", "Integrate changes without losing Viewer adaptations",
    "Compare imported revisions, source receipts, overlays, route prefixes and asset resolvers. Keep the mounted site, original content and preview flows working. Validate the integrated build and container.", integrated),
  task(3, "assets", "Compare the permanent inventory and prepare changed assets",
    "If permanent bytes changed, prepare a fresh immutable prefix. Compare paths, SHA-256, sizes, MIME and model-relative dependencies. Validate LOCAL and isolated CDN modes, including missing assets. Keep existing pins when unchanged.", ["media", "model"], ["interaction", "fields"]),
  task(3, "publishAssets", "Verify permanent assets before adopting a pin",
    "Only for a changed inventory, publish new objects with create-only guards. Never overwrite immutable assets. Verify canonical HTTPS bytes, cache headers and browser CORS. Adopt the real verified receipt only after success and rerun release checks.", ["media", "model"], ["interaction", "fields"], "live"),
  task(3, "receiver", "Check receiver, template and historical playback",
    "Trace field events, validation, omission, null and empty values. Keep issued templates readable. Exercise the receiver, expiry, prior links and ZIP replay for supported editions.", ["media", "fields"], ["website", "model", "interaction"]),
  task(3, "deployViewer", "Confirm live Viewer and receiver adoption",
    "Promote only after validation and any required asset verification. Match served files to the production build. Check the Hub, mounted route, health, preview preflight and retained fixtures before Studio.", integrated, [], "live"),

  task(4, "templates", "Synchronise originals and active templates",
    "Update the Viewer catalogue first, preserve prior revisions and sync Studio from the reviewed Viewer tree. Match field IDs, measured order, types, event mapping, defaults, fit and constraints.", ["media", "fields"], ["interaction", "model"]),
  task(4, "edits", "Exercise Original, Custom, Cleared and Reset",
    "An untouched scene, individual restoration of all edits and full Reset must open the ordinary Viewer directly with zero ZIPs, uploads, preview records, files or stored bytes. Check single and sparse edits.", ["media", "fields"], ["interaction", "model", "website"]),
  task(4, "share", "Replay an edited share and the Studio content ZIP",
    "Use a disposable receiver and storage. Open a real temporary personalised share in a fresh profile. Verify replacements, expiry and ZIP replay against the intended template. Keep customer source archives separate.", ["media", "fields"], ["interaction", "model"]),
  task(4, "captures", "Review the legacy thumbnail and both catalogue views",
    "If imagery changed, refresh the thumbnail and capture a settled 3D hero without UI plus a distinct website viewport. Generate six sRGB WebPs at 480 × 270, 960 × 540 and 1600 × 900. Record provenance and hashes.", ["media", "model"], ["website", "interaction", "fields", "catalogue"]),
  task(4, "catalogue", "Check Studio on desktop and mobile",
    "Review descriptions, field counts, accessible names, card crops and retry. Check unaffected scenes against baseline. Description-only edits can stay in the public website repository.", ["media", "fields", "catalogue"], ["website", "model", "interaction"]),
  task(4, "deployStudio", "Verify the deployed Studio edition",
    "Promote the validated public website after its dependencies. Compare actual served scripts, thumbnails, catalogue images and editor defaults. Recheck ordinary direct opening and restoration.", ["media", "fields", "catalogue"], ["website", "model", "interaction"], "live"),

  task(5, "version", "Review release history and choose an unused version",
    "Open the existing product and inspect drafts, channels and current stable. Confirm the exact customer deliverables, compatibility and target version. Never replace published bytes.", download),
  task(5, "package", "Build the customer package and guides",
    "Use the scene’s actual package source. Include required project files, assets, dependencies, setup, hosting, personalisation, compatibility, licences and credits. Exclude secrets, caches, temporary files and unnecessary originals.", download),
  task(5, "extract", "Test an independent extraction of the exact ZIP",
    "Check file paths, CRC and manifests before installation. Extract to a fresh directory. Follow customer instructions, build source where supplied and serve independently. Test originals and a replacement. Record filename, version, bytes and SHA-256.", download),
  task(5, "description", "Rehearse the updated product page",
    "Check the forthcoming version with a private fixture against the extracted contents. Verify installation, compatibility, pricing display, artwork, links and purchase availability. Keep current product and checkout settings untouched.", download),
  task(5, "draft", "Save a private draft with the tested Primary ZIP",
    "Use Add release in Admin for the correct product. Enter version, channel, release notes, compatibility and source reference. Attach the exact tested ZIP, select exactly one Primary and choose Save draft. Reopen and confirm all required files are Verified.", download, [], "draft"),
  task(5, "download", "Compare the Admin Test download",
    "Compare the returned filename, byte length, SHA-256 and binary contents with the tested archive. Recheck private status, stable version and public product page. Report remaining distribution approvals and stop.", download, [], "draft"),

  task(6, "approval", "Obtain explicit commercial approval",
    "Confirm distribution clearance, third-party and customer licences, description, compatibility, price tier, imagery and demo links. Record owner approval for this exact release. A verified private ZIP alone gives no clearance.", download, [...possibleDownload, "listing"], "owner"),
  task(6, "publish", "Publish and select the stable version separately",
    "Only with separate owner instructions, use Publish on the approved release in Admin. Publication does not automatically make it current. Use Make current stable only when specifically authorised.", download, possibleDownload, "owner"),
  task(6, "delivery", "Verify the shop and customer delivery",
    "Confirm the external listing, sale status and authorised delivery journey. Record release details, verification evidence and rollback instructions. Preserve purchases and entitlements.", download, [...possibleDownload, "listing"], "owner"),
];

export type Relevance = "Required" | "Review if affected" | "Not required";
export type Check = Rule & { relevance: Relevance };

export function checklist(changes: Change[], sceneId?: string, scope?: Scope): Check[] {
  const selected = new Set(changes);
  // A requested draft includes a customer build for product changes, never for pricing or catalogue alone.
  if (scope === "draft" && integrated.some(c => selected.has(c))) selected.add("package");
  return rules.map(rule => {
    let required = rule.required;
    let review = rule.review;
    if (sceneId === "gallery-of-you" && (rule.id === "assets" || rule.id === "publishAssets")) {
      required = ["model"];
      review = [...review, "media"];
    }
    if (rule.id === "model" && ["scary-corridor", "neon-arcade", "rocket-launch"].includes(sceneId ?? "")) {
      required = [...required, "media"];
    }
    const relevance = required.some(c => selected.has(c)) ? "Required"
      : review.some(c => selected.has(c)) ? "Review if affected" : "Not required";
    return { ...rule, relevance };
  });
}

export function withinScope(check: Check, scope: Scope) {
  if (scope === "live" && check.stage === 5) return false;
  return check.gate === "local" || (check.gate === "live" && scope !== "local")
    || (check.gate === "draft" && scope === "draft");
}

export const versions = [
  "Record the native Git commit, native website version and shared Viewer Git commit separately. Styling can change both commits while the immutable CDN asset release ID stays fixed.",
  "A new original collection may need a new asset ID and Studio template revision while the scene content version stays compatible. Preserve the portable format contract independently.",
  "Choose the customer software release version from product history. Admin current stable is a separate selection. A draft flag says nothing about its version, verification or distribution approval.",
];

export const rollback = [
  "Record known-good revisions, deployed images, software versions, templates and asset pins before starting. Compare externally served bytes and behaviour with the tested build even after CI passes.",
  "Revert Studio defaults and related listing changes first through the established repository process. Keep the receiver compatible with all issued shares. Preserve historical templates and immutable assets, then revert affected Viewer and native changes through reviewed commits.",
  "For Orion, verify the previous archive against its mounted hashes in a fresh directory. Preserve the current tree, stage only the verified backup and repeat the exact-host dry run, mount and HTTPS checks.",
  "For an authorised software recovery, select a previously approved published stable through Admin’s Make current stable action. Recheck shop and delivery. Leave purchases, orders and customer entitlements alone.",
];
