import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function fixture(options={}) {
  class CheckoutError extends Error {constructor(message,status=409){super(message);this.status=status;}}
  const order={id:'#FZ-DISMISS',userId:'customer',paymentStatus:'pending',inventoryReserved:true,razorpayOrderId:'order_fixture'};
  const attempt={state:'bound',provider_order_id:'order_fixture',receipt:'FZ-DISMISS',amount:100,token:'fixture-token'};
  const proof={id:'order_fixture',amount:100,amount_paid:0,amount_due:100,currency:'INR',receipt:'FZ-DISMISS',status:'created',notes:{fanzzy_order_id:order.id,fanzzy_attempt:attempt.token},...options.proof};
  const calls=[];
  const rpc=async(action,id,actor,data)=>{calls.push({action,id,actor,data});if(action==='list')return [{...order,...options.order}];if(action==='attempt')return options.attempt===null?null:{...attempt,...options.attempt};if(action==='release_unpaid'||action==='release')return {...order,inventoryReleased:true};throw Error('Unexpected RPC '+action);};
  const exports={};
  const sandbox={exports,module:{exports},Buffer,AbortSignal,process:{env:{}},require:name=>{
    if(name==='./transactional-checkout')return {CheckoutError,checkoutRpc:rpc};
    if(name==='./razorpay-payment-sync')return {finalizeRazorpayPayment:async(payment)=>{calls.push({action:'capture',payment});return {...order,paymentStatus:'paid',inventoryAdjusted:true};}};
    throw Error('Unmocked import '+name);
  },fetch:async url=>{
    calls.push({url});if(options.networkError)throw Error('Network unavailable');
    return Response.json(String(url).endsWith('/payments')?(options.payments||{count:0,items:[]}):proof);
  }};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../lib/razorpay-provider.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox);
  return {api:exports,calls,order};
}
test('dismissal checks the bound provider order and unpaid payments before releasing stock',async()=>{
  const f=fixture();const result=await f.api.releaseUnpaidRazorpayInventory(f.order.id,'customer');
  assert.equal(result.inventoryReleased,true);
  assert.deepEqual(f.calls.map(c=>c.action||c.url.split('/v1/')[1]),['list','attempt','orders/order_fixture','orders/order_fixture/payments','release_unpaid']);
  assert.equal(f.calls.at(-1).actor,'customer');assert.equal(f.calls.at(-1).data.providerOrderId,'order_fixture');
});
test('dismissal cannot inspect or release another customer order',async()=>{
  const f=fixture();await assert.rejects(()=>f.api.releaseUnpaidRazorpayInventory(f.order.id,'other'),/belong/);assert.equal(f.calls.length,1);
});
for(const options of [
  {attempt:{state:'ambiguous'}},{attempt:{provider_order_id:'order_other'}},{proof:{id:'order_other'}},
  {proof:{amount:200}},{proof:{amount_paid:100,status:'paid'}},{proof:{amount_due:0}},
  {payments:{count:1,items:[]}},{payments:{count:1,items:[{order_id:'order_other',status:'failed'}]}},
  {payments:{count:1,items:[{order_id:'order_fixture',status:'authorized'}]}},
  {payments:{count:1,items:[{order_id:'order_fixture',status:'created'}]}},{networkError:true},
]) test('uncertain, mismatched or in-flight payment retains stock: '+JSON.stringify(options),async()=>{
  const f=fixture(options);await assert.rejects(()=>f.api.releaseUnpaidRazorpayInventory(f.order.id,'customer'));assert.equal(f.calls.some(c=>c.action==='release_unpaid'),false);
});
test('a failed bank attempt can be released after current unpaid provider proof',async()=>{
  const f=fixture({proof:{status:'attempted'},payments:{count:1,items:[{order_id:'order_fixture',status:'failed'}]}});
  assert.equal((await f.api.releaseUnpaidRazorpayInventory(f.order.id,'customer')).inventoryReleased,true);
});
test('capture discovered during dismissal confirms payment instead of restoring sold stock',async()=>{
  const f=fixture({proof:{status:'paid',amount_paid:100,amount_due:0},payments:{count:1,items:[{id:'pay_fixture',order_id:'order_fixture',status:'captured',captured:true,amount:100,currency:'INR'}]}});
  assert.equal((await f.api.releaseUnpaidRazorpayInventory(f.order.id,'customer')).paymentStatus,'paid');
  assert.equal(f.calls.filter(c=>c.action==='capture').length,1);assert.equal(f.calls.some(c=>c.action==='release_unpaid'),false);
});
test('already released or paid order does not restore stock again',async()=>{
  for(const order of [{inventoryReleased:true},{paymentStatus:'paid'}]) {const f=fixture({order});await f.api.releaseUnpaidRazorpayInventory(f.order.id,'customer');assert.equal(f.calls.length,1);}
});
test('reconciliation still discovers late captured payments on released reservations',async()=>{
  const f=fixture({order:{inventoryReleased:true},payments:{count:1,items:[{id:'pay_late',order_id:'order_fixture',status:'captured',captured:true,currency:'INR'}]}});
  assert.equal((await f.api.reconcileRazorpayAttempts()).captured,1);assert.equal(f.calls.filter(c=>c.action==='capture').length,1);
});
