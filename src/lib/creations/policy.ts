import type { AccessState } from "../auth/policy";
import { MediaError } from "../media/types";
import type { CreationListResult, CreationPage, CreationRecord, CreationRow, PreviewGrant } from "./types";

export function authorizeCreation(state: AccessState, editing: boolean) {
  if (state.status === "signed-out") throw new MediaError("Sign in to view creations.", 401);
  if (state.status === "mfa") throw new MediaError("Verify your authenticator to continue.", 403);
  if (state.status === "denied") throw new MediaError("An active workspace membership is required.", 403);
  if (state.status !== "admin") throw new MediaError("Admin authentication is unavailable. Please retry.", 503);
  if (editing && state.admin.role !== "admin" && state.admin.role !== "super_admin") {
    throw new MediaError("An administrator must change the expiry.", 403);
  }
  return state;
}

export function creationId(value: string) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) {
    throw new MediaError("Invalid creation identifier.");
  }
  return value;
}

// Keep PostgreSQL's microseconds intact for keyset paging and compare-and-set.
// Do not let a timezone-less input silently acquire the server's timezone.
export function creationTimestamp(value: unknown) {
  if (typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value))) {
    throw new MediaError("Provide a date and time with an explicit timezone.");
  }
  return value;
}

export function creationCursor(params: URLSearchParams) {
  const time = params.get("beforeTime");
  const id = params.get("beforeId");
  if (time === null && id === null) return {};
  if (!time || !id) throw new MediaError("The page cursor is incomplete.");
  return { p_before_time: creationTimestamp(time), p_before_id: creationId(id) };
}

export function creationRow(row: CreationRecord): CreationRow {
  return {
    id: row.id, sceneId: row.scene_id, state: row.state, stagedAt: row.staged_at,
    publishedAt: row.published_at, expiresAt: row.expires_at,
  };
}

export function creationPage(data: CreationListResult): CreationPage {
  const rows = data.rows.map(creationRow);
  const last = rows.at(-1);
  return {
    rows,
    nextCursor: data.has_more && last ? { beforeTime: last.stagedAt, beforeId: last.id } : null,
    serverNow: data.server_now,
    summary: {
      activeCreations: data.summary.active_creations,
      trackedCreations: data.summary.tracked_creations,
      maxCreations: data.summary.creation_limit,
      reservedBytes: data.summary.reserved_delivery_bytes,
      maxBytes: data.summary.delivery_byte_limit,
    },
  };
}

export function viewerOrigin(configured = process.env.PREVIEW_PUBLIC_BASE_URL) {
  try {
    const url = new URL(configured?.trim() || "https://3d-scenes.joemore.com");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch {
    throw new MediaError("The Viewer address is misconfigured.", 503);
  }
}

export function previewUrl(origin: string, grant: PreviewGrant) {
  const url = new URL("/", origin);
  if (typeof grant.token === "string" && /^[a-z0-9]{16}$/.test(grant.token)) {
    url.searchParams.set("c", grant.token);
  } else if (typeof grant.token === "string" && /^[a-f0-9]{64}$/.test(grant.token) &&
      typeof grant.scene_id === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(grant.scene_id) &&
      typeof grant.template_revision === "string" && /^v[0-9]+\.[0-9]+\.[0-9]+-[a-f0-9]{12}$/.test(grant.template_revision)) {
    // Schema 06 issues a long token for the revision-pinned scene entry point.
    url.pathname = "/" + grant.scene_id + "/";
    url.searchParams.set("preview", grant.token);
    url.searchParams.set("scene-release", grant.template_revision);
  } else {
    throw new MediaError("Viewer could not open this creation.", 503);
  }
  return url.href;
}

export function creationDatabaseError(code: string): never {
  switch (code) {
    case "42501": throw new MediaError("You do not have access to this operation.", 403);
    case "P0002": throw new MediaError("This creation has been removed. Refresh the list.", 404);
    case "40001": throw new MediaError("Another operator changed the deadline. Refresh the list before editing.", 409);
    case "55000": throw new MediaError("This creation is no longer published and live. Refresh the list.", 409);
    case "22023":
    case "22007":
    case "22008": throw new MediaError("The supplied creation date or page cursor is invalid.");
    case "PGRST202": throw new MediaError("The Creations database migration is required before this dashboard can load.", 503);
    default: throw new MediaError("The creations database is unavailable. Please retry.", 503);
  }
}
