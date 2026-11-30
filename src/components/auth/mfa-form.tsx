"use client";

import Image from "next/image";
import Link from "next/link";
import { useActionState } from "react";
import { enrollAuthenticator, verifyAuthenticator } from "@/app/mfa/actions";
import type { EnrollmentResult, ChallengeResult } from "@/lib/auth/mfa";

export function MfaForm({ pinnedFactorId, verifiedTotp }: {
  pinnedFactorId: string | null;
  verifiedTotp: { id: string; label: string }[];
}) {
  const [setup, enroll, enrolling] = useActionState<EnrollmentResult, FormData>(enrollAuthenticator, {});
  const [proof, verify, verifying] = useActionState<ChallengeResult, FormData>(verifyAuthenticator, {});
  const factors = pinnedFactorId ? verifiedTotp.filter(f => f.id === pinnedFactorId) : verifiedTotp;
  const factorId = setup.factorId || (factors.length === 1 ? factors[0].id : undefined);

  if (proof.confirmedId) return (
    <div className="configuration-notice">
      <p>Authenticator verified. Give this factor ID to the workspace operator through your agreed channel.</p>
      <code>{proof.confirmedId}</code>
      <p>Once the operator approves it, open the workspace.</p>
      <Link className="text-link" href="/dashboard">Open workspace</Link>
    </div>
  );

  return (
    <>
      {!pinnedFactorId && !factors.length && !setup.factorId && (
        <form action={enroll} className="login-form">
          <p>Set up the authenticator on a device you control.</p>
          <button className="button button-primary" disabled={enrolling}>Set up authenticator</button>
          {setup.error && <p className="form-alert" role="alert">{setup.error}</p>}
        </form>
      )}
      {setup.qrCode && (
        <div className="configuration-notice">
          <p>Scan this QR code in your authenticator app. Keep the QR code private.</p>
          <Image src={setup.qrCode} unoptimized alt="Scan to add Joemore Admin" width={192} height={192} />
        </div>
      )}
      {pinnedFactorId && !factors.length && <p className="form-alert">Your approved authenticator is unavailable. Contact the workspace operator for recovery.</p>}
      {(factorId || factors.length > 0) && (
        <form className="login-form" action={verify}>
          {factorId ? <input type="hidden" name="factorId" value={factorId} /> : (
            <label>Authenticator
              <select name="factorId" required>{factors.map(f => <option value={f.id} key={f.id}>{f.label} ({f.id.slice(-6)})</option>)}</select>
            </label>
          )}
          <div className="field-group">
            <label htmlFor="code">Six-digit authenticator code</label>
            <div className="input-wrap">
              <input id="code" name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required />
            </div>
          </div>
          <button className="button button-primary" disabled={verifying}>Verify code</button>
          {proof.error && <p className="form-alert" role="alert">{proof.error}</p>}
        </form>
      )}
    </>
  );
}
