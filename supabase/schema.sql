-- Enable necessary extensions
create extension if not exists "uuid-ossp";

-- Timetable sessions
create table if not exists public.sessions (
  id uuid primary key default uuid_generate_v4(),
  title text not null,
  speaker text not null,
  start_time timestamptz not null,
  end_time timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create or replace function public.handle_updated_at()
returns trigger as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$ language plpgsql;

create trigger sessions_set_updated_at
before update on public.sessions
for each row
execute procedure public.handle_updated_at();

-- List of accounts that are allowed to edit
create table if not exists public.editor_emails (
  email text primary key,
  label text
);

alter table public.sessions enable row level security;

-- Everyone (including anonymous) can read the timetable
create policy "select: everyone" on public.sessions
  for select
  using (true);

-- Only editors listed in editor_emails can insert/update/delete
create policy "modify: editors only" on public.sessions
  for all
  using (exists (select 1 from public.editor_emails e where e.email = auth.email()))
  with check (exists (select 1 from public.editor_emails e where e.email = auth.email()));

-- Seed example editor (replace with your own emails)
-- insert into public.editor_emails (email, label) values ('you@example.com', '司会');
