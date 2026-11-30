-- SEC-003. Run after mapped administrator scans QR and verifies a code on the
-- protected Admin canary. Confirm the exact factor UUID in the enrollment UI
-- with the operator through an independent channel. Never auto-select the
-- newest factor or substitute another verified factor. No secret seed needed.
begin;
do $pin$
declare target uuid:='<EXISTING_AUTH_USER_UUID>'; factor uuid:='<VERIFIED_TOTP_FACTOR_UUID>';
begin
  if not exists(select from auth.mfa_factors where id=factor and user_id=target and status::text='verified'
    and factor_type::text='totp') then raise exception 'The supplied verified TOTP factor does not belong to this user'; end if;
  update private.admin_access_bindings set pinned_factor_id=factor where user_id=target and pinned_factor_id is null;
  if not found then raise exception 'Expected an existing, unpinned binding'; end if;
end;
$pin$;
commit;
