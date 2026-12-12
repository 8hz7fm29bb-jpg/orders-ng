"use client";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import type { RchImport } from "@/lib/rch";
import { estimate, ranking, salesPerHundred, type Settings, type Dish } from "@/lib/rchSales";

const date = (s: string) => s.split("-").reverse().join("/");
const period = (r: RchImport) =>
  date(r.period_from) + " – " + date(r.period_to);
const percent = (q: number, total: number) =>
  (total ? q / total : 0).toLocaleString("it-IT", {
    style: "percent",
    minimumFractionDigits: 1,
  });

type Config = { settings: Settings; revision: number };
export function RchSales({
  imports,
  readOnly,
}: {
  imports: RchImport[];
  readOnly: boolean;
}) {
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [skip, setSkip] = useState<string[]>([]);
  const [code, setCode] = useState(0);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    let active = true;
    supabase!
      .from("rch_sales_config")
      .select("settings,revision")
      .eq("id", 1)
      .single()
      .then(({ data, error }) => {
        if (!active) return;
        if (error)
          setError("Menu RCH non disponibile. Riapri Vendite per riprovare.");
        else setConfig(data as Config);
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
              ...estimate(report.rows, config.settings),
            }))
        : [],
    [imports, config],
  );
  if (!config) return <p role="status">{error || "Caricamento vendite…"}</p>;
  const menu = config.settings.dishes
    .filter((d) => d.code)
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  const dish = menu.find((d) => d.code === code);
  const start = from || reports[0]?.report.period_from || "";
  const end = to || reports.at(-1)?.report.period_to || "";
  const available = reports.filter(
    ({ report: r }) => r.period_from >= start && r.period_to <= end,
  );
  const selected = available.filter(({ report: r }) => !skip.includes(r.id));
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
        [null, "Totale porzioni stimate", total],
        [selected.map((s) => period(s.report)).join(" · ")],
        [
          "Codice RCH",
          dish ? "Periodo" : "Piatto",
          "Porzioni",
          "Nota sul calcolo",
        ],
        ...lines,
      ]);
      sheet["!cols"] = [19, 38, 14, 62].map((wch) => ({ wch }));
      sheet["!merges"] = ["A1:D1", "A3:D3"].map((s) => X.utils.decode_range(s));
      const book = X.utils.book_new();
      X.utils.book_append_sheet(book, sheet, "Vendite per piatto");
      X.writeFile(book, "Officina22_Vendite.xlsx");
      setError("");
    } catch {
      setError("Esportazione Excel non riuscita. Riprova.");
    }
  }
  if (editing)
    return (
      <MenuEditor
        config={config}
        close={(next) => {
          if (next) setConfig(next);
          setEditing(false);
          setCode(0);
        }}
      />
    );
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
        {!readOnly && (
          <button className="secondary" onClick={() => setEditing(true)}>
            Menu ricettato RCH
          </button>
        )}
        <button
          className="primary"
          disabled={!selected.length || (!dish && !totals.length)}
          onClick={download}
        >
          Esporta Excel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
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
            {period(r)}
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
            <dt>Porzioni stimate</dt>
            <dd>{total.toLocaleString("it-IT")}</dd>
            <dt>Coperti à la carte</dt>
            <dd>{missingCovers ? "—" : covers.toLocaleString("it-IT")}</dd>
          </dl>
          {missingCovers > 0 && (
            <p>Totale coperti non disponibile. Resoconti da completare in Archivio: {missingCovers}</p>
          )}
          {selected.some((s) => s.legacy) && (
            <p>
              Per i resoconti senza codici prodotto usiamo le associazioni del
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
                  <th>Porzioni</th>
                  {!dish && <th>Quota</th>}
                  <th className="salesRatio" title="Porzioni stimate ogni 100 coperti à la carte">Vendite/coperti</th>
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
                        <td>{row?.note ?? "Stima non disponibile"}</td>
                      </tr>
                    ))
                  : totals.map((t) => (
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

function MenuEditor({
  config,
  close,
}: {
  config: Config;
  close: (c?: Config) => void;
}) {
  const dishes = config.settings.dishes;
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<Dish>(dishes[0]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const fixed = !!config.settings.rules[dishes[index]?.code];
  async function save() {
    if (
      !draft.name.trim() ||
      !Number.isSafeInteger(draft.code) ||
      draft.code < 0 ||
      !draft.ingredients.length ||
      draft.ingredients.some(
        (p) => !p.name.trim() || !Number.isFinite(p.dose) || p.dose <= 0,
      )
    )
      return setError("Verifica nome, codice, ingredienti e dosi.");
    if (
      draft.code &&
      dishes.some((d, i) => i !== index && d.code === draft.code)
    )
      return setError("Codice RCH già assegnato.");
    const updated = [...dishes];
    updated[index] = draft;
    const next = {
      settings: { ...config.settings, dishes: updated },
      revision: config.revision + 1,
    };
    setBusy(true);
    const result = await supabase!
      .from("rch_sales_config")
      .update(next)
      .eq("id", 1)
      .eq("revision", config.revision)
      .select("revision")
      .single();
    setBusy(false);
    if (result.error)
      setError(
        "Salvataggio non riuscito. Riapri Vendite per controllare eventuali modifiche concorrenti.",
      );
    else close(next);
  }
  return (
    <section className="panel rchControls salesRch">
      <h3>Menu ricettato RCH</h3>
      <p>
        Le dosi di Converter valgono per tutti i periodi. Le modifiche
        ricalcolano le stime e lasciano invariato il ricettario di Orders. I
        codici con regole dedicate sono fissi.
      </p>
      <select
        aria-label="Ricetta"
        value={index}
        onChange={(e) => {
          const i = Number(e.target.value);
          setIndex(i);
          setError("");
          setDraft(
            dishes[i] ?? { code: 0, name: "", category: "", ingredients: [] },
          );
        }}
      >
        {dishes.map((d, i) => (
          <option key={i} value={i}>
            {d.name} · {d.code || "senza codice"}
          </option>
        ))}
        <option value={dishes.length}>+ Nuovo piatto</option>
      </select>
      <label>
        Piatto
        <input
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </label>
      <label>
        Categoria
        <input
          value={draft.category}
          onChange={(e) => setDraft({ ...draft, category: e.target.value })}
        />
      </label>
      <label>
        Codice RCH
        <input
          type="number"
          disabled={fixed}
          min="1"
          value={draft.code || ""}
          onChange={(e) => setDraft({ ...draft, code: Number(e.target.value) })}
        />
      </label>
      {draft.ingredients.map((p, i) => {
        const change = (patch: Partial<typeof p>) =>
          setDraft({
            ...draft,
            ingredients: draft.ingredients.map((x, j) =>
              j === i ? { ...x, ...patch } : x,
            ),
          });
        return (
          <div key={i} className="rchActions">
            <input
              aria-label="Ingrediente"
              placeholder="Ingrediente"
              value={p.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            <input
              aria-label="Dose per porzione"
              type="number"
              step="any"
              value={p.dose || ""}
              onChange={(e) => change({ dose: Number(e.target.value) })}
            />
            <select
              aria-label="Unità"
              value={p.unit}
              onChange={(e) => change({ unit: e.target.value })}
            >
              {["gr", "kg", "pz"].map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
            <button
              className="secondary"
              onClick={() =>
                setDraft({
                  ...draft,
                  ingredients: draft.ingredients.filter((_, j) => i !== j),
                })
              }
            >
              Rimuovi
            </button>
          </div>
        );
      })}
      {error && <p role="alert">{error}</p>}
      <div className="rchActions">
        <button
          className="secondary"
          onClick={() =>
            setDraft({
              ...draft,
              ingredients: [
                ...draft.ingredients,
                { name: "", dose: 1, unit: "gr" },
              ],
            })
          }
        >
          Aggiungi ingrediente
        </button>
        <button className="secondary" disabled={busy} onClick={() => close()}>
          Annulla
        </button>
        <button className="primary" disabled={busy} onClick={save}>
          Salva e ricalcola
        </button>
      </div>
    </section>
  );
}
