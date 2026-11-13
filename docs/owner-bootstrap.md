# Creating the first owner

Everyone who signs up is a **customer**; nothing in the app can promote an account (the sign-up trigger ignores any role in the request, and `profiles` has no update policy for browser roles). The first owner is set by hand in SQL. After that, the owner invites staff from the admin panel (phase 9).

## Local development

`supabase/seed.sql` already creates three logins, all with password `password123`:

| Email                  | Role     |
| ---------------------- | -------- |
| `owner@wonwoo.test`    | owner    |
| `staff@wonwoo.test`    | staff    |
| `customer@wonwoo.test` | customer |

Verification and reset emails never leave your machine; open Mailpit at http://127.0.0.1:54324.

## Production (or any real project)

1. Open the shop's sign-up page and create the owner's account with their real email. Open the verification link in the email.
2. In the Supabase dashboard, open **SQL editor** and run (with the owner's email):

   ```sql
   update public.profiles
      set role = 'owner'
    where email = 'owner@example.com'
      and role = 'customer';
   ```

   It should report `1 row`. If it reports `0 rows`, the email does not match a verified profile.

3. Sign out and back in on the site. `/admin` now opens. (The API reads the role from the database on every request, so no new token is needed; signing in again just refreshes what the page shows.)
4. Check the audit log: the change is recorded for the owner under `audit_log` (entity `profiles`).

## Taking a role away

```sql
update public.profiles set role = 'customer' where email = 'former.staff@example.com';
```

The person loses access on their next request, even with a valid login. To lock someone out completely, set `is_blocked = true` instead: they can still log in and see their orders, but cannot check out, upload, or open `/admin`.
