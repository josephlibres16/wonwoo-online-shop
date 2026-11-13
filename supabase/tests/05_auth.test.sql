-- Sign-up trigger: role is never taken from metadata; mobile and consent are stored.
begin;
\ir fixtures/setup.psql
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data, raw_app_meta_data)
values
  ('00000000-0000-4000-8000-0000000000a1', 'full-' || :'run' || '@test.local', 'authenticated', 'authenticated',
   '{"full_name":"  Maria Clara  ","mobile":"09171234567","consent":true,"role":"owner"}',
   '{"role":"owner"}'),
  ('00000000-0000-4000-8000-0000000000a2', 'noconsent-' || :'run' || '@test.local', 'authenticated', 'authenticated',
   '{"full_name":"Jose","consent":"yes"}', '{}'),
  ('00000000-0000-4000-8000-0000000000a3', 'bare-' || :'run' || '@test.local', 'authenticated', 'authenticated',
   null, '{}');

select is((select role::text from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), 'customer',
  'role in user or app metadata never makes an owner');
select is((select full_name from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), 'Maria Clara',
  'full name is stored, trimmed');
select is((select mobile from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), '09171234567',
  'mobile is stored');
select ok((select consent_at is not null from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'),
  'consent: true sets consent_at');
select ok((select consent_at is null from public.profiles where id = '00000000-0000-4000-8000-0000000000a2'),
  'a consent value that is not literally true is not consent');
select ok((select consent_at is null and mobile is null and full_name is null
             from public.profiles where id = '00000000-0000-4000-8000-0000000000a3'),
  'sign-up without metadata still creates a bare customer profile');

select * from finish();
rollback;
