import assert from "node:assert/strict";
import test from "node:test";
import { createCatalogRefreshQueue, withCatalogTimeout } from "../lib/catalog-refresh.ts";

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test("overlapping catalog events share a request and perform one final refresh", async () => {
  const gate = deferred();
  let calls = 0;
  const queue = createCatalogRefreshQueue(async () => { calls++; if (calls === 1) await gate.promise; }, assert.fail);
  const first = queue.run();
  assert.equal(queue.run(), first);
  assert.equal(queue.run(), first);
  assert.equal(calls, 1);
  gate.resolve();
  await first;
  assert.equal(calls, 2);
  await queue.run();
  assert.equal(calls, 3);
});

test("a failed refresh releases the queue and can be retried", async () => {
  const errors = [];
  let calls = 0;
  const queue = createCatalogRefreshQueue(async () => { if (++calls === 1) throw Error("offline"); }, error => errors.push(error.message));
  await queue.run();
  await queue.run();
  assert.deepEqual(errors, ["offline"]);
  assert.equal(calls, 2);
});

test("disposed catalog queues ignore queued refreshes and late failures", async () => {
  const gate = deferred();
  let calls = 0;
  const queue = createCatalogRefreshQueue(async () => { calls++; await gate.promise; throw Error("late"); }, assert.fail);
  const result = queue.run();
  queue.run();
  queue.dispose();
  gate.resolve();
  await result;
  await queue.run();
  assert.equal(calls, 1);
});

test("catalog timeout releases loading even when the remote request never settles", async () => {
  await assert.rejects(withCatalogTimeout(new Promise(() => {}), 10), /taking too long/);
  assert.equal(await withCatalogTimeout(Promise.resolve("catalog"), 10), "catalog");
  await assert.rejects(withCatalogTimeout(Promise.reject(Error("offline")), 10), /offline/);
});
