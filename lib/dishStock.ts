import { normalizeName } from "./rch";
import type { ComposedRecipe } from "./preparations";
import type { Sale } from "./rchSales";
export type Recipe = ComposedRecipe & {
  id: string;
  name: string;
  active: boolean;
  recipe_collection: string;
  rch_product_code?: number | null;
  yield_grams?: number | null;
};
export type WeightUnit = "kg" | "hg" | "g";
export type Stock = { code: number; name: string; stock: number; weighted?: boolean; weightUnit?: WeightUnit; referenceId?: string };
export function soldKg(row: Stock) {
  if (!row.weighted || !row.weightUnit || row.stock >= 0) return 0;
  return -row.stock / ({kg:1,hg:10,g:1000}[row.weightUnit]);
}
export type Link = {
  code: number;
  name: string;
  recipe_id: string | null;
  excluded: boolean;
  automatic: boolean;
  stock_only?: boolean;
};
type Need = { id: string; name: string; unit: string; quantity: number };
export type Snapshot = {
  dishes: (Stock & {
    recipe: string;
    stockOnly?: boolean;
    recipeId: string | null;
    excluded: boolean;
    portion: Need[];
  })[];
  totals: Need[];
};

// Numbers decimal cells can be a few floating-point steps off an integer.
function cellText(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const whole = Math.round(value);
    if (whole !== 0 && Math.abs(value - whole) <= 4 * Number.EPSILON * Math.abs(value))
      return String(whole);
  }
  return String(value ?? "").replace(/[\u200B\u200E\u200F\uFEFF]/g, "").trim();
}

function integerText(value: unknown) {
  return cellText(value).replace(/^(\d+)[.,]0{1,2}$/, "$1");
}

