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

-- Direct calls to the Auth API skip the form's validation: the database validates too ------------
insert into auth.users (id, email, aud, role, raw_user_meta_data, raw_app_meta_data)
values
  ('00000000-0000-4000-8000-0000000000b1', 'badmobile-' || :'run' || '@test.local', 'authenticated', 'authenticated',
   jsonb_build_object('full_name', repeat('x', 5000), 'mobile', '+1 555 0100; drop table', 'consent', true), '{}'),
  ('00000000-0000-4000-8000-0000000000b2', 'okmobile-' || :'run' || '@test.local', 'authenticated', 'authenticated',
   '{"mobile":"09171234567"}', '{}');

select ok((select mobile is null from public.profiles where id = '00000000-0000-4000-8000-0000000000b1'),
  'a malformed mobile number is dropped, not stored');
select is((select length(full_name) from public.profiles where id = '00000000-0000-4000-8000-0000000000b1'), 100,
  'an oversized name is cut to 100 characters');
select is((select mobile from public.profiles where id = '00000000-0000-4000-8000-0000000000b2'), '09171234567',
  'a valid mobile number is kept');

-- Consent is required to check out ---------------------------------------------------------------
select pg_temp.make_catalog(:'run');
select pg_temp.add_to_cart('00000000-0000-4000-8000-0000000000a3', 'ONHAND-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', '00000000-0000-4000-8000-0000000000a3', :'run')),
  'CONSENT_REQUIRED', 'checkout is refused for an account that never agreed to the privacy policy');
select is((select count(*) from public.orders where user_id = '00000000-0000-4000-8000-0000000000a3'), 0::bigint,
  'and no order or hold was created');
update public.profiles set consent_at = now() where id = '00000000-0000-4000-8000-0000000000a3';
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', '00000000-0000-4000-8000-0000000000a3', :'run')),
  'OK', 'once consent is recorded, the same checkout goes through');

select * from finish();
rollback;
