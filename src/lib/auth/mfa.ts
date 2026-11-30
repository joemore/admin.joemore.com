/** Form controls are untrusted. Supabase also enforces ownership and the challenge. */
export function totpAttempt(factor: FormDataEntryValue | null, code: FormDataEntryValue | null, pinnedId: string | null) {
  if (typeof factor !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(factor) ||
      (pinnedId !== null && pinnedId !== factor)) return null;
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  return { factorId: factor, code };
}

export type EnrollmentResult = { error?: string; factorId?: string; qrCode?: string };
export type ChallengeResult = { error?: string; confirmedId?: string };
