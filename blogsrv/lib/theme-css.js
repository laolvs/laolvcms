'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CH = require('./chrome');

const THEMES = path.join(__dirname, '..', 'themes');



const LAYOUTS = new Set(['laolv', 'teadoc', 'teabook', 'liumo', 'jianbai', 'vitedoc', 'kangri',
  'corp', 'corp-sujian', 'corp-huojia', 'corp-yeshan', 'corp-zhusha']);

const BLOG_LAYOUTS = ['laolv', 'teabook', 'teadoc', 'liumo', 'jianbai', 'vitedoc'];


const LAYOUT_NAMES = {
  laolv: '老吕博客',
  teabook: '茶书',
  teadoc: '茶书文档（旧版）',
  liumo: '留墨',
  jianbai: '简白',
  vitedoc: '维特文档',
  kangri: '抗战记忆',
  corp: '森林茶',
  'corp-sujian': '素笺',
  'corp-huojia': '货架',
  'corp-yeshan': '夜山',
  'corp-zhusha': '朱砂',
};


function layoutName(key) {
  const s = String(key || '').trim().toLowerCase();
  return LAYOUT_NAMES[s] || s || '老吕博客';
}

const BASE = path.join(THEMES, 'laolv', 'theme.css');

function layoutDir(key) {
  const k = String(key || '').trim().toLowerCase();
  return LAYOUTS.has(k) ? k : 'laolv';
}


function isCorp(key) {
  return layoutDir(key).startsWith('corp');
}


function blogLayout() {
  let v = '';
  try { v = require('./db').opt('blog.layout', ''); } catch (e) { v = ''; }
  
  return layoutDir(v || 'laolv');
}
const PUBLIC = path.join(__dirname, '..', 'public');
const PALETTES = path.join(THEMES, 'palettes');
const INDEX = path.join(PALETTES, '_index.json');

const ALIAS = {
  deepblue: 'laolv',   
  clean: 'laolv',      
  default: 'laolv',
};
const DEFAULT_PALETTE = 'laolv';

const SHARED_CSS = CH.css(860);

const cache = new Map();   
let indexCache = null;     

function readCached(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return ''; }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.text;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, text });
  return text;
}

function palettes() {
  let st;
  try { st = fs.statSync(INDEX); } catch (e) { return { default: DEFAULT_PALETTE, items: [] }; }
  if (indexCache && indexCache.mtimeMs === st.mtimeMs) return indexCache.data;
  let data;
  try { data = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch (e) {
    return { default: DEFAULT_PALETTE, items: [] };
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const out = { default: data.default || DEFAULT_PALETTE, items };
  indexCache = { mtimeMs: st.mtimeMs, data: out };
  return out;
}

function normKey(key) {
  let k = String(key || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (ALIAS[k]) k = ALIAS[k];
  if (!k) return DEFAULT_PALETTE;
  const list = palettes().items.map(x => x.key);
  return list.includes(k) ? k : DEFAULT_PALETTE;
}

function paletteCss(key) {
  const k = normKey(key);
  if (k === DEFAULT_PALETTE) return '';
  const css = readCached(path.join(PALETTES, k + '.css'));
  if (!css) return '';                          
  return `\n/* ══════════ 色系：${k} ══════════ */\n` + css;
}

function themeCss(key, layout) {
  const k = normKey(key);
  const dir = layoutDir(layout);
  const base = readCached(dir === 'laolv' ? BASE : path.join(THEMES, dir, 'theme.css'));
  if (!base) return '';
  if (/<\/style/i.test(base)) return '';
  const tokens = readCached(path.join(PUBLIC, 'tokens.css'));
  const blocks = readCached(path.join(PUBLIC, 'blocks.css'));
  const shell = readCached(path.join(PUBLIC, 'shell.css'));
  
  const mapcss = readCached(path.join(PUBLIC, 'map.css'));
  const pre = (tokens ? '\n/* ══════════ 公用 token ══════════ */\n' + tokens : '')
    + (blocks ? '\n/* ══════════ 公用积木 ══════════ */\n' + blocks : '')
    + (shell ? '\n/* ══════════ 公用外壳 ══════════ */\n' + shell : '')
    + (mapcss ? '\n/* ══════════ 地图卡片 ══════════ */\n' + mapcss : '');
  
  return pre + base + '\n/* ══════════ 共享组件 ══════════ */\n' + SHARED_CSS;
}


function minifyCss(css) {
  if (!css) return css;
  let out = '';
  let quote = null;
  let space = false;          
  for (let i = 0; i < css.length; i++) {
    const c = css[i], d = css[i + 1];

    
    if (quote) {
      out += c;
      if (c === '\\') { if (d !== undefined) { out += d; i++; } continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      if (space && out) out += ' ';
      space = false;
      quote = c;
      out += c;
      continue;
    }
    if (c === '/' && d === '*') {          
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 1;
      space = true;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') { space = true; continue; }

    if (space) {
      
      if (out && !/[{};:,>]$/.test(out) && !/[{};,:>]/.test(c)) out += ' ';
      space = false;
    }
    out += c;
  }
  return out.trim();
}





const minCache = new Map();      
const bundleCache = new Map();   


const CACHE_TTL = 5 * 60 * 1000;

function sigFresh(hit, sig) {
  return !!hit && hit.sig === sig && (Date.now() - (hit.ts || 0)) < CACHE_TTL;
}

function themeCssMin(layout) {
  const sig = bundleSig(layout);
  const hit = minCache.get(layout);
  if (sigFresh(hit, sig)) return hit.css;
  const css = minifyCss(themeCss('', layout));
  minCache.set(layout, { sig: sig, css: css, ts: Date.now() });
  return css;
}


function bundleSig(layout) {
  const dir = layoutDir(layout);
  const files = [
    dir === 'laolv' ? BASE : path.join(THEMES, dir, 'theme.css'),
    path.join(PUBLIC, 'tokens.css'),
    path.join(PUBLIC, 'blocks.css'),
    path.join(PUBLIC, 'shell.css'),
    path.join(PUBLIC, 'map.css'),
  ];
  return files.map(function (f) {
    try { const st = fs.statSync(f); return st.mtimeMs + ':' + st.size; }
    catch (e) { return '0:0'; }
  }).join('|');
}

function bundleHash(layout) {
  const sig = bundleSig(layout);
  const hit = bundleCache.get(layout);
  if (hit && hit.sig === sig) return hit.hash;
  const css = themeCssMin(layout);
  if (!css) return '';
  const hash = crypto.createHash('sha256').update(css).digest('hex').slice(0, 10);
  bundleCache.set(layout, { sig: sig, hash: hash });
  return hash;
}

module.exports = { themeCss, themeCssMin, minifyCss, bundleHash, palettes, normKey, DEFAULT_PALETTE, ALIAS, layoutDir, isCorp, blogLayout, LAYOUTS, BLOG_LAYOUTS, LAYOUT_NAMES, layoutName };
