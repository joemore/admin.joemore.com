import type { AdminActor, AdminSessionContext, AdminRole } from "../supabase/database.types";

export type AdminIdentity = {
  userId: string;
  email: string;
  role: AdminRole;
  createdAt: string;
};
export type AccessState =
  | { status: "admin"; admin: AdminIdentity; actor: AdminActor }
  | { status: "mfa"; pinnedFactorId: string | null; verifiedTotp: { id: string; label: string }[] }
  | { status: "signed-out" }
  | { status: "configuration" }
  | { status: "denied" }
  | { status: "unavailable" };

export type VerifiedUser = {
  id: string;
  email?: string;
  is_anonymous?: boolean;
  sessionId: string;
  aal: string;
  verifiedTotp: { id: string; label: string }[];
};
type Result<T> = { data: T; error: unknown };
export type AccessDependencies = {
  getVerifiedUser: () => Promise<Result<VerifiedUser | null>>;
  getAccessSubject: () => Promise<string | null>;
  getContext: (actor: AdminActor) => Promise<Result<AdminSessionContext | null>>;
};

/** Distinguish an absent/expired session from an upstream outage. */
export function isMissingSession(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const authError = error as { name?: string; code?: string };
  return (
    authError.name === "AuthSessionMissingError" ||
    [
      "session_not_found",
      "session_expired",
      "refresh_token_not_found",
      "refresh_token_already_used",
      "bad_jwt",
      "invalid_jwt",
      "user_not_found",
      "user_banned",
    ].includes(authError.code ?? "")
  );
}

/** Shared decision path for pages/actions. No email or metadata can confer access. */
export async function resolveAccess(
  dependencies: AccessDependencies,
): Promise<AccessState> {
  try {
    const userResult = await dependencies.getVerifiedUser();
    if (userResult.error) {
      return {
        status: isMissingSession(userResult.error)
          ? "signed-out"
          : "unavailable",
      };
    }
    const user = userResult.data;
    if (!user) return { status: "signed-out" };
    if (user.is_anonymous || !user.sessionId || !["aal1", "aal2"].includes(user.aal)) return { status: "denied" };

    const subject = await dependencies.getAccessSubject();
    if (!subject) return { status: "denied" };
    const actor = { p_user_id: user.id, p_session_id: user.sessionId, p_access_subject: subject };

    const membership = await dependencies.getContext(actor);
    if (membership.error) return { status: "unavailable" };
    const row = membership.data;
    if (
      !row ||
      row.user_id !== user.id ||
      row.is_active !== true ||
      !["super_admin", "admin", "editor"].includes(row.role)
    ) {
      return { status: "denied" };
    }
    if (user.aal !== "aal2" || !row.pinned_factor_id || row.verified_session_factor !== true) {
      return { status: "mfa", pinnedFactorId: row.pinned_factor_id, verifiedTotp: user.verifiedTotp };
    }
    return {
      status: "admin",
      actor,
      admin: {
        userId: user.id,
        email: user.email ?? "Administrator",
        role: row.role,
        createdAt: row.created_at,
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}

export function accessRedirect(state: AccessState): string | null {
  switch (state.status) {
    case "admin":
      return null;
    case "mfa":
      return "/mfa";
    case "denied":
      return "/access-denied";
    case "unavailable":
      return "/connection-error";
    default:
      return "/login";
  }
}
