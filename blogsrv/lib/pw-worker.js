'use strict';

// P1-1：bcrypt 在工作线程里跑，别占用主事件循环（cost 12 一次 ~200–300ms）。
const { parentPort } = require('worker_threads');
const bcrypt = require('./vendor/bcrypt.min.js');

parentPort.on('message', (m) => {
  try {
    if (m && m.op === 'hash') {
      parentPort.postMessage({ ok: true, hash: bcrypt.hashSync(String(m.pw), Number(m.cost) || 12) });
    } else if (m && m.op === 'compare') {
      parentPort.postMessage({ ok: true, match: bcrypt.compareSync(String(m.pw), String(m.hash)) });
    } else {
      parentPort.postMessage({ ok: false, err: 'bad op' });
    }
  } catch (e) {
    parentPort.postMessage({ ok: false, err: (e && e.message) || 'err' });
  }
});
