import test from "node:test";
import assert from "node:assert/strict";
import { SerialQueue } from "../src/queue.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("accepts multiple concurrent API jobs and serializes shared Telegram work", async () => {
  const queue = new SerialQueue(10);
  const order = [];
  let running = 0;
  let peak = 0;
  const tasks = [1, 2, 3].map(n => queue.run(async () => {
    running++;
    peak = Math.max(peak, running);
    order.push(`start${n}`);
    await sleep(10);
    order.push(`end${n}`);
    running--;
    return n;
  }));
  assert.deepEqual(await Promise.all(tasks), [1, 2, 3]);
  assert.equal(peak, 1);
  assert.deepEqual(order, ["start1", "end1", "start2", "end2", "start3", "end3"]);
  assert.equal(queue.stats.pending, 0);
});

test("rejects jobs only after configured capacity is reached", async () => {
  const queue = new SerialQueue(1);
  let release;
  const first = queue.run(() => new Promise(resolve => { release = resolve; }));
  await sleep(0);
  await assert.rejects(queue.run(async () => "second"), /capacity is full/);
  release("first");
  assert.equal(await first, "first");
});
