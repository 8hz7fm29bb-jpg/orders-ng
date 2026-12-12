const assert = require("node:assert/strict"),
  fs = require("fs"),
  ts = require("typescript"),
  vm = require("vm"),
  X = require("xlsx");
const source = ts.transpileModule(fs.readFileSync("lib/rch.ts", "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText;
const context = {
  exports: {},
  require,
  TextEncoder,
  Uint8Array,
  crypto: require("node:crypto").webcrypto,
};
vm.runInNewContext(source, context);
const { parseStock, rchConsumption, compatible } = context.exports;
const raw = process.argv[2]
  ? X.utils.sheet_to_json(X.readFile(process.argv[2]).Sheets.stock, {
      header: 1,
    })
  : [
      ["id", "nome", "unita'", "quantità", "soglia", "prodotto"],
      [231, "Pinsa", 4, -1880, 0, 5],
      [231, "Pinsa", 4, -1880, 0, 6],
      [250, "Mascarpone", 1, -42380, 0, 73],
      [350, "Vini bianchi", 4, -20, 0, 1],
      [351, "Zero", 1, 0, 0, 1],
    ];
const rows = parseStock(raw);
assert.equal(rows.length, process.argv[2] ? 137 : 4);
assert.equal(rows.find((r) => r.name === "Pinsa").quantity, -1880);
assert.throws(
  () => parseStock([raw[0], raw[1], [...raw[1].slice(0, 3), -10, 0, 5]]),
  /discordanti/,
);
assert.throws(
  () => parseStock([raw[0], [1, "Test", 7, -1, 0, 0]]),
  /non valida/,
);
assert.equal(compatible(4, "kg"), false);
assert.equal(compatible(1, "kg"), true);
const mappings = rows.map((r) => ({
  ...r,
  ingredient_id: String(r.rch_id),
  excluded: r.name.startsWith("Vini "),
}));
const consumption = rchConsumption({ rows, mappings });
assert.equal(consumption.find((r) => r.name === "Mascarpone").quantity, 42.38);
assert.equal(consumption.find((r) => r.name === "Pinsa").quantity, 1880);
assert.equal(
  consumption.some((r) => r.name.startsWith("Vini ")),
  false,
);
assert.equal(
  consumption.some((r) => r.quantity <= 0),
  false,
);
const small = parseStock([
  raw[0],
  [1, "A", 1, "-1.250,5", 0, 1],
  [1, "A", 1, "-1.250,5", 0, 2],
  [2, "B", 3, -2500, 0, 1],
  [3, "C", 4, 10, 0, 1],
]);
assert.equal(small.length, 3);
const c = rchConsumption({
  rows: small,
  mappings: small.map((r) => ({
    ...r,
    ingredient_id: "same",
    excluded: false,
  })),
});
assert.equal(c[0].quantity, 1.2505);
assert.equal(c[1].quantity, 2.5);
assert.equal(c.length, 2);
console.log(
  "PASS: real Numbers file, deduplication, conflict rejection, unit validation, conversions, wine exclusions, non-consumption balances.",
);
// Saved mappings remain reusable across compatible units; never guess ambiguous names.
const { exactRchMatch, needsPieceWeight, mappingCompatible, validRchMapping } = context.exports;
const row = { rch_id: 10, name: 'Nòci', unit_code: 1, quantity: -500 };
const ingredient = { id: 'noci', name: 'Noci', active: true, unit: { code: 'kg' } };
assert.equal(exactRchMatch(row, [ingredient]), 'noci');
assert.equal(exactRchMatch(row, [ingredient, { ...ingredient, id: 'duplicate' }]), null);
assert.equal(exactRchMatch(row, [{ ...ingredient, unit: { code: 'pz' } }]), null);
assert.equal(exactRchMatch(row, [{ ...ingredient, active: false }]), null);
const base = { rch_id: 10, name: 'Noci', unit_code: 1, ingredient_id: 'noci', excluded: false };
assert.equal(validRchMapping(row, base, ingredient), true);
assert.equal(validRchMapping(row, { ...base, unit_code: 4, excluded: true }), true);
assert.equal(validRchMapping(row, { ...base, unit_code: 4 }, ingredient), false);
assert.equal(validRchMapping(row, base, { ...ingredient, active: false }), false);
assert.equal(needsPieceWeight(4, 'kg'), true);
assert.equal(needsPieceWeight(3, 'kg'), false);
const conversion = { ...base, grams_per_piece: 50, target_unit: 'pz' };
assert.equal(mappingCompatible(conversion, 'pz'), true);
assert.equal(mappingCompatible({ ...conversion, grams_per_piece: 0 }, 'pz'), false);
assert.equal(mappingCompatible({ ...conversion, grams_per_piece: Infinity }, 'pz'), false);
assert.equal(mappingCompatible(conversion, 'g'), true);
const pieceResult = rchConsumption({ rows: [row], mappings: [conversion] });
assert.equal(pieceResult[0].quantity, 10);
assert.equal(pieceResult[0].unit, 'pz');
const weightResult = rchConsumption({ rows: [{ ...row, unit_code: 4, quantity: -3 }], mappings: [{ ...conversion, unit_code: 4, target_unit: 'kg' }] });
assert.equal(weightResult[0].quantity, 0.15);
assert.equal(weightResult[0].unit, 'kg');
assert.throws(() => rchConsumption({ rows: [row], mappings: [{ ...conversion, grams_per_piece: null }] }), /Conversione/);
console.log('PASS: exact unique matching, excluded unit changes, active ingredients, confirmed piece/weight conversions and historical snapshots.');

const salesModule = {exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync("lib/rchSales.ts", "utf8"), {
  compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
}).outputText, salesModule);
const {ranking} = salesModule.exports;
const estimate = (rows, config) => salesModule.exports.estimate(rows,config,rows.map(r=>({rch_id:r.rch_id,ingredient_id:String(r.rch_id)})));
const line = (id,quantity,code)=>({ingredient_id:String(id),quantity,unit:{code}});
const sample = [
  ["id","nome","unita","quantità","prodotto"],
  [1,"Base",4,-11,8], [1,"Base",4,-11,5], [1,"Base",4,-11,5],
  [2,"Ripieno",1,-450,5], [3,"Salsa",1,-45,5], [4,"Extra",1,-10,77]
];
const stock = parseStock(sample);
assert.deepEqual([...stock[0].product_codes],[8,5]);
const settings = {
  dishes:[
    {rch_product_code:8,name:"Classica",standard_portions:1,recipe_ingredients:[line(1,1,"pz")]},
    {rch_product_code:5,name:"Variante",standard_portions:2,recipe_ingredients:[line(2,0.2,"kg"),line(3,30,"g")]}
  ],
  rules:{8:[1],5:[2,3]},subtract:{8:[5]},
  links:Object.fromEntries(stock.map(r=>[r.rch_id,{name:r.name,unit:r.unit_code,codes:r.product_codes}]))
};
const current=estimate(stock,settings);
const old=estimate(stock.map(({product_codes,...r})=>r),settings);
assert.equal(current.sales.get(5).quantity,3);
assert.equal(current.sales.get(8).quantity,8);
assert.equal(current.missing.length,1);
assert.equal(old.legacy,true);
assert.equal(ranking([current,old])[0].quantity,16);
assert.equal(current.sales.get(8).quantity,8);
const emptyCodes=estimate(stock.map(r=>({...r,product_codes:[]})),settings);
assert.equal(emptyCodes.sales.get(8).quantity,8);
assert.equal(emptyCodes.legacy,true);
assert.equal(estimate(stock.map(r=>({...r,name:"Altro",product_codes:[]})),settings).sales.size,0);
assert.equal(estimate(stock.map(r=>({...r,product_codes:[77]})),settings).sales.size,0);
const periods=[[1,8,false],[9,11,false],[7,12,true],[13,15,false]].map(([a,b,d],i)=>({report:{id:String(i),period_from:a,period_to:b,dish_snapshot:d?{}:null}}))
const pick=(prefer,skip=[])=>salesModule.exports.selectPeriods(periods,skip,prefer).selected.map(x=>x.report.id).join()
assert.equal(pick(true),"2,3")
assert.equal(pick(false),"0,1,3")
assert.equal(pick(true,["2"]),"0,1,3")
assert.equal(estimate(stock.filter(r=>r.rch_id!==3),settings).sales.get(5).quantity,5);
assert.equal(estimate(stock,{...settings,dishes:settings.dishes.slice(0,1)}).sales.has(8),false);
console.log("PASS: product links, reference matching, guide doses, variants and period ranking.");

const {parseCarteCovers} = context.exports;
for (const value of ["", " ", "-1", "3.5", "1,5", "1e2", "2147483648"])
  assert.throws(()=>parseCarteCovers(value), /coperti/);
assert.equal(parseCarteCovers("0"),0);
assert.equal(parseCarteCovers(" 125 "),125);
console.log("PASS: missing, zero, invalid and valid à la carte covers.");

const {salesPerHundred} = salesModule.exports;
assert.equal(salesPerHundred(3, 100), "3/100");
assert.equal(salesPerHundred(213, 477), "44,7/100");
assert.equal(salesPerHundred(0, 100), "0/100");
assert.equal(salesPerHundred(1, 0), "—");
assert.equal(salesPerHundred(1, null), "—");
assert.equal(salesPerHundred(undefined, 20), "—");

assert.equal(salesModule.exports.estimate(stock,settings,[]).sales.size,0);
assert.equal(estimate(stock,{...settings,dishes:[{...settings.dishes[0],recipe_ingredients:[]},settings.dishes[1]]}).sales.has(8),false);