export function parseDishes(rows: unknown[][]) {
  const result: Stock[] = [];
  let cols: number[] = [];
  const h = rows.findIndex((row) => {
    const keys = row.map((x) => normalizeName(String(x ?? "")));
    const find = (...names: string[]) =>
      names.map((n) => keys.indexOf(n)).find((i) => i >= 0) ?? -1;
    cols = [
      find("codicerch", "codiceprodotto", "codice", "id"),
      find("nome", "descrizione", "prodotto"),
      find("stock", "quantita", "saldo"),
    ];
    return cols.every((i) => i >= 0);
  });
  if (h < 0) throw Error("Servono Codice RCH, Prodotto e Stock.");
  const headers = rows[h].map((x) => normalizeName(String(x)));
  // RCH exports a stock record ID and a separate register product number.
  const native =
    headers[cols[0]] === "id" &&
    headers.includes("nome") &&
    headers.includes("prodotto");
  const unit = headers.indexOf("unita");
  if (native) cols[0] = headers.indexOf("prodotto");
  const ids = new Set<string>();
  for (const [i, row] of rows.slice(h + 1).entries()) {
    if (!row.some((x) => String(x ?? "").trim())) continue;
    const c = integerText(row[cols[0]]);
    const name = cellText(row[cols[1]]);
    const s = cellText(row[cols[2]]).replace(/^([−–-])\s*/, "-");
    const code = Number(c),
      stock = Number(s.replace("−", "-").replace(",", "."));
    const unitValue = integerText(row[unit]);
    const weighted = unitValue === "0";
    if (native) {
      const id = integerText(row[headers.indexOf("id")]);
      if (!/^\d+$/.test(id) || ids.has(id))
        throw Error(
          "ID stock mancante o ripetuto alla riga " +
            (h + i + 2) +
            ". Verifica di aver selezionato il file piatti.",
        );
      ids.add(id);
      if (s && stock === 0 && (!c || code === 0)) continue;
    }
    if ((native || unit >= 0) && stock !== 0 && !weighted && unitValue !== "4")
        throw Error(
          name +
            " · unità non riconosciuta. Usa 0 per il peso o 4 per i pezzi.",
        );
    const line = h + i + 2;
    if (!/^\d+$/.test(c) || !Number.isSafeInteger(code) || code <= 0)
      throw Error(`Riga ${line} · codice RCH non valido: ${c || "mancante"} (${name}).`);
    if (!name) throw Error(`Riga ${line} · nome mancante per il codice RCH ${code}.`);
    if (!s || (weighted ? !Number.isFinite(stock) : !Number.isSafeInteger(stock)))
      throw Error(`Riga ${line} · ${name}: quantità non valida «${s || "mancante"}». Inserisci ${weighted ? "il peso in kg" : "un numero intero di pezzi"}.`);
    if (result.some((d) => d.code === code))
      throw Error("Codice RCH duplicato nel file: " + code);
    result.push(weighted ? {code,name,stock,weighted:true,weightUnit:"kg"} : {code,name,stock});
  }
  if (!result.length) throw Error("Nessun piatto trovato.");
  return result.sort((a, b) => a.code - b.code);
}
export async function readDishes(file: File) {
  if (file.size > 10485760) throw Error("Il file supera 10 MB.");
  const X = await import("xlsx");
  const book = X.read(await file.arrayBuffer(), { type: "array", raw: true });
  const sheet =
    book.SheetNames.find((n) => n.trim().toLowerCase() === "stock") ??
    (book.SheetNames.length === 1 ? book.SheetNames[0] : null);
  if (!sheet)
    throw Error("Seleziona un file con un solo foglio o un foglio Stock.");
  return parseDishes(
    X.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], {
      header: 1,
      defval: null,
    }),
  );
}
export function resolve(
  row: Pick<Stock, "code" | "name">,
  menu: Recipe[],
  saved?: Link,
): Link {
  const { code, name } = row;
  const matches = menu.filter((r) => r.rch_product_code === code);
  const blank = {
    code,
    name,
    recipe_id: null,
    excluded: false,
    automatic: false,
    stock_only: false,
  };
  if (saved && normalizeName(name) !== normalizeName(saved.name)) return blank;
  if (saved && !saved.automatic) return { ...saved, name };
  return {
    ...blank,
    automatic: true,
    recipe_id: matches.length === 1 ? matches[0].id : null,
  };
}
function add(map: Map<string, Need>, item: Need, scale = 1) {
  const old = map.get(item.id);
  if (old && old.unit !== item.unit)
    throw Error("Unità incompatibili per " + item.name);
  const quantity = (old?.quantity ?? 0) + item.quantity * scale;
  if (!(quantity > 0 && Number.isFinite(quantity)))
    throw Error("Quantità non valida per " + item.name);
  map.set(item.id, { ...item, quantity });
}
function portion(root: Recipe, recipes: Map<string, Recipe>) {
  const needs = new Map<string, Need>(),
    path = new Set<string>();
  function expand(r: Recipe, factor: number) {
    if (path.has(r.id)) throw Error("Riferimento circolare in " + r.name);
    path.add(r.id);
    const lines = r.recipe_ingredients ?? [],
      links = r.recipe_preparations ?? [];
    if (!lines.length && !links.length) throw Error("Ricetta vuota: " + r.name);
    for (const line of lines) {
      const ing = line.ingredient,
        u = line.unit?.code || ing?.unit?.code || "";
      if (
        !ing ||
        ("active" in ing && !ing.active) ||
        !["kg", "g", "gr", "l", "ml", "pz"].includes(u)
      )
        throw Error("Ingrediente o unità da verificare in " + r.name);
      const unit = ["g", "gr"].includes(u) ? "kg" : u === "ml" ? "l" : u;
      add(
        needs,
        {
          id: line.ingredient_id,
          name: ing.name,
          unit,
          quantity: Number(line.quantity) / (unit === u ? 1 : 1000),
        },
        factor,
      );
    }
    for (const link of links) {
      const prep = recipes.get(link.preparation_id);
      if (!prep?.active || prep.recipe_collection !== "preparations")
        throw Error("Base mancante in " + r.name);
      const weights = (prep.recipe_ingredients ?? []).map((l) => {
        const u = l.unit?.code || l.ingredient?.unit?.code;
        return (
          Number(l.quantity) *
          (u === "kg" ? 1000 : u === "g" || u === "gr" ? 1 : NaN)
        );
      });
      const grams = weights.every(Number.isFinite)
        ? weights.reduce((a, b) => a + b, 0) +
          (prep.recipe_preparations ?? []).reduce(
            (a, b) => a + Number(b.quantity_grams),
            0,
          )
        : Number(prep.yield_grams);
      if (!(grams > 0 && link.quantity_grams > 0))
        throw Error("Grammatura mancante in " + prep.name);
      expand(prep, (factor * link.quantity_grams) / grams);
    }
    path.delete(r.id);
  }
  if (!(root.standard_portions > 0)) throw Error("Porzioni mancanti");
  expand(root, 1 / root.standard_portions);
  return [...needs.values()];
}
export function preview(rows: Stock[], links: Link[], recipes: Recipe[]) {
  const catalog = new Map(recipes.map((r) => [r.id, r])),
    totals = new Map<string, Need>(),
    errors = new Map<number, string>();
  let pending = 0,
    incomplete = 0;
  const dishes = rows.map((row) => {
    const link = links.find((l) => l.code === row.code);
    const stockOnly = !!link?.stock_only && !link.excluded;
    const recipe = stockOnly ? undefined : catalog.get(link?.recipe_id ?? "");
    const excluded = !!link?.excluded;
    let ingredients: Need[] = [];
    if (row.stock < 0 && !excluded) {
      if (stockOnly) {
        const unit = row.weighted ? "kg" : "pz";
        const quantity = row.weighted ? soldKg(row) : -row.stock;
        if (quantity > 0) {
          add(totals, { id: `rch-stock:${row.code}:${unit}`, name: row.name, unit, quantity });
        } else {
          incomplete++;
          errors.set(row.code, "Indica l’unità del peso RCH.");
        }
      } else if (!recipe?.active || recipe.recipe_collection !== "a_la_carte") {
        pending++;
        errors.set(row.code, "Da associare");
      } else
        try {
          ingredients = portion(recipe, catalog);
          let factor = -row.stock;
          if (row.weighted) {
            const masses = ingredients.filter(n=>n.unit==="kg");
            const reference = masses.length===1 ? masses[0] : masses.find(n=>n.id===row.referenceId);
            if (!masses.length) throw Error("La ricetta non contiene ingredienti a peso.");
            if (!reference) throw Error("Seleziona l’ingrediente venduto a peso.");
            if (!row.weightUnit) throw Error("Indica l’unità del peso RCH.");
            factor = soldKg(row) / reference.quantity;
          }
          const next = new Map(totals);
          ingredients.forEach((n) => add(next, n, factor));
          next.forEach((v, k) => totals.set(k, v));
        } catch (e) {
          incomplete++;
          errors.set(row.code, (e as Error).message);
        }
    }
    return {
      ...row,
      stockOnly,
      recipe: stockOnly ? row.name : recipe?.name ?? "",
      recipeId: recipe?.id ?? null,
      excluded,
      portion: ingredients,
    };
  });
  return {
    pending,
    incomplete,
    errors,
    snapshot: {
      dishes,
      totals: [...totals.values()]
        .map((n) => ({ ...n, quantity: Number(n.quantity.toPrecision(15)) }))
        .sort((a, b) => a.name.localeCompare(b.name, "it")),
    },
  };
}
export function directSales(snapshot: Snapshot) {
  const sales = new Map<number, Sale>();
  for (const d of snapshot.dishes)
    if (d.stock < 0 && !d.excluded && !d.weighted)
      sales.set(d.code, {
        code: d.code,
        name: d.recipe,
        quantity: -d.stock,
        note: d.stockOnly ? "Prodotto a Stock · pezzi" : "Porzioni da stock RCH",
      });
  return { sales, missing: [] as string[], legacy: false };
}
