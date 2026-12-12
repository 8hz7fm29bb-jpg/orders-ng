import type { RchRow, RchMapping, RchImport } from "./rch";

export type Dish = {
  rch_product_code: number | null;
  name: string;
  standard_portions: number;
  recipe_ingredients: {
    ingredient_id: string;
    quantity: number;
    unit: { code: string } | null;
  }[];
};
export type Settings = {
  dishes: Dish[];
  rules: Record<number, number[]>;
  subtract: Record<number, number[]>;
  links: Record<number, { name: string; unit: number; codes: number[] }>;
};
export type Sale = {
  code: number;
  name: string;
  quantity: number;
  note: string;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function estimate(rows: RchRow[], settings: Settings, mappings: Pick<RchMapping,"rch_id"|"ingredient_id">[]) {
  const dishes = new Map<number,Dish>();
  for (const dish of settings.dishes) {
    if (dish.rch_product_code) dishes.set(dish.rch_product_code, dish);
  }
  const ingredientIds = new Map(mappings.map(m => [m.rch_id, m.ingredient_id]));
  const sales = new Map<number, Sale>();
  const missing: string[] = [];
  const items = rows.map((row) => {
    const ref = settings.links[row.rch_id];
    // New ingredient exports may have lost some or all of their product codes.
    const codes =
      row.product_codes?.length ? row.product_codes :
      (ref && ref.unit === row.unit_code && norm(ref.name) === norm(row.name)
        ? ref.codes
        : []);
    if (!row.product_codes?.length && !codes.length && row.quantity && ref?.codes.length)
      missing.push(row.name + " · riferimento storico non compatibile");
    return { ...row, codes, inferred: !row.product_codes?.length && codes.length > 0 };
  });
  const ids = new Map(items.map((item) => [item.rch_id, item]));
  const codes = new Set([
    ...dishes.keys(),
    ...items.flatMap((i) => (i.quantity ? i.codes : [])),
  ]);
  for (const code of [...codes].sort((a, b) => a - b)) {
    const dish = dishes.get(code);
    if (!dish) {
      missing.push(code + " · senza piatto associato");
      continue;
    }
    const linked = items.filter((i) => i.codes.includes(code));
    if (!linked.length) continue;
    const markers = settings.rules[code] ??
      linked.filter(i => i.codes.length === 1).map(i => i.rch_id);
    const options: { value: number; note: string }[] = [];
    for (const id of markers) {
      const item = ids.get(id);
      const ingredientId = ingredientIds.get(id);
      if (!item?.codes.includes(code) || !ingredientId || !(dish.standard_portions > 0)) continue;
      const parts = dish.recipe_ingredients.filter(p => p.ingredient_id === ingredientId);
      const dose = parts.reduce((sum, p) => {
        const unit = norm(p.unit?.code ?? "");
        const q = Number(p.quantity) / dish.standard_portions;
        if (item.unit_code === 1 && unit === "kg") return sum + q * 1000;
        if ((item.unit_code === 1 && ["g","gr"].includes(unit)) ||
            (item.unit_code === 4 && unit === "pz")) return sum + q;
        return NaN;
      }, 0);
      if (dose > 0)
        options.push({
          value: -item.quantity / dose,
          note: item.name + ": " + -item.quantity + " ÷ " + dose,
        });
    }
    const best = options.sort(
      (a, b) => a.value - b.value || (a.note < b.note ? -1 : 1),
    )[0];
    if (best)
      sales.set(code, {
        code,
        name: dish.name,
        quantity: Math.max(0, Math.round(best.value)),
        note: best.note,
      });
    else if (linked.some((i) => i.quantity))
      missing.push(
        code + " · " + dish.name + ": manca un ingrediente guida compatibile",
      );
  }
  for (const [key, variants] of Object.entries(settings.subtract)) {
    const sale = sales.get(Number(key));
    if (!sale) continue;
    if (
      variants.some(
        (v) =>
          !sales.has(v) &&
          items.some(
            (i) => i.quantity && i.codes.length === 1 && i.codes[0] === v,
          ),
      )
    ) {
      sales.delete(sale.code);
      missing.push(key + " · impossibile separare le varianti");
      continue;
    }
    sale.note +=
      " − varianti " +
      variants
        .map((v) => {
          const n = sales.get(v)?.quantity ?? 0;
          sale.quantity = Math.max(0, sale.quantity - n);
          return v + " (" + n + ")";
        })
        .join(", ");
  }
  return {
    sales,
    missing,
    legacy: items.some((r) => r.inferred && r.quantity < 0),
  };
}

export function ranking(reports: { sales: Map<number, Sale> }[]) {
  const totals = new Map<number, Sale>();
  for (const report of reports)
    for (const row of report.sales.values()) {
      if (!row.quantity) continue;
      const old = totals.get(row.code);
      if (!old) totals.set(row.code, { ...row });
      else {
        old.quantity += row.quantity;
        if (old.note !== row.note) old.note = "Vedi dettaglio per periodo";
      }
    }
  return [...totals.values()].sort(
    (a, b) => b.quantity - a.quantity || a.code - b.code,
  );
}

export function salesPerHundred(quantity?: number, covers?: number | null) {
  if (quantity == null || !covers || covers < 0) return "—";
  return ((quantity * 100) / covers).toLocaleString("it-IT", {
    maximumFractionDigits: 1,
  }) + "/100";
}

// A period total cannot be split into daily sales. Keep whole reports only.
export function selectPeriods<T extends {report: RchImport}>(available:T[],skip:string[],preferDishes:boolean){
  const enabled=available.filter(({report})=>!skip.includes(report.id))
  const preferred=enabled.filter(({report})=>Boolean(report.dish_snapshot)===preferDishes)
  const conflicts=enabled.filter(({report:r})=>Boolean(r.dish_snapshot)!==preferDishes &&
    preferred.some(({report:p})=>p.period_from<=r.period_to && r.period_from<=p.period_to))
  return {selected:enabled.filter(item=>!conflicts.includes(item)),conflicts}
}
