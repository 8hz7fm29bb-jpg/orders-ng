-- Existing reports have no recorded headcount.
alter table public.rch_imports add column carte_covers integer
  check (carte_covers >= 0);
