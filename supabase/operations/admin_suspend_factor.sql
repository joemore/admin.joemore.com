-- SEC-003 lost-factor recovery. A trusted operator first confirms the human
-- out-of-band. Clear only the matching old pin. New requests now fail the Admin
-- boundary; the Access mapping and Auth UUID remain unchanged. Revoke current
-- Auth sessions, remove the lost GoTrue factor using the supported Auth Admin
-- API / Studio workflow, then re-enrol via the guarded UI and run admin_pin_factor.sql.
-- The original factor never needs to be disclosed. Do not share the service key.
begin;
do $suspend$
declare target uuid:='<EXISTING_AUTH_USER_UUID>'; old_factor uuid:='<LOST_FACTOR_UUID>';
begin
  update private.admin_access_bindings set pinned_factor_id=null
    where user_id=target and pinned_factor_id=old_factor;
  if not found then raise exception 'Original factor or user does not match'; end if;
end;
$suspend$;
commit;
