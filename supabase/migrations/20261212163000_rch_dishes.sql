-- Both sources share the existing unique hash and exclusion constraint on periods.
alter table public.rch_imports add column dish_snapshot jsonb
 check (dish_snapshot is null or (jsonb_typeof(dish_snapshot->'dishes')='array'
 and jsonb_typeof(dish_snapshot->'totals')='array' and rows='[]'::jsonb and mappings='[]'::jsonb));
create table public.rch_dish_links (
 code bigint primary key check(code>0), name text not null,
 recipe_id uuid references public.recipes(id) on delete set null,
 excluded boolean not null default false, automatic boolean not null default false,
 check(not excluded or recipe_id is null)
);
alter table public.rch_dish_links enable row level security;
revoke all on public.rch_dish_links from anon, authenticated;
grant select,insert,update on public.rch_dish_links to authenticated;
create policy orders_read on public.rch_dish_links for select to authenticated
 using (orders_private.can('rch') or orders_private.can('associations'));
create policy orders_write on public.rch_dish_links for all to authenticated
 using (orders_private.can('associations',true)) with check (orders_private.can('associations',true));
