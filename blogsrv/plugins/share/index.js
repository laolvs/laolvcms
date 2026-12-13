'use strict';


let I18N = null;
try { I18N = require('../../lib/i18n'); } catch (e) { I18N = null; }
function tr(lang, key, def) {
  if (!I18N) return def;
  const v = I18N.t(lang, key);
  return (v === key || v === undefined || v === null || String(v).trim() === '') ? def : v;
}

const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function render(p){
  const ctx=(p&&p.ctx)||{},st=(p&&p.settings)||{};
  const lang=String(ctx.lang||'zh');
  const title=String(ctx.title||'').trim();
  if(!title)return '';
  const path=String(ctx.pathname||'');
  if(!path||path==='/')return '';
  const weibo=String(st.showWeibo||'')==='1'||st.showWeibo===true;
  const L=(k,d)=>esc(tr(lang,k,d));
  return `<div class="pl-share">
  <b>${L('share.title','分享')}</b>
  <button type="button" class="pl-share-copy" data-path="${esc(path)}" data-title="${esc(title)}">${L('share.copy','复制链接')}</button>
  ${weibo?`<a class="pl-share-wb" href="https://service.weibo.com/share/share.php?url=&title=${encodeURIComponent(title)}" data-share="weibo" target="_blank" rel="noopener">${L('share.weibo','微博')}</a>`:''}
  <span class="pl-share-tip" hidden>${L('share.copied','链接已复制')}</span>
</div>
<script>(function(){var b=document.querySelector('.pl-share-copy');if(!b)return;
var PROMPT=${JSON.stringify(String(tr(lang,'share.prompt','复制这个链接：')))};
b.addEventListener('click',function(){
  var u=location.origin+b.dataset.path;
  (navigator.clipboard?navigator.clipboard.writeText(u):Promise.reject())
    .then(function(){var t=document.querySelector('.pl-share-tip');if(t){t.hidden=false;setTimeout(function(){t.hidden=true;},1600);}})
    .catch(function(){prompt(PROMPT,u);});
});})();</script>`;
}
module.exports={render};
