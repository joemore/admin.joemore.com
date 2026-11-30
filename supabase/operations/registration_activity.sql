-- SEC-001. Read-only totals for the whole available exposure window.
-- Run in the protected Studio SQL Editor. Contains no user identifiers.
begin read only;
select date_trunc('month', created_at at time zone 'UTC')::date as month_utc,
       count(*) as accounts_created,
       count(email_confirmed_at) as email_confirmed,
       count(*) filter (where is_anonymous) as anonymous_accounts
from auth.users
group by 1
order by 1;
commit;
