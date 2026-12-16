import { categories, checklist, rollback, scopes, stages, versions, withinScope } from "./checklist";
import { commandReference, destinations, productFacts, sceneFor, websites, type Product } from "./reference";
import type { Registry } from "./registry";
import type { Change, Command, Scope } from "./types";

export const missingScene = "No verified scene entry. Confirm the stable ID, native and customer sources, release branch, commands, Viewer integration, asset pin, Orion mapping and packaging workflow before proceeding. Never substitute another scene.";

const commandChecks: Record<Command["purpose"], string> = {
  native: "build", media: "media", model: "model", viewer: "viewer", assets: "assets",
  receipt: "publishAssets", templates: "templates", studio: "catalogue", catalogue: "captures", package: "package", orion: "orion",
};

export function meaningfulRequest(request: string) {
  return (request.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 8;
}

export async function copyPrompt(prompt: string, clipboard?: Pick<Clipboard, "writeText">) {
  if (!prompt || !clipboard) return false;
  try {
    await clipboard.writeText(prompt);
    return true;
  } catch {
    return false;
  }
}

export type Job = { changes: Change[]; scope: Scope; request: string };

export function buildPrompt(registry: Registry, product: Product, job: Job) {
  const { changes, scope, request } = job;
  const selected = categories.filter(c => changes.includes(c.id));
  if (!websites([product]).length || !meaningfulRequest(request) || !selected.length) return "";
  const scene = sceneFor(registry, product);
  const checks = checklist(changes, scene?.id, scope).filter(c => withinScope(c, scope) && c.relevance !== "Not required");
  const required = (id: string) => checks.some(c => c.id === id && c.relevance === "Required");
  const listingOnly = changes.every(c => c === "listing");
  const siteWork = required("viewer") || required("package");
  const boundary = listingOnly ? scopes.local.boundary
    : scope === "draft" && !required("draft") ? "Only the affected live Studio catalogue update is requested. Leave Admin and all software releases untouched."
    : scopes[scope].boundary;
  const lines: string[] = [];
  const section = (title: string, items: string[]) => {
    if (items.length) lines.push("", "## " + title, "", ...items.map(value => "- " + value));
  };

  lines.push("# " + product.title + " · " + scopes[scope].title,
    "", "Stable scene ID • " + (product.studio_scene_id || "missing — verify before acting"),
    "", "Changes • " + selected.map(c => c.title).join(" / "),
    "", "## Requested change", "", ...request.trim().split("\n").map(line => "> " + line));
  section("Authorisation limits", [
    "These limits override the request, examples and any broader repository instructions. " + boundary,
    "Never use Publish or Make current stable. Do not change pricing, checkout, Stripe, orders, purchases or customer entitlements. Do not place orders or send customer emails. Any commercial release requires separate explicit owner instructions.",
    "Implement only the requested change within these limits. Confirm actual dependencies before work. For review items, act only if affected and authorised. Keep unrelated files, services, scene behaviour, licences and historical evidence intact.",
    ...(scope === "live" && changes.includes("package") ? ["Report requested download changes for a separate package job. Do not stage or upload customer software under this scope."] : []),
    ...(listingOnly ? ["Pricing and listing review only. Use the existing product configuration in Admin and a local fixture. Do not save live changes, rebuild websites or packages, or promote anything."] : []),
    ...(!scene ? [missingScene] : []),
  ]);
  section("Product and working directories", [
    "Catalogue snapshot • " + productFacts(product).join(" · ") + ". Reopen the product to verify release details and approval status.",
    ...destinations(registry, scene, product).map(d => d.label + " — " + d.value),
  ]);
  section("Source checks", [
    "Reference reviewed " + registry.reviewed + ". Inspect the latest actual source, runbooks, deployment structure and remote branch heads first. Local checkouts can lag. Use fresh worktrees and output directories. Never bypass validation, source locks, branch protections or release gates.",
    "Read the public Scene Standards and lib/studio-tool/README.md in joemore.com. See docs/scene-standards/original-content-and-studio-readiness.md and docs/scene-standards/evidence/task-09/release-matrix.md for context. Treat dated examples as history.",
    ...(siteWork ? versions : []),
  ]);
  if (scene) {
    if (siteWork) {
      section(scene.name + " sources and acceptance", [...scene.sources, ...scene.checks, ...(scene.exceptions ?? [])]);
      if (required("viewer")) section("Integration and compatibility", scene.viewer);
    }
    if (!siteWork && changes.includes("catalogue")) section("Capture checks for " + scene.name, scene.checks);
    if (required("package")) section("Customer deliverable", scene.packaging);
    const commands = commandReference(registry, scene).filter(c =>
      required(commandChecks[c.purpose]) || (c.purpose === "catalogue" && changes.includes("catalogue")));
    if (commands.length) {
      section("Command references by working directory", [
        "Use these as references after checking prerequisites and scope. Substitute the corresponding isolated worktrees, set path variables to verified inputs and fresh outputs, and check port availability. Check each command separately and follow the checklist order.",
        ...commands.map(c => "`" + c.cwd + "` → `" + c.command + "`" + (c.note ? " • " + c.note : "")),
      ]);
    }
  }
  for (const [index, title] of stages.entries()) {
    const tasks = checks.filter(c => c.stage === index + 1);
    section("0" + (index + 1) + " · " + title, tasks.map(c => "**" + c.relevance + "** — " + c.title + ". " + c.detail));
  }
  if (checks.some(c => c.gate === "live")) {
    section("Production verification and rollback plan", [
      "Release only affected destinations through their validated workflows. Prepare rollback before promotion. Pause on a failed gate or unexpected target. Keep old versions usable.",
      ...rollback.slice(0, 2),
      ...(required("orion") ? [rollback[2]] : []),
    ]);
  }
  section("Return to the owner", [
    "Provide local review URLs, screenshots, changed files, branches and revisions, commands, test results, measurements and remaining gaps. Distinguish real devices from emulation and verified results from assumptions.",
    "For each affected destination supply independent evidence, the prior state and recovery steps. Record any differences discovered in the release process so the Admin guide can be improved. Exclude secrets, signed links and personal data.",
    ...(scope === "draft" && required("draft") ? ["Report draft ID, version, Primary filename, bytes, SHA-256 and Test download comparison. State outstanding rights and commercial approvals. Keep the draft private."] : []),
  ]);
  return lines.join("\n");
}
