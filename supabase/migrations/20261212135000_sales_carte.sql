alter table public.recipes add column rch_product_code integer
  check (rch_product_code is null or (rch_product_code > 0 and recipe_collection = 'a_la_carte'));
create unique index recipes_rch_product_unique on public.recipes(rch_product_code)
  where rch_product_code is not null;

-- Match once, then use the recipe ID and product code regardless of future renames.
with candidates as (
 select r.id, (d->>'code')::integer code
 from public.recipes r cross join public.rch_sales_config c
 cross join lateral jsonb_array_elements(c.settings->'dishes') d
 where r.active and r.recipe_collection='a_la_carte' and (d->>'code')::integer > 0
 and (lower(trim(r.name))=lower(trim(d->>'name')) or
      (r.recipe_number,(d->>'code')::integer) in ((172,2),(182,418),(194,105)))
), unique_matches as (
 select *, count(*) over(partition by code) by_code,count(*) over(partition by id) by_id from candidates
)
update public.recipes r set rch_product_code=m.code from unique_matches m
where r.id=m.id and m.by_code=1 and m.by_id=1;

-- Preserve the existing save operation and its authorization in one transaction.
create function public.save_carte_with_code(p_recipe_id uuid,p_recipe jsonb,p_ingredients jsonb,p_preparations jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare saved uuid;
begin
  saved := public.save_recipe_with_composition(p_recipe_id,p_recipe,p_ingredients,p_preparations);
  update public.recipes set rch_product_code=(p_recipe->>'rch_product_code')::integer
    where id=saved and recipe_collection='a_la_carte';
  if not found then raise exception 'Ricetta à la carte non aggiornabile'; end if;
  return saved;
exception when unique_violation then
  raise exception 'Codice o ricetta già presente. Controlla i dati.';
end $$;
revoke all on function public.save_carte_with_code(uuid,jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.save_carte_with_code(uuid,jsonb,jsonb,jsonb) to authenticated;

-- Only pass product links, marker IDs and variant rules to the sales page.
create view public.rch_sales_links with (security_invoker=true) as
select settings->'links' links, settings->'subtract' subtract,
  (select jsonb_object_agg(key, (select jsonb_agg(marker->0) from jsonb_array_elements(value) marker))
   from jsonb_each(settings->'rules')) rules
from public.rch_sales_config where id=1;
revoke all on public.rch_sales_links from anon, authenticated;
grant select on public.rch_sales_links to authenticated;
