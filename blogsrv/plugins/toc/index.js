'use strict';


const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');


let I18N = null;
try { I18N = require('../../lib/i18n'); } catch (e) { I18N = null; }
function tr(lang, key, def) {
  if (!I18N) return def;
  const v = I18N.t(lang, key);
  return (v === key || v === undefined || v === null || String(v).trim() === '') ? def : v;
}


function headings(html) {
  const out = [];
  const re = /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const attrs = m[2] || '';
    const text = m[3].replace(/<[^>]+>/g, '').trim();
    if (!text) continue;
    let id = (attrs.match(/\bid=["']([^"']+)["']/) || [])[1];
    if (!id) {
      
      id = 'h-' + text.replace(/\s+/g, '-').slice(0, 40);
    }
    out.push({ level: Number(m[1]), id, text });
  }
  return out;
}

function render(p) {
  const ctx = (p && p.ctx) || {};
  const st = (p && p.settings) || {};
  const min = Math.max(1, Number(st.minHeadings) || 3);
  const sticky = String(st.sticky || '') === '1' || st.sticky === true;

  const content = ctx.content || (ctx.post && ctx.post.content) || '';
  const list = headings(content);
  if (list.length < min) return '';          

  const items = list.map(h => `<li class="pl-toc-l${h.level}">
  <a href="#${esc(encodeURIComponent(h.id))}">${esc(h.text)}</a></li>`).join('');

  const lang = String(ctx.lang || 'zh');
  const label = esc(tr(lang, 'ui.on_this_page', '本页目录'));
  return `<nav class="pl-toc${sticky ? ' is-sticky' : ''}" aria-label="${label}">
  <b class="pl-toc-t">${label}</b>
  <ol class="pl-toc-l">${items}</ol>
</nav>`;
}

module.exports = { render, headings };
