-- Read-only installation checks. Expect true for every column.
select to_regprocedure('public.software_stripe_order(text,jsonb)') is not null as checkout_rpc_installed,
       to_regprocedure('public.software_exchange_test_order(text,text,text)') is not null as legacy_grants_installed,
       exists (select from pg_attribute where attrelid='software_order_private.test_order_lines'::regclass
               and attname='transaction_minor' and attgenerated='s') as sandbox_amount_recorded,
       (select bool_and(relrowsecurity) from pg_class where oid in
         ('software_order_private.stripe_attempts'::regclass,'software_order_private.stripe_events'::regclass)) as rls_enabled,
       not has_function_privilege('anon','public.software_stripe_order(text,jsonb)','execute') as anonymous_rpc_denied,
       not has_function_privilege('authenticated','public.software_stripe_order(text,jsonb)','execute') as customer_rpc_denied,
       has_function_privilege('service_role','public.software_stripe_order(text,jsonb)','execute') as server_rpc_enabled,
       not has_table_privilege('service_role','software_order_private.stripe_attempts','select') as raw_attempt_reads_denied,
       exists (select from pg_constraint where conrelid='software_order_private.stripe_attempts'::regclass
               and conname='stripe_attempts_session_id_key') as unique_session,
       exists (select from pg_constraint where conrelid='software_order_private.stripe_events'::regclass
               and contype='p') as event_deduplication;
