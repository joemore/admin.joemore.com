import type { AdminMembership, AdminRole } from "../supabase/database.types";

export type AdminIdentity = {
  userId: string;
  email: string;
  role: AdminRole;
  createdAt: string;
  mfaEnabled: boolean;
};
export type AccessState =
  | { status: "admin"; admin: AdminIdentity }
  | { status: "mfa"; factors: { id: string; label: string }[] }
  | { status: "signed-out" }
  | { status: "configuration" }
  | { status: "denied" }
  | { status: "unavailable" };

type VerifiedUser = {
  id: string;
  email?: string;
  is_anonymous?: boolean;
  aal: string;
  factors: { id: string; factor_type: string; friendly_name?: string }[];
};
type Result<T> = { data: T; error: unknown };
export type AccessDependencies = {
  hasCloudflareAccess: () => Promise<boolean>;
  getVerifiedUser: () => Promise<Result<VerifiedUser | null>>;
  getMembership: (userId: string) => Promise<Result<AdminMembership | null>>;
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
    if (user.is_anonymous || !await dependencies.hasCloudflareAccess()) return { status: "denied" };

    if (user.aal !== "aal2" && user.factors.length) {
      const factors = user.factors.filter(f => f.factor_type === "totp")
        .map(f => ({ id: f.id, label: f.friendly_name || "Authenticator" }));
      return { status: "mfa", factors };
    }

    const membership = await dependencies.getMembership(user.id);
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
    return {
      status: "admin",
      admin: {
        userId: user.id,
        email: user.email ?? "Administrator",
        role: row.role,
        createdAt: row.created_at,
        mfaEnabled: user.factors.length > 0,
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
