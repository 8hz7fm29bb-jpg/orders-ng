import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { normalizeName, parseCarteCovers, type RchImport } from "@/lib/rch";
import {
  readDishes,
  resolve,
  preview,
  type Stock, type WeightUnit, soldKg,
  type Recipe,
  type Link,
  type Snapshot,
} from "@/lib/dishStock";

function amount(n: Snapshot["totals"][number]) {
  const grams = n.unit === "kg" && n.quantity < 1;
  return (
    (grams ? n.quantity * 1000 : n.quantity).toLocaleString("it-IT", {
      maximumFractionDigits: grams ? 0 : n.unit === "kg" ? 2 : 3,
    }) +
    " " +
    (grams ? "g" : n.unit)
  );
}
export function Needs({
  snapshot,
  archive = false,
}: {
  snapshot: Snapshot;
  archive?: boolean;
}) {
  return (
    <>
      {archive && (
        <table>
          <thead>
            <tr>
              <th>Piatto RCH</th>
              <th>Stock</th>
              <th>Ricetta e dosi per porzione</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.dishes.map((d) => (
              <tr key={d.code}>
                <td>
                  {d.code} · {d.name}
                </td>
                <td>{d.stock} {d.weighted ? d.weightUnit || "a peso" : "pz"}</td>
                <td>
                  {d.excluded ? "Escluso" : d.recipe}
                  <br />
                  {d.portion.map((n) => n.name + " " + amount(n)).join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Ingredienti da reintegrare · {snapshot.totals.length}</h3>
      <table>
        <thead>
          <tr>
            <th>Ingrediente</th>
            <th>Totale</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.totals.map((n) => (
            <tr key={n.id}>
              <td>{n.name}</td>
              <td>{amount(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
function Picker({
  link,
  menu,
  disabled,
  save,
}: {
  link: Link;
  menu: Recipe[];
  disabled: boolean;
  save: (l: Link) => void;
}) {
  const [query, setQuery] = useState("");
  const suggestions = menu.filter(
    (r) => normalizeName(r.name) === normalizeName(link.name),
  );
  return (
    <>
      <input
        type="search"
        aria-label={"Cerca ricetta per " + link.name}
        placeholder="Cerca ricetta…"
        disabled={disabled}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <select
        disabled={disabled}
        aria-label={"Associazione " + link.name}
        value={link.excluded ? "exclude" : (link.recipe_id ?? "")}
        onChange={(e) => {
          const v = e.target.value;
          setQuery("");
          save(
            v === "auto"
              ? { ...link, automatic: true, excluded: false, recipe_id: null }
              : {
                  ...link,
                  automatic: false,
                  excluded: v === "exclude",
                  recipe_id: v === "exclude" ? null : v || null,
                },
          );
        }}
      >
        <option value="">Da associare</option>
        <option value="exclude">Escluso</option>
        <option value="auto">Usa codice RCH</option>
        {menu
          .filter(
            (r) =>
              r.id === link.recipe_id ||
              normalizeName(r.name).includes(normalizeName(query)),
          )
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} {r.rch_product_code ? "· " + r.rch_product_code : ""}
            </option>
          ))}
      </select>
      {link.automatic && link.recipe_id && <small>Associato per codice</small>}
      {!link.excluded && !link.recipe_id && (
        <small>
          {menu.filter((r) => r.rch_product_code === link.code).length > 1
            ? "Codice ambiguo"
            : suggestions.length > 1
              ? "Nome ambiguo"
              : suggestions.length === 1
                ? "Suggerimento · " + suggestions[0].name
                : "Seleziona una ricetta o escludi"}
        </small>
      )}
    </>
  );
}
export function DishStock({
  recipes,
  archive,
  onlyLinks,
  locked,
  replace,
  onSaved,
  cancel,
}: {
  recipes: Recipe[];
  archive: RchImport[];
  onlyLinks: boolean;
  locked: boolean;
  replace?: RchImport;
  onSaved: (r: RchImport) => void;
  cancel: () => void;
}) {
  const [rows, setRows] = useState<Stock[]>([]),
    [links, setLinks] = useState<Link[]>([]),
    [filename, setName] = useState(""),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [query, setQuery] = useState("");
  const [from, setFrom] = useState(replace?.period_from ?? ""),
    [to, setTo] = useState(replace?.period_to ?? ""),
    [covers, setCovers] = useState(String(replace?.carte_covers ?? "")),
    [verified, setVerified] = useState(false);
  const menu = recipes.filter(
    (r) => r.active && r.recipe_collection === "a_la_carte",
  );
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    const r = await supabase!.from("rch_dish_links").select("*").order("name");
    if (r.error) throw Error(r.error.message);
    setLinks(r.data as Link[]);
    setReady(true);
  }
  useEffect(() => {
    void run(load);
  }, []);
  const current = (onlyLinks ? links : rows).map((row) =>
    resolve(
      row,
      menu,
      links.find((l) => l.code === row.code),
    ),
  );
  const [weightUnit,setWeightUnit]=useState<WeightUnit|"">("");
  const { snapshot, errors, pending, incomplete } = preview(
    rows.map(r=>r.weighted?{...r,weightUnit:weightUnit||undefined}:r),
    current,
    recipes,
  );
  const sold = snapshot.dishes.filter((d) => d.stock < 0);
  const [checkedNames, setCheckedNames] = useState(false);
  const different = sold.filter(
    (d) =>
      d.recipeId &&
      current.some((l) => l.code === d.code && l.automatic) &&
      normalizeName(d.name) !== normalizeName(d.recipe),
  );
  const positive = rows.some((d) => d.stock > 0);
  async function open(file: File) {
    setRows([]);setWeightUnit("");
    setName("");
    setVerified(false);
    setCheckedNames(false);
    setQuery("");
    const parsed = await readDishes(file);
    await load();
    if (!locked) {
      const r = await supabase!.from("rch_dish_links").upsert(
        parsed.map((d) => resolve(d, menu)),
        { onConflict: "code", ignoreDuplicates: true },
      );
      if (r.error) throw Error(r.error.message);
      await load();
    }
    setRows(parsed);
    setName(file.name);
  }
  async function save() {
    if (!rows.length || !from || !to || from > to)
      throw Error("Carica il file e indica un periodo valido.");
    if (errors.size)
      throw Error("Verifica i piatti segnalati prima di salvare.");
    if (different.length && !checkedNames)
      throw Error("Spunta la conferma sotto «Stesso codice, nomi diversi» prima di salvare.");
    if (positive && !verified) throw Error("Verifica i saldi positivi.");
    const overlap = archive.find(
      (a) => a.dish_snapshot && a.id !== replace?.id && a.period_from <= to && a.period_to >= from,
    );
    if (overlap)
      throw Error(
        "Periodo sovrapposto a " +
          overlap.filename +
          ". Usa Sostituisci in Archivio.",
      );
    const canonical = JSON.stringify([
      "piatti",
      rows.map((d) => d.weighted && d.stock!==0 ? [d.code,d.stock,"peso"] : [d.code, d.stock]),
    ]);
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(canonical),
    );
    const payload = {
      filename,
      period_from: from,
      period_to: to,
      carte_covers: covers.trim() ? parseCarteCovers(covers) : null,
      file_hash: Array.from(new Uint8Array(hash), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join(""),
      rows: [],
      mappings: [],
      dish_snapshot: snapshot,
    };
    if (
      replace &&
      !confirm("Sostituire " + replace.filename + " con " + filename + "?")
    )
      return;
    const db = supabase!.from("rch_imports");
    const result = await (
      replace ? db.update(payload).eq("id", replace.id) : db.insert(payload)
    )
      .select()
      .single();
    if (result.error)
      throw Error(
        result.error.code === "23505"
          ? "File già importato."
          : result.error.code === "23P01"
            ? "Periodo già coperto."
            : result.error.message,
      );
    onSaved(result.data as RchImport);
  }
  return (
    <>
      {!onlyLinks && (
        <section className="panel rchControls">
          <h3>
            {replace
              ? "Sostituzione · " + replace.filename
              : "Consumi per piatto"}
          </h3>
          <p>
            Unità 4 · pezzi. Unità 0 · prodotti venduti a peso.
          </p>
          <label>
            File RCH
            <input
              disabled={busy || !ready}
              type="file"
              accept=".xlsx,.xls,.csv,.numbers"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void run(() => open(f));
              }}
            />
          </label>
          {sold.some(d=>d.weighted&&!d.excluded)&&<label>Unità delle quantità a peso nel file RCH
            <select value={weightUnit} onChange={e=>setWeightUnit(e.target.value as WeightUnit|"")}>
              <option value="">Seleziona unità</option>
              <option value="kg">Chilogrammi (kg)</option><option value="hg">Etti (hg)</option><option value="g">Grammi (g)</option>
            </select>
          </label>}
          <div className="reportDates">
            <label>
              Consumo dal
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              al
              <input
                type="date"
                min={from}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
          <div className="rchCoverField">
            <label>
              Coperti à la carte (facoltativo)
              <input
                inputMode="numeric"
                value={covers}
                onChange={(e) => setCovers(e.target.value)}
              />
            </label>
          </div>
          {replace && (
            <button className="secondary" onClick={cancel}>
              Annulla sostituzione
            </button>
          )}
          {filename && (
            <>
              <p>
                {filename} · {sold.length} piatti venduti su {rows.length} ·{" "}
                {sold.filter(d=>!d.weighted).reduce((a,d)=>a-d.stock,0)} porzioni
                {sold.some(d=>d.weighted)&&<> · {sold.filter(d=>d.weighted).length} prodotti a peso</>}
              </p>
              <p>
                {sold.filter((d) => d.recipeId && !d.excluded).length} associati
                · {pending} da associare ·{" "}
                {sold.filter((d) => d.excluded).length} esclusi · {incomplete}{" "}
                ricette incomplete · {snapshot.totals.length} ingredienti
              </p>
              {different.length > 0 && (
                <div className="authInfoBox">
                  <strong>Stesso codice, nomi diversi</strong>
                  <ul>
                    {different.map((d) => (
                      <li key={d.code}>
                        {d.code} · {d.name} → {d.recipe}
                      </li>
                    ))}
                  </ul>
                  <label className="cartePendingFilter">
                    <input
                      type="checkbox"
                      checked={checkedNames}
                      onChange={(e) => setCheckedNames(e.target.checked)}
                    />
                    Ho verificato le ricette associate per codice
                  </label>
                </div>
              )}
              {positive && (
                <label className="cartePendingFilter">
                  <input
                    type="checkbox"
                    checked={verified}
                    onChange={(e) => setVerified(e.target.checked)}
                  />
                  Ho verificato i saldi positivi. Sono esclusi dal consumo.
                </label>
              )}
            </>
          )}
        </section>
      )}
      {current.length > 0 && (
        <section className="panel tablePanel rchTablePanel">
          <div className="panelHead">
            <h3>Associazioni piatti</h3>
            <input
              type="search"
              placeholder="Cerca piatto o codice"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="responsiveTable">
            <table>
              <thead>
                <tr>
                  <th>Prodotto RCH</th>
                  {!onlyLinks && <th>Stock</th>}
                  <th>Ricetta à la carte</th>
                </tr>
              </thead>
              <tbody>
                {current
                  .map((l, i) => ({ l, i }))
                  .filter(({ i }) => onlyLinks || rows[i].stock !== 0)
                  .filter(({ l }) =>
                    normalizeName(l.code + " " + l.name).includes(
                      normalizeName(query),
                    ),
                  )
                  .map(({ l, i }) => (
                    <tr key={l.code}>
                      <td>
                        {l.code} · {l.name}
                        {errors.has(l.code) && (
                          <p role="alert">{errors.get(l.code)}</p>
                        )}
                      </td>
                      {!onlyLinks && (
                        <td>
                          {rows[i].stock} {rows[i].weighted ? weightUnit || "a peso" : "pz"}
                          {soldKg(snapshot.dishes[i])>0&&<small> · {amount({id:"",name:"",quantity:soldKg(snapshot.dishes[i]),unit:"kg"})}</small>}
                          {rows[i].stock > 0 ? " · Da verificare" : ""}
                        </td>
                      )}
                      <td>
                        {!onlyLinks && rows[i].weighted && snapshot.dishes[i].portion.filter(n=>n.unit==="kg").length>1 &&
                          <label>Ingrediente venduto a peso
                            <select value={rows[i].referenceId||""} onChange={e=>{
                              const referenceId=e.target.value;
                              setRows(old=>old.map(r=>r.code===l.code?{...r,referenceId}:r))
                            }}>
                              <option value="">Seleziona ingrediente</option>
                              {snapshot.dishes[i].portion.filter(n=>n.unit==="kg").map(n=><option key={n.id} value={n.id}>{n.name} · {amount(n)}</option>)}
                            </select>
                          </label>}
                        <Picker
                          link={l}
                          menu={menu}
                          disabled={busy || locked}
                          save={(patch) =>
                            void run(async () => {
                              const r = await supabase!
                                .from("rch_dish_links")
                                .upsert(patch, { onConflict: "code" })
                                .select()
                                .single();
                              if (r.error) throw Error(r.error.message);
                              setRows(old=>old.map(r=>r.code===l.code?{...r,referenceId:undefined}:r));
                              setCheckedNames(false);
                              setLinks((old) =>
                                old.map((x) => (x.code === l.code ? patch : x)),
                              );
                            })
                          }
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!onlyLinks && <Needs snapshot={snapshot} />}
          </div>
        </section>
      )}
      {onlyLinks && ready && !links.length && (
        <p>Carica il primo file dei piatti per popolare le associazioni.</p>
      )}
      {error && (
        <div className="errorBox" role="alert">
          {error}
        </div>
      )}
      {!onlyLinks && filename && from && to && archive.some(a=>!a.dish_snapshot && a.period_from<=to && a.period_to>=from) &&
        <p className="authInfoBox">Periodo già presente negli ingredienti. Puoi salvare entrambi i resoconti e scegliere la fonte in Vendite.</p>}
      {!onlyLinks && filename && (
        <div className="formActions">
          <button
            className="primary"
            disabled={busy}
            onClick={() => void run(save)}
          >
            {replace ? "Sostituisci resoconto" : "Salva resoconto"}
          </button>
        </div>
      )}
    </>
  );
}
