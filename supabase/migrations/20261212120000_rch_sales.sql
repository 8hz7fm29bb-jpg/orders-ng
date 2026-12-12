-- The private Converter menu and reference mappings are loaded separately.
create table public.rch_sales_config (
 id integer primary key check (id = 1),
 settings jsonb not null check (jsonb_typeof(settings->'dishes') = 'array'),
 revision integer not null default 1
);
alter table public.rch_sales_config enable row level security;
revoke all on public.rch_sales_config from anon, authenticated;
grant select, update(settings, revision) on public.rch_sales_config to authenticated;
create policy sales_read on public.rch_sales_config for select to authenticated
 using ((select orders_private.can('rch')));
create policy sales_edit on public.rch_sales_config for update to authenticated
 using ((select orders_private.can('rch', true)))
 with check ((select orders_private.can('rch', true)));
