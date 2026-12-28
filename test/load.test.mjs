import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoad } from '../server/load.mjs';

const make = (t, random = () => 0.5) => { const load = createLoad({ random }); t.after(load.stop); return load; };
const times = (n, fn) => { for (let i = 0; i < n; i++) fn(); };

test('a server that keeps up asks for nothing more than before', (t) => {
  const load = make(t);
  times(20, () => load.learn(0.3));
  assert.equal(load.every(2000), 2000);
  assert.equal(load.going(15_000), 15_000);
  assert.equal(load.refused(), 0);
});

test('a busy server asks for uploads less and less often, but never so seldom that people look lost', (t) => {
  const load = make(t), seen = [];
  times(12, () => { load.learn(0.8); seen.push(load.every(2000)); });
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
  assert.ok(seen[0] > 8000 && seen.at(-1) === 120_000, seen.join());
  assert.equal(load.refused(), 0, 'nobody is turned away while asking is enough');
  assert.ok(load.going(15_000) < 60_000, 'whoever is on the way to help is still followed closely');
});

test('phones are not all told the same time', (t) => {
  const load = make(t, Math.random);
  times(3, () => load.learn(0.8));
  const waits = Array.from({ length: 50 }, () => load.every(2000));
  assert.ok(new Set(waits).size > 40 && Math.max(...waits) > Math.min(...waits) * 1.1);
});

test('only an overwhelmed server turns uploads away, some of them, and it takes them again when it can breathe', (t) => {
  const load = make(t, () => 0.1);
  times(5, () => load.learn(1));
  assert.ok(load.refused() >= 10 && load.refused() <= 120);
  const lucky = make(t, () => 0.95);
  times(20, () => lucky.learn(1));
  assert.equal(lucky.refused(), 0, 'some always get through');
  times(10, () => load.learn(0.2));
  assert.equal(load.refused(), 0);
  assert.ok(load.every(2000) > 8000, 'it slows down again only little by little');
  times(20, () => load.learn(0.2));
  assert.equal(load.every(2000), 2000);
});
