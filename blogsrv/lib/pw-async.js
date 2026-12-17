'use strict';

// P1-1：bcrypt 线程池。旧代码用 bcrypt.compareSync/hashSync，登录瞬间卡住整个事件循环
// 60–300ms；这里把计算丢进 worker_threads（默认 2 个），主线程只等结果。
// worker 起不来（极老 Node / 打包裁剪）时降级为同步调用，功能不受影响。
const path = require('path');
const { Worker } = require('worker_threads');
const bcrypt = require('./vendor/bcrypt.min.js');

const POOL = Math.max(1, Math.min(4, Number(process.env.PW_WORKERS) || 2));
let workers = null;

function spawnOne() {
  const w = new Worker(path.join(__dirname, 'pw-worker.js'));
  w.queue = [];
  w.busy = false;
  w.dead = false;
  w.on('message', (m) => {
    w.busy = false;
    const job = w.queue.shift();
    if (job) job.resolve(m);
    pump(w);
  });
  const fail = () => {
    w.dead = true;
    w.busy = false;
    const q = w.queue.splice(0);
    for (const j of q) j.resolve({ ok: false, err: 'worker dead' });
  };
  w.on('error', fail);
  w.on('exit', fail);
  try { w.unref(); } catch (e) {  }
  return w;
}

function pump(w) {
  if (w.dead || w.busy || !w.queue.length) return;
  const job = w.queue[0];
  w.busy = true;
  w.postMessage(job.msg);
}

function ensure() {
  if (workers) return workers;
  workers = [];
  for (let i = 0; i < POOL; i++) {
    try { workers.push(spawnOne()); } catch (e) { /* 降级同步 */ }
  }
  return workers;
}

let rr = 0;
function call(msg, syncFallback) {
  const pool = ensure();
  if (!pool.length) {
    try { return Promise.resolve(syncFallback()); } catch (e) { return Promise.resolve({ ok: false, err: e && e.message }); }
  }
  // 选当前排队最少的 worker
  let w = pool[0];
  for (const x of pool) if (!x.dead && (x.dead ? 1e9 : x.queue.length) < w.queue.length) w = x;
  if (!w || w.dead) return Promise.resolve(syncFallback());
  return new Promise(resolve => {
    w.queue.push({ msg, resolve });
    pump(w);
  });
}

function hash(pw, cost) {
  const c = Number(cost) || 12;
  return call({ op: 'hash', pw: String(pw), cost: c }, () => ({ ok: true, hash: bcrypt.hashSync(String(pw), c) }))
    .then(r => (r && r.ok ? r.hash : bcrypt.hashSync(String(pw), c)));
}

function compare(pw, hashStr) {
  return call({ op: 'compare', pw: String(pw), hash: String(hashStr) },
    () => ({ ok: true, match: bcrypt.compareSync(String(pw), String(hashStr)) }))
    .then(r => (r && r.ok ? !!r.match : false));
}

module.exports = { hash, compare, POOL };
