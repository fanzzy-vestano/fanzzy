import assert from 'node:assert/strict';
import test from 'node:test';
import {localPreviewNavigationRedirect} from '../scripts/isolated-audit-plugin.mjs';

const origin='http://localhost:3038';
const navigation=(url, host='127.0.0.1:3038')=>({method:'GET',url,headers:{host,accept:'text/html,application/xhtml+xml'}});

test('local admin navigation preserves the explicit test-order view on the canonical loopback origin',()=>{
  assert.equal(localPreviewNavigationRedirect(navigation('/admin?local-orders=all'),origin),origin+'/admin?local-orders=all&local-origin=localhost');
  assert.equal(localPreviewNavigationRedirect(navigation('/'),origin),origin+'/?local-origin=localhost');
  assert.equal(localPreviewNavigationRedirect(navigation('/pos'),origin),origin+'/pos?local-origin=localhost');
  assert.equal(localPreviewNavigationRedirect(navigation('/admin?local-orders=all&local-origin=localhost'),origin),null);
  assert.equal(localPreviewNavigationRedirect(navigation('/admin','localhost:3038'),origin),null);
});

test('canonical local navigation cannot redirect APIs, assets, mutations, external hosts or production origins',()=>{
  for(const request of [navigation('/api/orders'),navigation('/local-db/rest/v1/orders'),navigation('/fanzzy-mark.png'),navigation('/assets/app.js'),navigation('//example.com/admin'),navigation('/admin','example.com:3038'),navigation('/admin','127.0.0.1:3039'),{...navigation('/admin'),method:'POST'},{...navigation('/admin'),headers:{host:'127.0.0.1:3038',accept:'application/json'}}]) {
    assert.equal(localPreviewNavigationRedirect(request,origin),null);
  }
  assert.equal(localPreviewNavigationRedirect(navigation('/admin'),'https://fanzzy.in'),null);
});
