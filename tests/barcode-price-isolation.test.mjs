import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const catalogSource = readFileSync(new URL('../lib/supabase/catalog.ts', import.meta.url), 'utf8');
const catalogAst = ts.createSourceFile('catalog.ts', catalogSource, ts.ScriptTarget.Latest, true);
const updater = catalogAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'updateCatalogProductBarcode');
const compiled = ts.transpileModule(updater.getText(catalogAst).replace(/^export /, '') + '\nreturn updateCatalogProductBarcode;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const adminSource = readFileSync(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
const adminAst = ts.createSourceFile('admin.tsx', adminSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let sync;
function visit(node) { if(ts.isVariableDeclaration(node) && node.name.getText(adminAst)==='saveProductBarcodes') sync=node.getText(adminAst); ts.forEachChild(node,visit); }
visit(adminAst);

test('barcode repair changes only the identifier and preserves decimal prices, cost and current stock', async () => {
  const row={sku:'SYNTHETIC',price:661.5,cost:220.25,stock:4,barcode:null,status:'Published',customer_visible:false};
  const before=structuredClone(row), patches=[];
  const client={from(table){assert.equal(table,'products');return {update(patch){patches.push(patch);return {async eq(key,value){assert.equal(key,'sku');assert.equal(value,row.sku);Object.assign(row,patch);return {error:null}}}}}}};
  const update = new Function('supabase','asError',compiled)(client,error=>error);
  assert.equal(await update('SYNTHETIC','12345'),null);
  assert.deepEqual(patches,[{barcode:'12345'}]);
  assert.deepEqual(row,{...before,barcode:'12345'});
  assert.ok(await update('SYNTHETIC','invalid') instanceof Error);
  assert.equal(patches.length,1);
});
test('actual admin barcode synchronization cannot upsert rounded catalog rows', async () => {
  const writes=[], rows=[{sku:'SYNTHETIC',barcode:'12345',price:'₹662',cost:'₹220.25',stock:4}];
  const js=ts.transpileModule(`const ${sync}; return saveProductBarcodes;`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const save=new Function('saveStoreSetting','updateCatalogProductBarcode','saveCatalogProduct',js)(
    async (key,value)=>writes.push({key,value:JSON.parse(value)}),
    async (sku,barcode)=>writes.push({sku,barcode}),
    async ()=>assert.fail('Barcode synchronization must not save a product row'),
  );
  await save(rows);
  assert.deepEqual(writes,[{key:'productBarcodes',value:{SYNTHETIC:'12345'}},{sku:'SYNTHETIC',barcode:'12345'}]);
});
