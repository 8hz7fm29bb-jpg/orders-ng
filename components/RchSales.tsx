"use client";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import type { RchImport } from "@/lib/rch";
import {directSales,soldKg} from "@/lib/dishStock";
import { selectPeriods, estimate, ranking, salesPerHundred, type Settings, type Dish } from "@/lib/rchSales";

const date = (s: string) => s.split("-").reverse().join("/");
const period = (r: RchImport) =>
  date(r.period_from) + " – " + date(r.period_to) + (r.dish_snapshot ? " · Piatti" : " · Ingredienti");
const percent = (q: number, total: number) =>
  (total ? q / total : 0).toLocaleString("it-IT", {
    style: "percent",
    minimumFractionDigits: 1,
  });

import { composedCost } from "@/lib/preparations";
import type { Recipe } from "@/lib/dishStock";

type MenuRecipe = Recipe & { manual_sale_price?: number | null };
const euros = new Intl.NumberFormat("it-IT", {style:"currency",currency:"EUR"});
function money(n: number | null) {
  return n == null ? "—" : <span style={{whiteSpace:"nowrap",color:n<0?"#ba2020":undefined}}>{euros.format(n)}</span>;
}
export function RchSales({ imports, recipes = [] }: { imports: RchImport[]; recipes?: MenuRecipe[] }) {
  const [sortMargin,setSortMargin] = useState(0);
  const [config, setConfig] = useState<Settings>();
  const [error, setError] = useState("");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [preferDishes,setPreferDishes]=useState(true);
  const [skip, setSkip] = useState<string[]>([]);
  const [code, setCode] = useState(0);
  useEffect(() => {
    let active = true;
    const db = supabase!;
    Promise.all([
      db.from("rch_sales_links").select("links,rules,subtract").single(),
      db.from("recipes").select("name,rch_product_code,standard_portions,recipe_ingredients(ingredient_id,quantity,unit:units(code))")
        .eq("recipe_collection", "a_la_carte").eq("active", true).order("name"),
    ]).then(([links, recipes]) => {
      if (!active) return;
      if (links.error || recipes.error) {
        setError("Ricettario à la carte non disponibile. Riapri Vendite per riprovare.");
        return;
      }
      setConfig({ ...links.data, dishes: recipes.data as unknown as Dish[] } as Settings);
    });
    return () => {
      active = false;
    };
  }, []);
  const reports = useMemo(
    () =>
      config
        ? [...imports]
            .sort((a, b) => a.period_from.localeCompare(b.period_from))
            .map((report) => ({
              report,
              ...(report.dish_snapshot ? directSales(report.dish_snapshot) : estimate(report.rows, config, report.mappings)),
            }))
        : [],
    [imports, config],
  );
  if (!config) return <p role="status">{error || "Caricamento vendite…"}</p>;
  const menu = config.dishes
    .map(d => ({name:d.name, code:d.rch_product_code ?? 0}))
    .filter((d) => d.code)
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  for(const report of reports) for(const sale of report.sales.values()) if(!menu.some(d=>d.code===sale.code)) menu.push({code:sale.code,name:sale.name})
  const dish = menu.find((d) => d.code === code);
  const start = from || reports[0]?.report.period_from || "";
  const end = to || reports.map(s=>s.report.period_to).sort().at(-1) || "";
  const available = reports.filter(
    ({ report: r }) => r.period_from >= start && r.period_to <= end,
  );
  const {selected,conflicts} = selectPeriods(available,skip,preferDishes);
  const missingCovers = selected.filter(s => s.report.carte_covers == null).length;
  const covers = selected.reduce((n,s) => n + (s.report.carte_covers ?? 0), 0);
  const totals = ranking(selected);
  const total = dish
    ? (totals.find((t) => t.code === code)?.quantity ?? 0)
    : totals.reduce((sum, t) => sum + t.quantity, 0);
  const chart = totals
    .slice(0, 5)
    .map((t) => ({ name: t.name, q: t.quantity }));
  if (totals.length > 5)
    chart.push({
      name: "Altri piatti",
      q: totals.slice(5).reduce((sum, t) => sum + t.quantity, 0),
    });
  const detail = selected.map(({ report, sales }) => ({
    report,
    row: sales.get(code),
  }));
  const weights=selected.flatMap(({report})=>(report.dish_snapshot?.dishes??[])
    .filter(d=>soldKg(d)>0&&!d.excluded&&(!code||d.code===code))
    .map(d=>({code:d.code,name:d.recipe,period:period(report),kg:soldKg(d)})))
  const carte = recipes.filter(r=>r.active && r.recipe_collection==="a_la_carte");
  const byId = new Map(carte.map(r=>[r.id,r]));
  function margin(report:RchImport, product:number, quantity?:number) {
    const snapshot = report.dish_snapshot;
    if (snapshot?.dishes.some(d=>d.code===product && d.stockOnly)) return null;
    const id = snapshot?.dishes.find(d=>d.code===product && !d.excluded && !d.weighted)?.recipeId;
    const recipe = id ? byId.get(id) : carte.find(r=>r.rch_product_code===product);
    const price = Number(recipe?.manual_sale_price);
    if(!recipe || !(price>0) || quantity==null ||
      (!recipe.recipe_ingredients?.length && !recipe.recipe_preparations?.length)) return null;
    const unit = price - composedCost(recipe)/Math.max(1,Number(recipe.standard_portions||1));
    return Number.isFinite(unit) ? {unit,value:unit*quantity} : null;
  }
  const rows = totals.map(t=>{
    const parts = selected.flatMap(({report,sales})=>{
      const qty=sales.get(t.code)?.quantity;
      return qty ? [margin(report,t.code,qty)] : [];
    });
    const known=parts.filter(m=>m!==null);
    const unit=known.length===parts.length && known.every(m=>m.unit===known[0].unit) ? known[0]?.unit??null : null;
    const value=known.length ? known.reduce((n,m)=>n+m.value,0) : null;
    return {...t,unit,value,incomplete:known.length!==parts.length};
  });
  const visible=rows.filter(t=>!dish || t.code===code);
  const sum=visible.some(t=>t.value!=null) ? visible.reduce((n,t)=>n+(t.value??0),0) : null;
  const partial=visible.some(t=>t.incomplete) || weights.length>0;
  if(sortMargin) rows.sort((a,b)=>a.value==null ? (b.value==null?0:1) : b.value==null?-1:sortMargin*(a.value-b.value));
  const issues = selected.filter((s) => s.missing.length);
  async function download() {
    try {
      const X = await import("xlsx");
      const lines = dish
        ? detail.map(({ report, row }) => [
            String(code),
            period(report),
            row?.quantity ?? null,
            row?.note ?? "Stima non disponibile",
          ])
        : totals.map((t) => [String(t.code), t.name, t.quantity, t.note]);
      const sheet = X.utils.aoa_to_sheet([
        ["Officina22 · " + (dish?.name ?? "Vendite per piatto")],
        [null, "Totale unità vendute", total],
        [selected.map((s) => period(s.report)).join(" · ")],
        [
          "Codice RCH",
          dish ? "Periodo" : "Piatto",
          "Unità vendute",
          "Nota sul calcolo",
        ],
        ...lines,
      ]);
      sheet["!cols"] = [19, 38, 14, 62].map((wch) => ({ wch }));
      sheet["!merges"] = ["A1:D1", "A3:D3"].map((s) => X.utils.decode_range(s));
      const book = X.utils.book_new();
      X.utils.book_append_sheet(book, sheet, "Vendite per piatto");
      if(weights.length) X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
        ["Codice RCH","Piatto","Periodo","Peso (kg)"],...weights.map(w=>[w.code,w.name,w.period,w.kg])
      ]),"Vendite a peso")
      X.writeFile(book, "Officina22_Vendite.xlsx");
      setError("");
    } catch {
      setError("Esportazione Excel non riuscita. Riprova.");
    }
  }
  return (
    <section className="panel rchControls salesRch">
      <div className="rchActions">
        <button
          className="secondary"
          onClick={() => {
            setFrom("");
            setTo("");
            setSkip([]);
          }}
        >
          Tutto l’archivio
        </button>
        <button
          className="primary"
          disabled={!selected.length || (!dish && !totals.length && !weights.length)}
          onClick={download}
        >
          Esporta Excel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {menu.length < config.dishes.length && (
        <details>
          <summary>Ricette senza codice RCH · {config.dishes.length - menu.length}</summary>
          <p>Per includerle nelle stime, inserisci il codice prodotto in Ricettario → À la carte.</p>
          <ul>{config.dishes.filter(d => !d.rch_product_code).map(d => <li key={d.name}>{d.name}</li>)}</ul>
        </details>
      )}
      <div className="reportDates">
        <label>
          Dal
          <input
            type="date"
            value={start}
            onChange={(e) => {
              setFrom(e.target.value);
              setSkip([]);
            }}
          />
        </label>
        <label>
          Al
          <input
            type="date"
            value={end}
            onChange={(e) => {
              setTo(e.target.value);
              setSkip([]);
            }}
          />
        </label>
      </div>
      {conflicts.length>0&&<div className="authInfoBox">
        <strong>Periodi sovrapposti</strong>
        <p>Per evitare doppi conteggi, escludiamo per intero i resoconti sovrapposti dell’altra fonte, anche se coincidono solo alcuni giorni.</p>
        <label>Fonte da usare in caso di sovrapposizione
          <select value={preferDishes?"dishes":"ingredients"} onChange={e=>setPreferDishes(e.target.value==="dishes")}>
            <option value="dishes">Piatti</option><option value="ingredients">Ingredienti</option>
          </select>
        </label>
        <p>Esclusi dal totale · {conflicts.map(s=>period(s.report)).join(", ")}</p>
      </div>}
      <details>
        <summary>
          Seleziona resoconti · {selected.length} di {available.length}
        </summary>
        {available.map(({ report: r }) => (
          <label key={r.id}>
            <input
              type="checkbox"
              checked={!skip.includes(r.id)}
              onChange={(e) =>
                setSkip(
                  e.target.checked
                    ? skip.filter((id) => id !== r.id)
                    : [...skip, r.id],
                )
              }
            />
            {period(r)} {conflicts.some(s=>s.report.id===r.id)?" · Escluso per sovrapposizione":""}
          </label>
        ))}
      </details>
      <p>
        Si sommano solo i resoconti interamente compresi nelle date selezionate.
      </p>
      <label className="salesProduct">
        <span>Prodotto</span>
        <span className="salesChoice">
          <span aria-hidden="true">
            {dish ? `${dish.name} · ${dish.code}` : "Tutti i piatti · Classifica"}
          </span>
          <select value={code} onChange={(e) => setCode(Number(e.target.value))}>
            <option value={0}>Tutti i piatti · Classifica</option>
            {menu.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name} · {d.code}
              </option>
            ))}
          </select>
        </span>
      </label>
      {!selected.length ? (
        <p>
          {!imports.length
            ? "Importa il primo resoconto RCH."
            : start > end
              ? "Controlla le date."
              : "Nessun resoconto completo selezionato."}
        </p>
      ) : (
        <>
          <dl className="salesSummary">
            <dt>Unità vendute</dt>
            <dd>{total.toLocaleString("it-IT")}</dd>
            <dt>Coperti à la carte</dt>
            <dd>{missingCovers ? "—" : covers.toLocaleString("it-IT")}</dd>
          </dl>
          <p><strong>Margine {partial?"parziale":"complessivo"} del periodo · {money(sum)}</strong></p>
          <p>Stima ai prezzi e costi attuali del ricettario à la carte.{partial && " Sono escluse le vendite a peso e le unità senza margine calcolabile. L’asterisco indica un importo parziale."}</p>
          <p>Le unità vendute includono porzioni e prodotti a Stock in pezzi. I pesi sono separati.</p>
          {weights.length>0&&<div className="responsiveTable"><h3>Vendite a peso</h3>
            <table><thead><tr><th>Piatto</th><th>Periodo</th><th>Peso</th></tr></thead>
            <tbody>{weights.map(w=><tr key={w.period+w.code}><td>{w.name}</td><td>{w.period}</td><td>{w.kg.toLocaleString("it-IT",{maximumFractionDigits:6})} kg</td></tr>)}</tbody></table>
          </div>}
          {missingCovers > 0 && (
            <p>Totale coperti non disponibile. Resoconti da completare in Archivio: {missingCovers}</p>
          )}
          {selected.some((s) => s.legacy) && (
            <p>
              Per le righe senza codici prodotto usiamo le associazioni del
              19–25 ottobre 2026. Eventuali modifiche successive della cassa
              possono influire sulla stima.
            </p>
          )}
          {!dish && total > 0 && (
            <div>
              {chart.map((t, i) => (
                <div className="salesBar" key={i}>
                  <span>{t.name}</span>
                  <meter min={0} max={total} value={t.q} aria-label={t.name} />
                  <span>{percent(t.q, total)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="responsiveTable">
            <table className={dish ? "salesDetail" : "salesRanking"}>
              <thead>
                <tr>
                  <th>Codice RCH</th>
                  <th>{dish ? "Periodo" : "Piatto"}</th>
                  <th>Unità vendute</th>
                  {!dish && <th>Quota</th>}
                  <th className="salesRatio" title="Unità vendute ogni 100 coperti à la carte">Vendite/coperti</th>
                  <th>Margine unitario</th>
                  <th aria-sort={dish||!sortMargin?"none":sortMargin<0?"descending":"ascending"}>{dish?"Margine periodo":<button className="secondary" onClick={()=>setSortMargin(sortMargin<0?1:-1)}>Margine periodo {sortMargin<0?"↓":sortMargin>0?"↑":"↕"}</button>}</th>
                  {dish && <th>Nota sul calcolo</th>}
                </tr>
              </thead>
              <tbody>
                {dish
                  ? detail.map(({ report, row }) => (
                      <tr key={report.id}>
                        <td>{code}</td>
                        <td>{period(report)}</td>
                        <td>{row?.quantity ?? "—"}</td>
                        <td className="salesRatio">{salesPerHundred(row?.quantity, report.carte_covers)}</td>
                        <td>{money(margin(report,code,row?.quantity)?.unit??null)}</td>
                        <td><strong>{money(margin(report,code,row?.quantity)?.value??null)}</strong></td>
                        <td>{row?.note ?? "Stima non disponibile"}</td>
                      </tr>
                    ))
                  : rows.map((t) => (
                      <tr key={t.code}>
                        <td>{t.code}</td>
                        <td>
                          <button
                            className="secondary"
                            onClick={() => setCode(t.code)}
                          >
                            {t.name}
                          </button>
                        </td>
                        <td>{t.quantity}</td>
                        <td>{percent(t.quantity, total)}</td>
                        <td className="salesRatio">{salesPerHundred(t.quantity, missingCovers ? null : covers)}</td>
                        <td>{money(t.unit)}</td>
                        <td><strong>{money(t.value)}{t.incomplete && t.value!=null && "*"}</strong></td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          {issues.length > 0 && (
            <details>
              <summary>
                Codici e consumi da verificare · {issues.length} resoconti
              </summary>
              {issues.map((s) => (
                <details key={s.report.id}>
                  <summary>
                    {period(s.report)} · {s.missing.length} avvisi
                  </summary>
                  <ul>
                    {s.missing.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}
