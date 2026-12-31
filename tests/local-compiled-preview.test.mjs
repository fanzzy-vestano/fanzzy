import assert from 'node:assert/strict';
import test from 'node:test';
import {compiledPreviewTarget,localCompiledAsset} from '../scripts/local-compiled-preview.mjs';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('compiled local preview preserves app, API, database and image routing on the same browser origin',()=>{
  const origin='http://127.0.0.1:3038';
  assert.deepEqual(compiledPreviewTarget('/admin?local-orders=all',origin),{port:3039,path:'/admin?local-orders=all'});
  assert.deepEqual(compiledPreviewTarget('/api/orders',origin),{port:3039,path:'/api/orders'});
  assert.deepEqual(compiledPreviewTarget('/local-db/rest/v1/store_settings?key=eq.orders',origin),{port:54349,path:'/rest/v1/store_settings?key=eq.orders'});
  assert.deepEqual(compiledPreviewTarget('/images/offline-snapshot/file.webp',origin),{port:54349,path:'/images/file.webp'});
  assert.deepEqual(compiledPreviewTarget('/fanzzy-mark.png?v=original',origin),{port:3039,path:'/fanzzy-mark.png?v=original'});
});
test('compiled local preview cannot proxy absolute production URLs or run on a live origin',()=>{
  for(const [path,origin]of[['https://fanzzy.in/admin','http://127.0.0.1:3038'],['//example.com/','http://127.0.0.1:3038'],['/api/orders','https://fanzzy.in']])assert.throws(()=>compiledPreviewTarget(path,origin),/Loopback/);
});
test('compiled public assets use filesystem paths on Windows and cannot expose parent or hidden files',()=>{
  const root=mkdtempSync(join(tmpdir(),'fanzzy-public-assets-'));mkdirSync(join(root,'assets'));
  writeFileSync(join(root,'assets','app-hash.js'),'export const loaded=true;');writeFileSync(join(root,'.env'),'private');
  const asset=localCompiledAsset(root,'/assets/app-hash.js');assert.equal(asset.type,'application/javascript');assert.equal(asset.size,25);
  for(const path of ['/assets/no-file.js','/../secret.js','/%2e%2e/secret.js','/.env','/assets\\app-hash.js','/assets'])assert.equal(localCompiledAsset(root,path),null);
});
