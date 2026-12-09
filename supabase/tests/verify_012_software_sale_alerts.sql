-- Read-only. Each check should return true.
select exists(select from pg_trigger where tgname='queue_live_sale_alert' and tgenabled='O'
       and tgrelid='software_order_private.test_orders'::regclass) as live_receipt_trigger_enabled,
       exists(select from pg_class where oid='software_order_private.sale_alerts'::regclass and relrowsecurity) as rls_enabled,
       not exists(select from unnest(array['anon','authenticated','service_role']) as role_name
                  where has_table_privilege(role_name,'software_order_private.sale_alerts','select,insert,update,delete')) as raw_alert_access_denied,
       not exists(select from unnest(array['anon','authenticated']) as role_name
                  where has_function_privilege(role_name,'software_order_private.sale_alert(jsonb)','execute') or
                        has_function_privilege(role_name,'public.software_stripe_order(text,jsonb)','execute')) as customer_rpc_denied,
       has_function_privilege('service_role','public.software_stripe_order(text,jsonb)','execute') and
       has_function_privilege('service_role','software_order_private.sale_alert(jsonb)','execute') as server_rpc_enabled;
