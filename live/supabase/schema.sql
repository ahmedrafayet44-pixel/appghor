-- =====================================================================
-- অ্যাপঘর (AppGhor) — Supabase (Postgres) ডাটাবেস স্কিমা
-- =====================================================================
-- কীভাবে চালাবেন: Supabase Dashboard → SQL Editor → New query →
-- এই পুরো ফাইলটা পেস্ট করে Run চাপুন। একবার চালালেই সব টেবিল, নিয়ম
-- আর Storage বাকেট তৈরি হয়ে যাবে।
--
-- নকশা: টেবিলগুলো Muse Space সংস্করণের SQLite স্কিমার হুবহু Postgres
-- রূপ। সব টেবিলে Row Level Security (RLS) চালু আছে এবং কোনো public
-- policy নেই — অর্থাৎ ব্রাউজার/বাইরের কেউ সরাসরি ডাটাবেস পড়তে বা
-- লিখতে পারবে না। একমাত্র Vercel API, service role key দিয়ে, সব
-- কাজ করে এবং প্রতিটি অনুরোধে লগইন/অনুমতি নিজে যাচাই করে।
-- =====================================================================

-- ---------- developers: Developer অ্যাকাউন্ট ----------
create table if not exists public.developers (
  id            bigint generated always as identity primary key,
  name          text not null,
  email         text not null unique,
  password_hash text not null,
  created_at    timestamptz not null default now()
);

-- ---------- sessions: Developer ও Admin লগইন সেশন ----------
create table if not exists public.sessions (
  token        text primary key,
  developer_id bigint references public.developers (id) on delete cascade,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists sessions_developer_idx
  on public.sessions (developer_id);

-- ---------- settings: key/value (Admin passcode-এর হ্যাশ থাকে এখানে) ----------
create table if not exists public.settings (
  key   text primary key,
  value text not null
);

-- ---------- apps: জমা দেওয়া অ্যাপ; status ঠিক করে স্টোরে দেখা যাবে কিনা ----------
create table if not exists public.apps (
  id            bigint generated always as identity primary key,
  developer_id  bigint not null references public.developers (id) on delete cascade,
  name          text not null,
  package_name  text not null,
  category      text not null,
  description   text not null,
  version       text not null,
  whats_new     text,
  apk_blob_key  text not null,             -- apks বাকেটের ভেতরের পাথ
  apk_file_name text not null,
  size_bytes    bigint not null,
  icon_blob_key text,                      -- images বাকেটের ভেতরের পাথ
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'hidden')),
  reject_reason text,
  featured      boolean not null default false,
  downloads     bigint not null default 0,
  rating_sum    double precision not null default 0,
  rating_count  bigint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists apps_storefront_idx
  on public.apps (status, featured desc, updated_at desc);
create index if not exists apps_developer_idx
  on public.apps (developer_id);

-- ---------- screenshots: প্রতি অ্যাপে সর্বোচ্চ ৩টি ----------
create table if not exists public.screenshots (
  id       bigint generated always as identity primary key,
  app_id   bigint not null references public.apps (id) on delete cascade,
  blob_key text not null,                  -- images বাকেটের ভেতরের পাথ
  position integer not null default 0
);
create index if not exists screenshots_app_idx
  on public.screenshots (app_id, position);

-- ---------- ratings: বেনামি ১–৫ তারকা রেটিং ----------
create table if not exists public.ratings (
  id         bigint generated always as identity primary key,
  app_id     bigint not null references public.apps (id) on delete cascade,
  stars      integer not null check (stars between 1 and 5),
  created_at timestamptz not null default now()
);
create index if not exists ratings_app_idx on public.ratings (app_id);

-- ---------- reports: ব্যবহারকারীর রিপোর্ট, Admin দেখেন ----------
create table if not exists public.reports (
  id         bigint generated always as identity primary key,
  app_id     bigint not null references public.apps (id) on delete cascade,
  reason     text not null,
  status     text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);
create index if not exists reports_open_idx
  on public.reports (status, created_at desc);

-- ---------- password_reset_requests: Developer পাসওয়ার্ড ভুলে গেলে অনুরোধ ----------
-- কোনো ইমেইল সার্ভিস নেই, তাই Developer অনুরোধ পাঠান; Admin প্যানেলে দেখে
-- নিজে নতুন পাসওয়ার্ড বসিয়ে দেন এবং Developer-কে জানিয়ে দেন।
create table if not exists public.password_reset_requests (
  id           bigint generated always as identity primary key,
  developer_id bigint not null references public.developers (id) on delete cascade,
  email        text not null,
  status       text not null default 'open',
  created_at   timestamptz not null default now()
);
create index if not exists password_reset_requests_open_idx
  on public.password_reset_requests (status, created_at desc);

-- =====================================================================
-- নিরাপত্তা: RLS চালু, কোনো policy নেই = বাইরে থেকে সরাসরি প্রবেশ বন্ধ।
-- service role key RLS পাশ কাটিয়ে যায়, তাই Vercel API সব কাজ করতে পারে।
-- =====================================================================
alter table public.developers  enable row level security;
alter table public.sessions    enable row level security;
alter table public.settings    enable row level security;
alter table public.apps        enable row level security;
alter table public.screenshots enable row level security;
alter table public.ratings     enable row level security;
alter table public.reports     enable row level security;
alter table public.password_reset_requests enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- =====================================================================
-- সাহায্যকারী ফাংশন: ডাউনলোড গোনা ও রেটিং যোগ — এক ধাপে (atomic) হয়,
-- যাতে একসাথে অনেক অনুরোধ এলেও হিসাব ভুল না হয়। শুধু service role
-- ডাকতে পারবে।
-- =====================================================================
create or replace function public.increment_downloads(p_app_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.apps
     set downloads = downloads + 1
   where id = p_app_id
     and status = 'approved';
end;
$$;

create or replace function public.add_rating(p_app_id bigint, p_stars integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ratings (app_id, stars) values (p_app_id, p_stars);
  update public.apps
     set rating_sum   = rating_sum + p_stars,
         rating_count = rating_count + 1
   where id = p_app_id
     and status = 'approved';
end;
$$;

revoke execute on function public.increment_downloads(bigint) from public, anon, authenticated;
revoke execute on function public.add_rating(bigint, integer) from public, anon, authenticated;
grant execute on function public.increment_downloads(bigint) to service_role;
grant execute on function public.add_rating(bigint, integer) to service_role;

-- =====================================================================
-- Storage বাকেট:
--   apks   — APK ফাইল (public read, সর্বোচ্চ 25 MB)
--   images — আইকন ও স্ক্রিনশট (public read, সর্বোচ্চ 3 MB)
-- Public বাকেটের ফাইল public URL-এ যে কেউ পড়তে পারে (ডাউনলোডের জন্য
-- এটাই দরকার), কিন্তু আপলোড/মোছা কোনো policy ছাড়া বাইরে থেকে করা যায়
-- না — শুধু service role আর API-র দেওয়া signed upload URL দিয়ে হয়।
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit)
values
  ('apks',   'apks',   true, 26214400),
  ('images', 'images', true, 3145728)
on conflict (id) do nothing;

-- শেষ। এবার DEPLOY.md-এর পরের ধাপে যান (Vercel-এ Import)।
