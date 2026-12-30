begin;
create table public.ielts_pilot_progress (
  owner_hash text not null check (owner_hash ~ '^[0-9a-f]{64}$'),
  exercise_id text not null,
  student_name text not null check (length(trim(student_name)) between 1 and 100),
  class_name text not null default '' check (length(class_name) <= 80),
  exercise_title text not null,
  question_numbers integer[] not null,
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  revision integer not null default 1 check (revision > 0),
  saved_at timestamptz not null default now(),
  primary key (owner_hash, exercise_id)
);
create index ielts_pilot_recent on public.ielts_pilot_progress(saved_at desc);
alter table public.ielts_pilot_progress enable row level security;
revoke all on public.ielts_pilot_progress from public, anon, authenticated;
grant select, insert, update on public.ielts_pilot_progress to service_role;

create function public.ielts_pilot_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.saved_at := clock_timestamp();
  new.revision := old.revision + 1;
  return new;
end;
$$;
revoke all on function public.ielts_pilot_stamp() from public, anon, authenticated;
create trigger stamp_progress before update on public.ielts_pilot_progress
for each row execute function public.ielts_pilot_stamp();
commit;
