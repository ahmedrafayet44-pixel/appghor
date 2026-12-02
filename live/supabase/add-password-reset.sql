-- =====================================================================
-- অ্যাপঘর (AppGhor) — শুধু পাসওয়ার্ড-রিসেট টেবিল যোগ করার SQL
-- =====================================================================
-- কীভাবে চালাবেন: Supabase Dashboard → SQL Editor → New query →
-- এই পুরো ফাইলটা পেস্ট করে Run চাপুন। শুধু একবার চালালেই হবে।
-- (schema.sql পুরোটা আবার চালানোর দরকার নেই — এই ফাইলটা শুধু নতুন
-- password_reset_requests টেবিলটা যোগ করে, বাকি কিছু বদলায় না।
-- বারবার চালালেও কোনো ক্ষতি হবে না।)
-- =====================================================================

-- ---------- password_reset_requests: Developer পাসওয়ার্ড ভুলে গেলে অনুরোধ ----------
create table if not exists public.password_reset_requests (
  id           bigint generated always as identity primary key,
  developer_id bigint not null references public.developers (id) on delete cascade,
  email        text not null,
  status       text not null default 'open',
  created_at   timestamptz not null default now()
);
create index if not exists password_reset_requests_open_idx
  on public.password_reset_requests (status, created_at desc);

-- নিরাপত্তা: বাকি টেবিলের মতোই RLS চালু, কোনো public policy নেই —
-- শুধু Vercel API (service role) পড়তে/লিখতে পারবে।
alter table public.password_reset_requests enable row level security;

revoke all on public.password_reset_requests from anon, authenticated;
grant select, insert, update, delete on public.password_reset_requests to service_role;
grant usage, select on all sequences in schema public to service_role;

-- শেষ। এবার স্টোরে গিয়ে Developer লগইন ফর্মে "পাসওয়ার্ড ভুলে গেছি?"
-- দিয়ে পরীক্ষা করে দেখুন।
