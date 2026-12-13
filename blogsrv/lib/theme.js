/* AUTO-GENERATED from shared/theme.js (1ee8a7be6056) — 不要直接改这个文件，改 shared/theme.js 后跑 node shared/gen-shell.js */
'use strict';



const fs = require('fs');
const path = require('path');



let PB;
try { PB = require('./palettes-index'); }
catch (e) { PB = require('./palettes-build').index(); }

const COOKIE = 'lv_pal';
const DEFAULT = PB.default || 'laolv';
const KEYS = (PB.items || []).map(x => x.key);
const KINDS = new Set(KEYS);


function file() {
  const dir = process.env.THEME_DIR || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  return path.join(dir, 'theme.json');
}

let _cache = null;
let _cacheAt = 0;
const TTL = 5000;   


function fallback() {
  const now = Date.now();
  if (_cache !== null && now - _cacheAt < TTL) return _cache;
  let v = DEFAULT;
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (j && KINDS.has(j.palette)) v = j.palette;
  } catch (e) {  }
  _cache = v;
  _cacheAt = now;
  return v;
}


function setDefault(key) {
  const k = String(key || '').trim();
  if (!KINDS.has(k)) return false;
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ palette: k, at: Math.floor(Date.now() / 1000) }) + '\n');
  _cache = k;
  _cacheAt = Date.now();
  return true;
}


let _cssText = null;
let _cssMtime = 0;
function inlineCss() {
  const f = path.join(__dirname, '..', 'public', 'palettes.css');
  try {
    const st = fs.statSync(f);
    if (_cssText === null || st.mtimeMs !== _cssMtime) {
      _cssText = fs.readFileSync(f, 'utf8');
      _cssMtime = st.mtimeMs;
    }
  } catch (e) { return ''; }
  return _cssText;
}


const COOKIE_DOMAIN_JS = 'function dom(){var h=location.hostname,p=h.split(".");'
  + 'if(p.length<2||/^[\\d.]+$/.test(h)||h==="localhost")return "";'
  + 'var two=p.slice(-2).join("."),sld=/^(com|net|org|gov|edu)\\.(cn|tw|hk|mo|uk|jp)$/.test(two);'
  + 'var base=sld?p.slice(-3).join("."):two;'
  + 'return ";domain=."+base;}';


function boot(cur) {
  let base = null;
  try {
    if (cur && KINDS.has(String(cur))) base = String(cur);
  } catch (e) { base = null; }
  return '<script>!function(){var d=' + JSON.stringify(base || fallback())
    + ',k=' + JSON.stringify(KEYS)
    + ',m=document.cookie.match(/(?:^|;\\s*)' + COOKIE + '=([^;]*)/)'
    + ',v=m?decodeURIComponent(m[1]):""'
    + ';document.documentElement.setAttribute("data-palette",k.indexOf(v)>=0?v:d)}();</script>';
}



const SW_TEXT = {
  zh: { cap: '配色', reset: '恢复默认' },
  tw: { cap: '配色', reset: '恢復預設' },
  en: { cap: 'Color', reset: 'Reset' },
  ja: { cap: '配色', reset: '初期化' },
  ko: { cap: '색상', reset: '기본값' },
  fr: { cap: 'Couleur', reset: 'Défaut' },
  es: { cap: 'Color', reset: 'Predeterminado' },
  ru: { cap: 'Цвет', reset: 'Сбросить' },
  ar: { cap: 'اللون', reset: 'إعادة تعيين' },
};

function switcher(lang) {
  const W = SW_TEXT[lang] || SW_TEXT.zh;
  
  const zh = !lang || lang === 'zh' || lang === 'tw';
  
  const palName = (it) => (zh ? (it.name || it.key) : (it.name_en || it.name || it.key)) || it.key;
  const cur = fallback();
  const dots = (PB.items || []).map(it => {
    const c = (it.swatch && it.swatch[0]) || '#999';
    const nm = palName(it);
    return '<button type="button" class="pl-dot' + (it.key === cur ? ' on' : '') + '"'
      + ' data-palette="' + it.key + '" style="--c:' + c + '"'
      + ' aria-pressed="' + (it.key === cur) + '"'
      + ' aria-label="' + nm + '" title="' + nm + '"></button>';
  }).join('');
  return '<div class="pl-pick" data-pl hidden role="group" aria-label="' + W.cap + '">'
    + '<span class="pl-pick-t">' + W.cap + '</span>' + dots
    + '<button type="button" class="pl-reset" data-pl-reset hidden>' + W.reset + '</button>'
    + '</div>';
}


function script() {
  return '<script>!function(){' + COOKIE_DOMAIN_JS
    + 'var b=document.querySelector("[data-pl]");if(!b)return;'
    + 'b.hidden=false;var r=document.documentElement,d=b.querySelectorAll(".pl-dot"),'
    + 'x=b.querySelector("[data-pl-reset]");'
    + 'function sync(k){for(var i=0;i<d.length;i++){var on=d[i].getAttribute("data-palette")===k;'
    + 'd[i].classList.toggle("on",on);d[i].setAttribute("aria-pressed",String(on));}'
    + 'if(x)x.hidden=(k==="' + DEFAULT + '");}'
    + 'sync(r.getAttribute("data-palette"));'
    + 'b.addEventListener("click",function(e){var t=e.target,'
    + 'o=t.closest?t.closest(".pl-dot"):null;'
    + 'if(o){e.preventDefault();var k=o.getAttribute("data-palette");'
    + 'r.setAttribute("data-palette",k);'
    + 'document.cookie="' + COOKIE + '="+encodeURIComponent(k)+";path=/;max-age=2592000;samesite=lax"+dom();'
    + 'sync(k);return;}'
    + 'var q=t.closest?t.closest("[data-pl-reset]"):null;'
    + 'if(q){e.preventDefault();document.cookie="' + COOKIE + '=;path=/;max-age=0"+dom();location.reload();}});'
    + '}();</script>';
}


function list() { return PB.items || []; }

module.exports = {
  COOKIE, DEFAULT, KEYS, KINDS,
  fallback, setDefault, inlineCss, boot, switcher, switcherText: (lang) => (SW_TEXT[lang] || SW_TEXT.zh), script, list, file,
};
