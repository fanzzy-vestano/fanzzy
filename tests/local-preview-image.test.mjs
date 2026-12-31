import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const compiled=ts.transpileModule(readFileSync(new URL('../lib/local-preview-image.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api={};new Function('exports',compiled)(api);
const context={environment:'local-test',databaseUrl:'http://localhost:3038/local-db'};
const path='/local-db/storage/v1/object/public/fanzzy-assets/products/local-photo.jpg';

test('local uploaded photos render on the current origin without changing the saved product or variant URL',()=>{
  const product={image:'http://127.0.0.1:3038'+path,variants:[{image:'http://localhost:3038'+path}]};
  const before=structuredClone(product);
  assert.equal(api.localPreviewImageSource(product.image,context),path);
  assert.equal(api.localPreviewImageSource(product.variants[0].image,context),path);
  assert.deepEqual(product,before);
});

test('image display compatibility leaves production URLs, other ports, private storage and non-images unchanged',()=>{
  for(const source of ['',undefined,path,'data:image/png;base64,fixture','https://example.com/photo.jpg','http://127.0.0.1:3039'+path,'http://user:pass@127.0.0.1:3038'+path,'http://localhost:3038/local-db/storage/v1/object/private/fanzzy-assets/products/photo.jpg','http://localhost:3038/api/orders','http://localhost:3038/local-db/storage/v1/object/public/fanzzy-assets/products/code.js']) assert.equal(api.localPreviewImageSource(source,context),source);
  const source='http://127.0.0.1:3038'+path;
  for(const patch of [{environment:'production'},{environment:''},{databaseUrl:'https://example.supabase.co'},{databaseUrl:'http://localhost:3038/not-local-db'}]) assert.equal(api.localPreviewImageSource(source,{...context,...patch}),source);
});
