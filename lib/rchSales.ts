import type { RchRow } from "./rch";

export type Dish = {
  code: number;
  name: string;
  category: string;
  ingredients: { name: string; dose: number; unit: string }[];
};
export type Settings = {
  dishes: Dish[];
  rules: Record<number, [number, number][]>;
  subtract: Record<number, number[]>;
  links: Record<number, { name: string; unit: number; codes: number[] }>;
};
export type Sale = {
  code: number;
  name: string;
  quantity: number;
  note: string;
};

const aliases: Record<number, string> = {
  412: "reale di manzo",
  424: "verdure da ripassare gelo",
  280: "preparato catalana carte d or",
};
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function estimate(rows: RchRow[], settings: Settings) {
  const dishes = new Map(
    settings.dishes.filter((d) => d.code).map((d) => [d.code, d]),
  );
  const sales = new Map<number, Sale>();
  const missing: string[] = [];
  const items = rows.map((row) => {
    const ref = settings.links[row.rch_id];
    // An explicit empty list means no product. Only legacy rows need inference.
    const codes =
      row.product_codes ??
      (ref && ref.unit === row.unit_code && norm(ref.name) === norm(row.name)
        ? ref.codes
        : []);
    if (row.product_codes === undefined && !codes.length && row.quantity && ref)
      missing.push(row.name + " · riferimento storico non compatibile");
    return { ...row, codes };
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
    const markers =
      settings.rules[code] ??
      linked
        .filter(
          (i) =>
            i.codes.length === 1 &&
            dish.ingredients.some((p) => norm(p.name) === norm(i.name)),
        )
        .map((i) => [i.rch_id, 0]);
    const options: { value: number; note: string }[] = [];
    for (const [id, fallback] of markers) {
      const item = ids.get(id);
      if (!item?.codes.includes(code)) continue;
      const part = dish.ingredients.find(
        (p) => norm(p.name) === norm(item.name) || norm(p.name) === aliases[id],
      );
      let dose = fallback;
      if (part) {
        const unit = norm(part.unit);
        if (item.unit_code === 1 && unit === "kg") dose = part.dose * 1000;
        else if (
          (item.unit_code === 1 && ["g", "gr"].includes(unit)) ||
          (item.unit_code === 4 && unit === "pz")
        )
          dose = part.dose;
        else continue;
      }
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
    legacy: rows.some((r) => r.product_codes === undefined),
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
