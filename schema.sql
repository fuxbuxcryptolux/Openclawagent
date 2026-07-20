-- OpenClaw control center schema

create extension if not exists pgcrypto;

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  status text not null default 'pending'
    check (status in ('pending','in_progress','review','approved','rejected','failed','done')),
  branch_name text,
  pr_url text,
  pr_number int,
  commit_sha text,
  error_message text,
  claimed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists agent_logs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references tasks(id) on delete cascade,
  level text default 'info' check (level in ('info','warn','error')),
  message text,
  created_at timestamptz default now()
);

create table if not exists agent_files (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references tasks(id) on delete cascade,
  file_path text,
  action text check (action in ('created','modified','deleted')),
  created_at timestamptz default now()
);

-- keep updated_at fresh on every task change
create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_tasks_updated_at on tasks;
create trigger trg_tasks_updated_at
  before update on tasks
  for each row execute function set_updated_at();

-- atomic claim: prevents two agent runs from grabbing the same task
create or replace function claim_next_task()
returns setof tasks as $$
begin
  return query
  update tasks
  set status = 'in_progress', claimed_at = now()
  where id = (
    select id from tasks
    where status = 'pending'
    order by created_at
    limit 1
    for update skip locked
  )
  returning *;
end;
$$ language plpgsql;

-- Row Level Security: lock down direct table access, force writes
-- through the service role (used by the agent) or explicit dashboard
-- endpoints. Adjust policies to match how your Emergent dashboard
-- authenticates.
alter table tasks enable row level security;
alter table agent_logs enable row level security;
alter table agent_files enable row level security;

-- Example read-only policy for authenticated dashboard users:
-- create policy "dashboard read" on tasks for select using (auth.role() = 'authenticated');
