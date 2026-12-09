-- Read-only. Each check should return true.
select exists(select from pg_proc where oid=to_regprocedure('public.software_order_activity(text)')
       and provolatile='s' and not prosecdef) as read_only_invoker_installed,
       exists(select from pg_proc where oid=to_regprocedure('software_order_private.order_activity(text)')
       and provolatile='s' and prosecdef) as private_reader_installed,
       not has_function_privilege('anon','public.software_order_activity(text)','execute') as anonymous_rpc_denied,
       not has_function_privilege('authenticated','public.software_order_activity(text)','execute') as customer_rpc_denied,
       has_function_privilege('service_role','public.software_order_activity(text)','execute') as server_rpc_enabled,
       to_regclass('software_order_private.stripe_unpaid_mode_created_idx') is not null as mode_index_installed;
