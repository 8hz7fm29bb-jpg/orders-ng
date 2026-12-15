const assert = require("node:assert/strict"),
  X = require("xlsx"),
  ts = require("typescript"),
  fs = require("fs");
require.extensions[".ts"] = (m, p) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(p, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText,
    p,
  );
const {
  parseDishes,
  readDishes,
  resolve,
  preview,
  directSales,
} = require("../lib/dishStock.ts");
const { rchConsumption } = require("../lib/rch.ts");
const header = ["id", "nome", "unita'", "quantità", "soglia", "prodotto"];
const sample = [
  header,
  [100, "Piatto", 4, -8, 0, 8],
  [101, "Inattivo", 4, 0, 0, 0],
  [102, "Peso", 0, 0, 0, 17],
];
assert.deepEqual(
  parseDishes(sample).filter((d) => d.stock < 0),
  [{ name: "Piatto", code: 8, stock: -8 }],
);
assert.throws(
  () => parseDishes([...sample, [103, "Peso", 1, -1, 0, 18]]),
  /unità/,
);
assert.throws(() =>
  parseDishes([...sample, [104, "Senza codice", 4, -1, 0, 0]]),
);
assert.throws(
  () => parseDishes([...sample, [100, "Ripetuto", 4, -1, 0, 9]]),
  /ripetuto/,
);
const grid = [
  ["Codice RCH", "Prodotto", "Stock"],
  [1024, "Raviolo", "−5"],
  [1032, "Chitarrina", -8],
  [1045, "Tartare", -3],
  [88, "Altro", 2],
  [89, "Zero", 0],
];
const rows = parseDishes(grid);
assert.throws(() => parseDishes([...grid, grid[1]]), /duplicato/);
assert.throws(() => parseDishes([grid[0], [1, "Piatto", -1.1]]));
const line = (id, quantity, code = "g") => ({
  ingredient_id: id,
  ingredient: { id, name: id, active: true },
  unit: { code },
  quantity,
});
const base = (id, ingredients, links = []) => ({
  id,
  name: id,
  active: true,
  recipe_collection: "preparations",
  recipe_ingredients: ingredients,
  recipe_preparations: links,
});
const ref = (preparation_id, quantity_grams) => ({
  preparation_id,
  quantity_grams,
});
const recipes = grid.slice(1, 4).map(([code, name], i) => ({
  ...base(name, [line("Olio", [20, 10, 10][i])]),
  rch_product_code: code,
  recipe_collection: "a_la_carte",
  standard_portions: i ? 1 : 2,
}));
recipes[0].recipe_ingredients.push(line("Pasta", 360));
recipes[0].recipe_preparations = [ref("Salsa", 240)];
recipes.push(
  base("Salsa", [], [ref("Base", 300)]),
  base("Base", [line("Pomodori", 1, "kg")]),
);
const links = rows.map((r) => resolve(r, recipes));
const result = preview(rows, links, recipes);
assert.equal(result.errors.size, 0);
const snap = JSON.parse(JSON.stringify(result.snapshot));
assert.deepEqual(
  rchConsumption({ dish_snapshot: snap }).map((n) => n.quantity),
  [0.16, 0.9, 0.6],
);
assert.equal(directSales(snap).sales.get(1024).quantity, 5);
assert.equal(directSales(snap).sales.size, 3);
const raviolo = rows.find((r) => r.code === 1024);
assert.equal(resolve(raviolo, [...recipes, recipes[0]]).recipe_id, null);
assert.equal(
  resolve(raviolo, recipes, {
    ...raviolo,
    automatic: false,
    recipe_id: null,
    excluded: true,
  }).excluded,
  true,
);
assert.equal(preview(rows, [], recipes).pending, 3);
recipes[0].recipe_ingredients[1].quantity = 10;
assert.equal(rchConsumption({ dish_snapshot: snap })[1].quantity, 0.9);
recipes[4].recipe_preparations.push(ref("Salsa", 10));
assert.match(preview(rows, links, recipes).errors.get(1024), /circolare/);
const book = X.utils.book_new();
X.utils.book_append_sheet(book, X.utils.aoa_to_sheet(grid), "Stock");
readDishes(
  new File([X.write(book, { type: "buffer", bookType: "xlsx" })], "stock.xlsx"),
)
  .then((data) => {
    assert.deepEqual(data, rows);
    console.log(
      "PASS: stock XLSX, associazioni, porzioni, basi annidate, cicli, storico, aggregatore e vendite",
    );
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });

for (const [stock,weightUnit] of [["−0,250","kg"],[-2.5,"hg"],[-250,"g"]]) {
 const [row]=parseDishes([header,[557,"Entrecote",0,stock,0,450]])
 const recipe={...base("Entrecote",[line("Carne",200)]),standard_portions:1,recipe_collection:"a_la_carte",rch_product_code:450}
 const check=(r)=>preview([r],[resolve(r,[recipe])],[recipe])
 assert.equal(row.weighted,true)
 assert.equal(row.weightUnit,"kg")
 if(stock==="−0,250") assert.equal(check(row).snapshot.totals[0].quantity,0.25)
 const result=check({...row,weightUnit})
 assert.equal(result.errors.size,0)
 assert.equal(result.snapshot.totals[0].quantity,0.25)
 assert.equal(directSales(result.snapshot).sales.size,0)
 recipe.recipe_ingredients.push(line("Olio",10))
 assert.equal(check({...row,weightUnit}).errors.size,1)
 assert.equal(check({...row,weightUnit,referenceId:"Carne"}).snapshot.totals[1].quantity,0.0125)
}
assert.throws(()=>parseDishes([header,[1,"Test",null,-1,0,1]]))
assert.throws(()=>parseDishes([header,[1,"Test",4,-1.5,0,1]]))
console.log("PASS: prodotti a peso, decimali, dosi e separazione dalle porzioni")

{
  const item = {code:176,name:"Bevanda",stock:-3};
  const link = {...resolve(item,[]),automatic:false,stock_only:true};
  const result = preview([item],[resolve(item,[],link)],[]);
  assert.equal(result.errors.size,0);
  assert.equal(result.snapshot.totals[0].quantity,3);
  assert.equal(result.snapshot.totals[0].unit,"pz");
  assert.equal(directSales(result.snapshot).sales.get(176).quantity,3);
  assert.equal(resolve({...item,name:"Altro"},[],link).stock_only,false);
  const kg = preview([{...item,weighted:true,weightUnit:"kg",stock:-0.25}],[link],[]);
  assert.equal(kg.snapshot.totals[0].quantity,0.25);
  assert.equal(directSales(kg.snapshot).sales.size,0);
  assert.equal(preview([item],[{...link,stock_only:false,excluded:true}],[]).snapshot.totals.length,0);
}
