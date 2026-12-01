"use client";

import { useActionState, useRef } from "react";
import { verifyAuthenticator } from "@/app/mfa/actions";

export function MfaForm({ factors }: { factors: { id: string; label: string }[] }) {
  const inFlight = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [error, verify, pending] = useActionState(async (previous: string, form: FormData) => {
    try {
      const message = await verifyAuthenticator(previous, form);
      if (input.current) {
        input.current.value = "";
        input.current.focus();
      }
      return message;
    } finally {
      inFlight.current = false;
    }
  }, "");

  if (!factors.length) return <p className="form-alert">This account requires another verification method. Contact your workspace operator.</p>;

  function submitIfComplete(field: HTMLInputElement) {
    if (!inFlight.current && /^[0-9]{6}$/.test(field.value)) field.form?.requestSubmit();
  }

  return <form className="login-form" action={verify} aria-busy={pending} onSubmit={event => {
    if (inFlight.current) event.preventDefault();
    inFlight.current = true;
  }}>
    {factors.length === 1 ? <input type="hidden" name="factorId" value={factors[0].id} /> :
      <label>Authenticator
        <select name="factorId" disabled={pending}>{factors.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
      </label>}
    <div className="field-group">
      <label htmlFor="code">Six-digit authenticator code</label>
      <div className="input-wrap">
        <input ref={input} id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} required readOnly={pending} aria-describedby={error ? "code-error" : undefined}
          onChange={event => submitIfComplete(event.currentTarget)}
          onPaste={event => {
            const code = event.clipboardData.getData("text").replace(/[\s-]/g, "");
            if (!/^[0-9]{6}$/.test(code)) {
              if (!/^[0-9]+$/.test(code) || code.length > 6) event.preventDefault();
              return;
            }
            event.preventDefault();
            event.currentTarget.value = code;
            submitIfComplete(event.currentTarget);
          }} />
      </div>
    </div>
    {error && <p id="code-error" className="form-alert" role="alert">{error}</p>}
    <button type="submit" disabled={pending} className="button button-primary">{pending ? "Verifying…" : "Verify code"}</button>
  </form>;
}
