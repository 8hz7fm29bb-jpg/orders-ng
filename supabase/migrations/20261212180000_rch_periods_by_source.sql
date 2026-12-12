-- Only one report per day per source. Sales selects one source for conflicts.
alter table public.rch_imports
  drop constraint rch_imports_daterange_excl,
  add constraint rch_ingredients_period_excl exclude using gist
    (daterange(period_from,period_to,'[]') with &&) where (dish_snapshot is null),
  add constraint rch_dishes_period_excl exclude using gist
    (daterange(period_from,period_to,'[]') with &&) where (dish_snapshot is not null);
