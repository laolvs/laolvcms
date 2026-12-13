
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  
  async function api(path, body) {
    const res = await fetch('/admin-api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body || {}),
    });
    let j = null;
    try { j = await res.json(); } catch (e) {  }
    if (!res.ok || !j || !j.ok) {
      throw new Error((j && j.err) || ('请求失败（HTTP ' + res.status + '）'));
    }
    return j;
  }

  
  function toast(msg, kind) {
    let el = $('#atoast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'atoast';
      el.setAttribute('role', 'status');
      el.style.cssText = [
        'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
        'z-index:200', 'padding:10px 18px', 'border-radius:6px',
        'font:14px/1.5 -apple-system,"Microsoft YaHei",sans-serif',
        'box-shadow:0 8px 24px -6px rgba(20,32,42,.3)',
        'transition:opacity .2s', 'max-width:min(90vw,460px)',
      ].join(';');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.background = kind === 'err' ? '#b3261e' : kind === 'warn' ? '#9a6a00' : '#12613a';
    el.style.color = '#fff';
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, kind === 'err' ? 4000 : 2200);
  }

  
  async function busy(btn, fn) {
    if (!btn) return fn();
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '处理中…';
    try { return await fn(); }
    finally { btn.disabled = false; btn.textContent = old; }
  }

  
  function initBurger() {
    const burger = $('#burger');
    const menu = $('.amenu');
    if (!burger || !menu) return;
    burger.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  
  function initList() {
    const all = $('#checkAll');
    const boxes = () => $$('input[name="ids"]');
    const counter = $('#bulkCount');

    function refresh() {
      const n = boxes().filter(b => b.checked).length;
      if (counter) counter.textContent = n ? ('已选 ' + n + ' 篇') : '';
    }

    if (all) {
      all.addEventListener('change', () => {
        boxes().forEach(b => { b.checked = all.checked; });
        refresh();
      });
    }
    document.addEventListener('change', e => {
      if (e.target && e.target.name === 'ids') {
        refresh();
        if (all) all.checked = boxes().every(b => b.checked);
      }
    });

    const bulkGo = $('#bulkGo');
    if (bulkGo) {
      bulkGo.addEventListener('click', async () => {
        const act = $('#bulkAct').value;
        const ids = boxes().filter(b => b.checked).map(b => Number(b.value));
        if (!act) return toast('先选一个操作', 'warn');
        if (!ids.length) return toast('先选中文章', 'warn');
        await busy(bulkGo, async () => {
          try {
            for (const id of ids) await api('status', { id, status: act });
            toast('已处理 ' + ids.length + ' 篇');
            setTimeout(() => location.reload(), 500);
          } catch (err) { toast(err.message, 'err'); }
        });
      });
    }

    
    document.addEventListener('click', async e => {
      const t = e.target.closest('button[data-act]');
      if (!t) return;
      const id = Number(t.dataset.id);
      const act = t.dataset.act;
      if (act === 'purge') {
        if (!confirm('永久删除这一篇？文章、译文、分类关联都会删掉，无法恢复。')) return;
        await busy(t, async () => {
          try { await api('delete', { id }); toast('已删除'); setTimeout(() => location.reload(), 400); }
          catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      await busy(t, async () => {
        try { await api('status', { id, status: 'trash' }); toast('已移到回收站'); setTimeout(() => location.reload(), 400); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  
  function initMeta() {
    const newBtn = $('#newMetaBtn');
    if (newBtn) {
      newBtn.addEventListener('click', () => busy(newBtn, async () => {
        const name = $('#newMetaName').value.trim();
        if (!name) return toast('名称不能为空', 'warn');
        try {
          await api('meta/save', { type: newBtn.dataset.type, name, slug: $('#newMetaSlug').value.trim() });
          toast('已新建');
          setTimeout(() => location.reload(), 400);
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    document.addEventListener('click', async e => {
      const save = e.target.closest('button[data-meta-save]');
      if (save) {
        const id = Number(save.dataset.metaSave);
        const name = $('input[data-id="' + id + '"][data-k="name"]').value.trim();
        await busy(save, async () => {
          try { await api('meta/save', { id, name }); toast('已保存'); }
          catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      const del = e.target.closest('button[data-meta-del]');
      if (del) {
        const id = Number(del.dataset.metaDel);
        const name = del.dataset.name || '';
        if (!confirm('删除「' + name + '」？\n它与文章的关联也会解除，但文章本身不会删。')) return;
        await busy(del, async () => {
          try { await api('meta/delete', { id }); toast('已删除'); setTimeout(() => location.reload(), 400); }
          catch (err) { toast(err.message, 'err'); }
        });
      }
    });
  }

  
  function initMedia() {
    const pick = $('#mediaPick');
    if (!pick) return;

    const trigger = () => pick.click();
    ['#mediaUploadBtn', '#mediaUploadBtn2'].forEach(s => {
      const b = $(s); if (b) b.addEventListener('click', trigger);
    });

    pick.addEventListener('change', async () => {
      const files = Array.from(pick.files || []);
      if (!files.length) return;
      let ok = 0;
      for (const f of files) {
        try {
          const blob = await window.MSImage.toWebp(f);            
          const fd = new FormData();
          fd.append('file', blob, (f.name || 'image').replace(/\.[^.]+$/, '') + '.webp');
          const res = await fetch('/admin-api/upload?name=' + encodeURIComponent(f.name || ''), {
            method: 'POST', body: blob, credentials: 'same-origin',
            headers: { 'content-type': 'application/octet-stream' },
          });
          const j = await res.json();
          if (!j.ok) throw new Error(j.err || '上传失败');
          ok++;
        } catch (err) { toast((f.name || '图片') + '：' + err.message, 'err'); }
      }
      if (ok) { toast('已上传 ' + ok + ' 张'); setTimeout(() => location.reload(), 500); }
      pick.value = '';
    
    
    
    const saveAlt = async (inp) => {
      const url = inp.dataset.altFor;
      const alt = inp.value.trim();
      if (inp.dataset.saved === alt) return;
      try {
        const res = await fetch('/admin-api/media-alt', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          credentials: 'same-origin', body: JSON.stringify({ url, alt }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '保存失败');
        inp.dataset.saved = alt;
        const fig = inp.closest('.amedia-i');
        if (fig) {
          fig.classList.toggle('is-noalt', !alt);
          const miss = fig.querySelector('.amedia-miss');
          if (miss) miss.remove();
          const img = fig.querySelector('img');
          if (img) img.alt = alt || '图片';
        }
        toast(alt ? 'alt 已保存' : '已记为装饰图（alt 留空）');
      } catch (err) { toast(err.message, 'err'); }
    };
    document.addEventListener('change', e => {
      const inp = e.target.closest && e.target.closest('.amedia-alt');
      if (inp) saveAlt(inp);
    });
    
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('amedia-alt')) {
        e.preventDefault(); e.target.blur();
      }
    });
    
    document.querySelectorAll('.amedia-alt').forEach(i => { i.dataset.saved = i.value.trim(); });

    });

    
    
    
    
    const delMedia = async (url, force) => {
      const res = await fetch('/admin-api/media-del', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ url, force: !!force }),
      });
      return { res, j: await res.json().catch(() => null) };
    };

    document.addEventListener('click', async e => {
      const del = e.target.closest('button[data-del-media]');
      if (del) {
        const url = del.dataset.delMedia;
        const name = url.split('/').pop();
        
        if (!confirm('把这张图片移到回收站？\n\n' + name +
          '\n\n不会立刻从磁盘删除，30 天内在「媒体库 › 回收站」还能恢复。')) return;
        try {
          let r = await delMedia(url);
          if (r.res.status === 409) {
            const list = (r.j.refs || []).map(x => '· ' + x.title).join('\n');
            const n = r.j.refs ? r.j.refs.length : 0;
            if (!confirm('还有 ' + n + ' 篇内容在引用它：\n\n' + list +
              '\n\n删除之后那些页面会显示成破图。确定还要移入回收站？')) return;
            r = await delMedia(url, true);
          }
          if (!r.res.ok || !r.j || !r.j.ok) throw new Error((r.j && r.j.err) || '删除失败');
          const fig = del.closest('.amedia-i');
          if (fig) fig.remove();
          toast((r.j && r.j.msg) || '已移入回收站');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }

      
      const rs = e.target.closest('button[data-restore]');
      if (rs) {
        const id = Number(rs.dataset.restore);
        rs.disabled = true;
        try {
          const res = await fetch('/admin-api/media-restore', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            credentials: 'same-origin', body: JSON.stringify({ id }),
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '恢复失败');
          const tr = rs.closest('tr');
          if (tr) tr.remove();
          toast(j.msg || '已恢复');
        } catch (err) { rs.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const pg = e.target.closest('button[data-purge]');
      if (pg) {
        const id = Number(pg.dataset.purge);
        if (!confirm('彻底删除这一项？\n\n文件会真的从磁盘抹掉，无法恢复。')) return;
        pg.disabled = true;
        try {
          const res = await fetch('/admin-api/media-purge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            credentials: 'same-origin', body: JSON.stringify({ id }),
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '删除失败');
          const tr = pg.closest('tr');
          if (tr) tr.remove();
          toast(j.msg || '已彻底删除');
        } catch (err) { pg.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const em = e.target.closest('#mediaEmptyBtn');
      if (em) {
        if (!confirm('清空回收站？\n\n里面的文件会真的从磁盘抹掉，无法恢复。')) return;
        em.disabled = true;
        try {
          const res = await fetch('/admin-api/media-empty', {
            method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '清空失败');
          document.querySelectorAll('.amedia-trash tbody tr').forEach(t => t.remove());
          toast(j.msg || '已清空');
        } catch (err) { em.disabled = false; toast(err.message, 'err'); }
        return;
      }

      
      const bf = e.target.closest('#mediaBackfillBtn');
      if (bf) {
        bf.disabled = true;
        try {
          const res = await fetch('/admin-api/media-backfill', {
            method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '登记失败');
          toast(j.msg || '已登记');
          setTimeout(() => location.reload(), 800);
        } catch (err) { bf.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const sw = e.target.closest('#mediaSweepBtn');
      if (sw) {
        if (!confirm('清扫"目录里有、数据库里没有记录"的文件？\n\n' +
          '这些文件会被移进回收站（不是直接删），30 天内还能恢复。\n\n' +
          '如果你刚手工往 uploads 里拷过图，请先点「登记存量」，否则会一起被清走。')) return;
        sw.disabled = true;
        try {
          const res = await fetch('/admin-api/media-sweep', {
            method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '清扫失败');
          alert(j.msg || '已清扫');
          setTimeout(() => location.reload(), 300);
        } catch (err) { sw.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const cp = e.target.closest('button[data-copy]');
      if (cp) {
        const u = location.origin + cp.dataset.copy;
        try { await navigator.clipboard.writeText(u); toast('已复制完整地址'); }
        catch (err) {
          
          const ta = document.createElement('textarea');
          ta.value = u; ta.style.cssText = 'position:fixed;top:-999px';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); toast('已复制完整地址'); } catch (e2) { toast('复制失败，请手动选', 'err'); }
          document.body.removeChild(ta);
        }
        return;
      }
    });
  }

  
  const TAG_CLASS = { now: 'atag publish', pending: 'atag draft', pick: 'atag pick' };
  function paintTags(sel, target) {
    document.querySelectorAll(sel).forEach(card => {
      const tag = card.querySelector('[data-tag]');
      if (!tag) return;
      
      const base = tag.getAttribute('data-tag-base') === 'now' ? 'now' : 'pick';
      
      const state = (card === target && base !== 'now') ? 'pending' : base;
      tag.className = TAG_CLASS[state];
      tag.textContent = state === 'now'
        ? (tag.dataset.tNow || '当前')
        : state === 'pending' ? '待应用'
        : (tag.dataset.tPick || '选用这个主题');
    });
  }

  
  function initAppearance() {
    const saveTheme = $('#saveTheme');

    
    const after = (el) => {
      if (!el) return;
      const target = el.closest ? el.closest('.atheme') : null;
      const name = target ? (target.querySelector('b') || {}).textContent : el.value;
      const preview = $('#palettePreview');
      if (preview) preview.href = '/?palette=' + encodeURIComponent(el.value);
      const now = $('#paletteNow');
      if (now) now.textContent = '待应用：' + (name || el.value);

      document.querySelectorAll('.atheme[data-key]').forEach(card => {
        card.classList.toggle('on', card === target);
      });
      
      paintTags('.atheme[data-key]', target);
    };

    document.querySelectorAll('input[name="palette"]').forEach(r => {
      r.addEventListener('change', () => after(r));
      
      r.addEventListener('click', () => after(r));
    });

    if (saveTheme) {
      saveTheme.addEventListener('click', () => busy(saveTheme, async () => {
        const sel = $('input[name="palette"]:checked');
        if (!sel) return toast('先选一个色系', 'warn');
        const card = sel.closest('.atheme');
        const name = card ? (card.querySelector('b') || {}).textContent : sel.value;
        try {
          const r = await api('palette', { palette: sel.value });

          if (r && r.local) {
            toast(`已切到「${name}」，只影响你这个博客`);
            setTimeout(() => location.reload(), 900);
            return;
          }

          const box = $('#paletteSync');
          if (box && r && Array.isArray(r.channels) && r.channels.length) {
            const bad = r.channels.filter(x => !x.ok);
            box.hidden = false;
            box.className = 'apal-sync ' + (bad.length ? 'warn' : 'ok');
            box.textContent = bad.length
              ? `已切到「${name}」，但 ${bad.map(x => x.label + '：' + x.err).join('；')} 没跟上，可以再点一次应用`
              : `已切到「${name}」，${r.channels.map(x => x.label).join('、')} 都到位了`;
          }

          toast(bad0(r) ? `已切到「${name}」，有频道没跟上（见上方提示）` : `已切到「${name}」，七个频道同时生效`);
          setTimeout(() => location.reload(), 900);
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    function bad0(r) { return r && r.failed > 0; }

    
    const saveLayout = $('#saveLayout');
    if (saveLayout) {
      document.querySelectorAll('.alayout').forEach(card => {
        card.addEventListener('click', () => {
          const radio = card.querySelector('input[name="layout"]');
          if (radio && !radio.checked) radio.checked = true;
          document.querySelectorAll('.alayout').forEach(c => c.classList.toggle('on', c === card));
          
          paintTags('.alayout[data-key]', card);
        });
      });
      saveLayout.addEventListener('click', () => busy(saveLayout, async () => {
        const sel = $('input[name="layout"]:checked');
        if (!sel) return toast('先选一个版式', 'warn');
        try {
          const r = await api('layout', { layout: sel.value });
          if (!r || r.ok === false) throw new Error((r && r.err) || '保存失败');
          
          toast('版式已应用，只影响本站');
          setTimeout(() => location.reload(), 700);
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    const saveSide = $('#saveSideOpt');
    if (saveSide) {
      saveSide.addEventListener('click', () => busy(saveSide, async () => {
        const n = Math.min(30, Math.max(1, Number($('#latestN').value) || 8));
        try {
          const cur = await fetch('/admin-api/sideopt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
          
          await api('option', {
            name: 'theme.options',
            value: await mergeLatestN(n),
          });
          toast('已保存');
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    async function mergeLatestN(n) {
      
      const raw = document.body.dataset.themeOptions;
      let o = {};
      try { o = JSON.parse(raw || '{}') || {}; } catch (e) { o = {}; }
      o.latest_n = n;
      return JSON.stringify(o);
    }
  }

  
  
  function initComments() {
    const bulkGo = $('#cmBulkGo');
    const checkAll = $('#cmCheckAll');
    if (!bulkGo && !checkAll) return;

    const boxes = () => $$('input[name="cids"]');

    function refresh() {
      const n = boxes().filter(b => b.checked).length;
      const el = $('#cmBulkCount');
      if (el) el.textContent = n ? ('已选 ' + n + ' 条') : '';
    }
    if (checkAll) {
      checkAll.addEventListener('change', () => {
        boxes().forEach(b => { b.checked = checkAll.checked; });
        refresh();
      });
    }
    document.addEventListener('change', e => {
      if (e.target && e.target.name === 'cids') {
        refresh();
        if (checkAll) checkAll.checked = boxes().length > 0 && boxes().every(b => b.checked);
      }
    });

    if (bulkGo) {
      bulkGo.addEventListener('click', async () => {
        const act = $('#cmBulkAct').value;
        const ids = boxes().filter(b => b.checked).map(b => Number(b.value));
        if (!act) return toast('先选一个操作', 'warn');
        if (!ids.length) return toast('先选中评论', 'warn');
        if (act === 'delete' && !confirm('彻底删除选中的 ' + ids.length + ' 条评论？无法恢复。')) return;
        await busy(bulkGo, async () => {
          try {
            const r = await api('comment/bulk', { ids, act });
            toast('已处理 ' + (r.n || ids.length) + ' 条');
            setTimeout(() => location.reload(), 500);
          } catch (err) { toast(err.message, 'err'); }
        });
      });
    }

    document.addEventListener('click', async e => {
      const st = e.target.closest('button[data-cm-act]');
      if (st) {
        const id = Number(st.dataset.id);
        await busy(st, async () => {
          try {
            await api('comment/status', { id, status: st.dataset.cmAct });
            toast(st.dataset.cmAct === 'approved' ? '已通过，前台可见' : '已更新');
            setTimeout(() => location.reload(), 400);
          } catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      const del = e.target.closest('button[data-cm-del]');
      if (del) {
        if (!confirm('删除 ' + (del.dataset.name || '') + ' 的这条评论？它的回复会被保留成顶层评论。')) return;
        await busy(del, async () => {
          try {
            await api('comment/delete', { id: Number(del.dataset.cmDel) });
            toast('已删除');
            setTimeout(() => location.reload(), 400);
          } catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      const save = e.target.closest('#cmSaveSettings');
      if (save) {
        await busy(save, async () => {
          try {
            await api('comment/settings', {
              moderation: $('#cmMod').checked,
              maxLinks: Number($('#cmMaxLinks').value) || 0,
              blacklist: $('#cmBlack').value,
              banned: $('#cmBanned').value,
            });
            toast('评论设置已保存');
          } catch (err) { toast(err.message, 'err'); }
        });
      }
    });
  }

  
  function initStats() {
    const btn = $('#statSave');
    if (!btn) return;
    btn.addEventListener('click', () => busy(btn, async () => {
      try {
        await api('stat/settings', {
          enabled: $('#statEnabled').checked,
          siteId: $('[name="stats.site_id"]').value,
          origin: $('[name="stats.origin"]').value,
        });
        toast('统计设置已保存，前台立即生效');
        
        setTimeout(() => location.reload(), 600);
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  
  function initLinks() {
    const btn = $('#linksSave');
    if (!btn) return;
    btn.addEventListener('click', () => busy(btn, async () => {
      try {
        const r = await api('links/save', { text: $('#linksText').value });
        
        if (r.dropped && r.dropped.length) {
          toast('已保存 ' + r.count + ' 条；' + r.dropped.length + ' 行网址格式不对被跳过：' + r.dropped[0], 'warn');
        } else {
          toast('已保存 ' + r.count + ' 条友链');
        }
        setTimeout(() => location.reload(), 900);
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  
  function initSettings() {
    const btn = $('#saveSettings');
    if (!btn) return;
    btn.addEventListener('click', () => busy(btn, async () => {
      
      
      const inputs = $$('.amain [name]')
        
        .filter(el => /^(site|blogger|stats|theme|map)\./.test(el.name))
        .filter(el => el.name !== 'stats.site_id' && el.name !== 'stats.origin');
      const pairs = inputs.map(el => [el.name, el.value]);
      try {
        for (const [name, value] of pairs) await api('option', { name, value });
        toast('已保存 ' + pairs.length + ' 项');
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  
  function initEditor() {
    const form = $('#editForm');
    if (!form) return;

    
    $$('.alang').forEach(t => {
      t.addEventListener('click', () => {
        const lang = t.dataset.lang;
        $$('.alang').forEach(x => x.classList.toggle('on', x === t));
        $$('.alang-panel').forEach(p => { p.hidden = p.dataset.lang !== lang; });

        
        
        if (lang === 'zh') {
          const ti = $('#fTitle');
          if (ti) {
            ti.scrollIntoView({ block: 'center', behavior: 'smooth' });
            setTimeout(() => ti.focus({ preventScroll: true }), 260);
          }
        }
      });
    });

    
    
    function initTagPicker() {
      const pick = $('#tagPick');
      const sel = $('#tagSel');
      const toggle = $('#tagToggle');
      const count = $('#tagToggleN');
      if (!pick || !sel || !toggle) return;

      const LABEL = el => (el.textContent || '').replace(/\s+/g, ' ').trim();

      function render() {
        const on = $$('#tagPick input[name="tags"]').filter(cb => cb.checked);
        sel.innerHTML = on.length
          ? on.map(cb => {
            const name = LABEL(cb.closest('.atag-chip'));
            return '<button type="button" class="atag-on" data-tag-off="' + cb.value + '">' +
              name.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])) +
              '<span aria-hidden="true">×</span></button>';
          }).join('')
          : '<p class="amuted asmall">还没有选标签。标签是可选的，不影响发布。</p>';
        if (count) count.textContent = on.length ? on.length : '';
        toggle.classList.toggle('has', on.length > 0);
        pick.hidden = toggle.getAttribute('aria-expanded') !== 'true';
      }

      toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
        
        pick.hidden = open;
        if (!open) pick.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });

      
      pick.addEventListener('change', e => {
        if (e.target && e.target.name === 'tags') {
          e.target.closest('.atag-chip').classList.toggle('on', e.target.checked);
          render();
        }
      });

      
      sel.addEventListener('click', e => {
        const b = e.target.closest('button[data-tag-off]');
        if (!b) return;
        const cb = $$('#tagPick input[name="tags"]').find(x => x.value === b.dataset.tagOff);
        if (cb) { cb.checked = false; cb.closest('.atag-chip').classList.remove('on'); }
        render();
      });

      
      window.__tagRender = render;
      render();
    }
    initTagPicker();

    
    const newTags = $('#newTags');
    if (newTags) {
      newTags.addEventListener('keydown', async e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const names = newTags.value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
        if (!names.length) return;
        const box = $('#tagPick');
        for (const name of names) {
          try {
            const r = await api('meta/save', { type: 'tag', name });
            const label = document.createElement('label');
            label.className = 'atag-chip on';
            label.innerHTML = '<input type="checkbox" name="tags" value="' + r.id + '" checked> ' +
              name.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
            box.appendChild(label);
          } catch (err) { toast('「' + name + '」创建失败：' + err.message, 'err'); }
        }
        newTags.value = '';
        if (window.__tagRender) window.__tagRender();
        else box.querySelectorAll('input[type="checkbox"]').forEach(cb => {
          cb.addEventListener('change', () => cb.closest('.atag-chip').classList.toggle('on', cb.checked));
        });
      });
    }

    
    
    
    async function save(status, btn, goBack) {
      status = status || $('#fStatus').value || 'draft';
      
      $('#fStatus').value = status === 'trash' ? 'draft' : status;
      
      
      const TYPES = ['page', 'post', 'product', 'case', 'job', 'download', 'doc'];
      const rawType = form.dataset.type || 'post';
      const payload = {
        id: Number(form.dataset.id) || 0,
        type: TYPES.includes(rawType) ? rawType : 'post',
        title: $('#fTitle').value,
        slug: $('#fSlug').value,
        excerpt: $('[name="excerpt"]').value,
        content: $('#fContent').value,
        status: status,
        cats: $$('input[name="cats"]:checked').map(x => Number(x.value)),
        tags: $$('input[name="tags"]:checked').map(x => Number(x.value)),
        tr: {},
      };
      
      const fDesc = $('[name="description"]');
      if (fDesc) payload.description = fDesc.value;
      const fSpecs = $('[name="specs"]');
      if (fSpecs) payload.specs = fSpecs.value;
      const fCover = $('[name="cover"]');
      if (fCover) payload.cover = fCover.value;
      const fFeat = $('[name="featured"]');
      if (fFeat) payload.featured = fFeat.checked ? 1 : 0;
      const fFile = $('[name="file_url"]');
      if (fFile) payload.file_url = fFile.value;
      const fSize = $('[name="file_size"]');
      if (fSize) payload.file_size = fSize.value;
      
      const fPwOn = $('#pwOn');
      if (fPwOn) {
        const numv = (sel, d) => {
          const el = $(sel);
          const v = el ? Number(String(el.value).trim()) : NaN;
          return Number.isFinite(v) ? v : d;
        };
        payload.pw = {
          on: !!fPwOn.checked,
          free_pct: numv('#pwPct', 35),
          free_chars: numv('#pwChars', 0),
          price: numv('#pwPrice', 0),
          note: (($('#pwNote') || {}).value || ''),
        };
      }
      
      $$('[data-tr]').forEach(el => {
        const lang = el.dataset.tr;
        payload.tr[lang] = payload.tr[lang] || {};
        payload.tr[lang][el.dataset.k] = el.value;
      });
      for (const l of Object.keys(payload.tr)) {
        if (!String(payload.tr[l].title || '').trim()) delete payload.tr[l];
      }

      await busy(btn, async () => {
        try {
          const r = await api('save', payload);
          toast(payload.status === 'publish' ? '已发布' : '已保存');
          
          
          const CORP_TABS = {
            product: '/admin/corp/products', case: '/admin/corp/cases',
            job: '/admin/corp/more', download: '/admin/corp/more', doc: '/admin/corp/docs',
          };
          const backTab = CORP_TABS[payload.type];
          
          if (goBack && backTab) { location.href = backTab + '?saved=1'; return; }
          if (backTab && !payload.id) {
            setTimeout(() => { location.href = backTab; }, 700);
          }
          
          if (!payload.id && r.id) {
            form.dataset.id = r.id;
            history.replaceState(null, '', '/admin/posts/' + r.id);
          }
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    $$('#saveDraft').forEach(b => b.addEventListener('click', () => save('draft', b)));
    const sb = $('#saveBack');
    if (sb) sb.addEventListener('click', () => save('publish', sb, true));
    form.addEventListener('submit', e => {
      e.preventDefault();
      save('publish', $('#savePublish'));
    });

    
    const specRows = $('#specRows');
    if (specRows) {
      const hidden = $('#specsValue');
      const sync = () => {
        const lines = $$('#specRows .aspec-row').map(r => {
          const k = (r.querySelector('.aspec-k').value || '').trim();
          const v = (r.querySelector('.aspec-v').value || '').trim();
          return k && v ? k + ': ' + v : '';   
        }).filter(Boolean);
        if (hidden) hidden.value = lines.join('\n');
        const n = $$('#specRows .aspec-row').length;
        $('#specAdd').textContent = n >= 12 ? '＋ 加一行（已经够多了）' : '＋ 加一行';
      };
      const rowHtml = () => '<div class="aspec-row">'
        + '<input type="text" class="aspec-k" placeholder="参数名" aria-label="参数名">'
        + '<input type="text" class="aspec-v" placeholder="值" aria-label="参数值">'
        + '<button type="button" class="aspec-x" aria-label="删掉这一行" title="删掉这一行">×</button></div>';

      $('#specAdd').addEventListener('click', () => {
        if ($$('#specRows .aspec-row').length >= 20) return;
        specRows.insertAdjacentHTML('beforeend', rowHtml());
        const last = specRows.lastElementChild.querySelector('.aspec-k');
        if (last) last.focus();
        sync();
      });
      specRows.addEventListener('click', e => {
        const x = e.target.closest('.aspec-x');
        if (!x) return;
        const row = x.closest('.aspec-row');
        if (row) row.remove();
        if (!$$('#specRows .aspec-row').length) specRows.insertAdjacentHTML('beforeend', rowHtml());
        sync();
      });
      specRows.addEventListener('input', sync);
      sync();

      
      const bBtn = $('#specBulkBtn'), bWrap = $('#specBulkWrap'), bApply = $('#specBulkApply'), bText = $('#specBulk');
      if (bBtn) bBtn.addEventListener('click', () => { bWrap.hidden = !bWrap.hidden; if (!bWrap.hidden) bText.focus(); });
      if (bApply) bApply.addEventListener('click', () => {
        const lines = String(bText.value || '').split('\n').map(x => x.trim()).filter(Boolean);
        const rows = [];
        for (const ln of lines) {
          const parts = ln.split(/\t|[|｜]|[:：]/).map(x => x.trim());
          if (parts.length < 2) continue;
          const k = parts[0], v = parts.slice(1).join(' ');
          if (k && v) rows.push('<div class="aspec-row">'
            + '<input type="text" class="aspec-k" value="' + k.replace(/"/g, '&quot;') + '" aria-label="参数名">'
            + '<input type="text" class="aspec-v" value="' + v.replace(/"/g, '&quot;') + '" aria-label="参数值">'
            + '<button type="button" class="aspec-x" aria-label="删掉这一行">×</button></div>');
        }
        if (!rows.length) { toast('没认出任何一行，检查一下是不是两列', 'err'); return; }
        specRows.innerHTML = rows.join('');
        sync();
        bWrap.hidden = true;
        bText.value = '';
        toast('已换成 ' + rows.length + ' 行');
      });
    }

  
  function insertAtCursor(ta, text) {
    const s = String(ta.value || '');
    const a = ta.selectionStart == null ? s.length : ta.selectionStart;
    const b = ta.selectionEnd == null ? a : ta.selectionEnd;
    const before = s.slice(0, a);
    const after = s.slice(b);
    
    const lead = !before || /\n\s*\n$/.test(before) ? '' : (/\n$/.test(before) ? '\n' : '\n\n');
    const tail = !after || /^\s*\n/.test(after) ? '\n' : '\n\n';
    const ins = lead + text.trim() + tail;
    ta.value = before + ins + after;
    const pos = (before + ins).length;
    ta.setSelectionRange(pos, pos);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  
  function selectedRange(ta) {
    if (ta.selectionStart == null || ta.selectionEnd == null) return null;
    if (ta.selectionEnd <= ta.selectionStart) return null;
    return { text: String(ta.value || '').slice(ta.selectionStart, ta.selectionEnd) };
  }

  
  function paragraphAtCursor(ta) {
    const s = String(ta.value || '');
    const pos = ta.selectionStart == null ? s.length : ta.selectionStart;
    const blocks = s.split(/\n{2,}/);
    let acc = 0;
    for (const b of blocks) {
      const end = acc + b.length;
      if (pos >= acc && pos <= end + 2) return b;
      acc = end + 2;
    }
    return blocks[blocks.length - 1] || '';
  }

  
    const pv = $('#btnPreview');
    if (pv) {
      pv.addEventListener('click', async () => {
        const modal = $('#previewModal');
        const body = $('#previewBody');
        body.innerHTML = '<p class="amuted">渲染中…</p>';
        modal.hidden = false;
        try {
          const res = await fetch('/admin-api/preview', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            credentials: 'same-origin', body: JSON.stringify({ md: $('#fContent').value }),
          });
          const j = await res.json();
          body.innerHTML = j.ok ? j.html : '<p class="amuted">渲染失败：' + (j.err || '') + '</p>';
        } catch (err) { body.innerHTML = '<p class="amuted">渲染失败</p>'; }
      });
    }
    const pvClose = $('#previewClose');
    if (pvClose) pvClose.addEventListener('click', () => { $('#previewModal').hidden = true; });
    const pvModal = $('#previewModal');
    if (pvModal) pvModal.addEventListener('click', e => { if (e.target === pvModal) pvModal.hidden = true; });

    const fc = $('#fContent');
    const stat = $('#edStat');
    if (fc && stat) {
      const upd = () => { stat.textContent = fc.value.length.toLocaleString('zh-CN') + ' 字'; };
      fc.addEventListener('input', upd); upd();
    }

    
    const aiBtns = $('#aiBtns');
    if (aiBtns && fc) {
      const panel = $('#aiPanel');
      const list = $('#aiList');
      let cur = [];               

      function paint() {
        if (!cur.length) { list.innerHTML = ''; panel.hidden = true; return; }
        list.innerHTML = '';
        cur.forEach((it, i) => {
          const box = document.createElement('div');
          box.className = 'ai-item';
          const p = document.createElement('p');
          p.className = 'ai-text';
          
          p.textContent = it.text;
          const bar = document.createElement('div');
          bar.className = 'ai-bar';
          const use = document.createElement('button');
          use.type = 'button';
          use.className = 'abtn sm';
          use.textContent = '用这一段';
          const no = document.createElement('button');
          no.type = 'button';
          no.className = 'abtn ghost sm';
          no.textContent = '不要';
          bar.appendChild(use); bar.appendChild(no);
          box.appendChild(p); box.appendChild(bar);
          list.appendChild(box);

          use.addEventListener('click', () => {
            insertAtCursor(fc, it.text);
            cur.splice(i, 1);
            paint();
            fc.focus();
            toast('已加到正文，记得自己再读一遍');
          });
          no.addEventListener('click', () => {
            cur.splice(i, 1);
            paint();
          });
        });
        panel.hidden = false;
      }

      $('#aiClose').addEventListener('click', () => { cur = []; paint(); });

      aiBtns.addEventListener('click', async ev => {
        const b = ev.target.closest('[data-ai]');
        if (!b) return;
        const kind = b.getAttribute('data-ai');
        const text = String(fc.value || '');
        
        let draft = text;
        if (kind === 'polish') {
          const sel = selectedRange(fc);
          draft = sel && sel.text.trim() ? sel.text : paragraphAtCursor(fc);
          if (String(draft).trim().length < 12) {
            toast('先选中要润色的那一段，或者把光标放到那一段里', 'err');
            return;
          }
        }
        const titleEl = $('#fTitle');
        b.disabled = true;
        const old = b.textContent;
        b.textContent = '想…';
        try {
          const j = await api('ai/suggest', {
            kind,
            title: titleEl ? titleEl.value : '',
            draft,
            n: 3,
          });
          cur = (j.items || []).slice();
          if (!cur.length) { toast('这次没给出可用的段落，再点一次试试', 'err'); paint(); return; }
          paint();
        } catch (err) {
          
          toast(String(err && err.message || 'AI 没成功') + '（草稿没动）', 'err');
        } finally {
          b.disabled = false;
          b.textContent = old;
        }
      });
    }
  }

  
  const MENU_KEY = 'admin.menuScroll';

  function initMenuScroll() {
    const menu = $('.amenu');
    if (!menu) return;

    
    const restorable = () => getComputedStyle(menu).overflowY === 'auto';

    
    try {
      const v = Number(sessionStorage.getItem(MENU_KEY) || 0);
      if (v > 0 && restorable()) menu.scrollTop = v;
    } catch (e) {  }

    
    let t = 0;
    menu.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        try { sessionStorage.setItem(MENU_KEY, String(menu.scrollTop)); } catch (e) {  }
      }, 150);
    }, { passive: true });

    
    
    menu.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      try { sessionStorage.setItem(MENU_KEY, String(menu.scrollTop)); } catch (e) {  }
    });
  }

  
  function initConfirmForms() {
    document.addEventListener('submit', (e) => {
      const f = e.target;
      if (!f || !f.dataset || !f.dataset.confirm) return;
      if (!window.confirm(f.dataset.confirm)) e.preventDefault();
    });
  }


  
  function initRelease() {
    const out = document.getElementById('relOut');
    const modSel = document.getElementById('relModule');
    const tarSel = document.getElementById('relTarget');
    const infoBox = document.getElementById('relInfo');
    const btnPanel = document.getElementById('relPanel');
    const btnStatus = document.getElementById('relStatus');
    const btnCheck = document.getElementById('relCheck');
    const btnPush = document.getElementById('relPush');
    const btnHist = document.getElementById('relHistory');
    const histBox = document.getElementById('relHist');
    if (!out || !btnStatus) return;

    const bus = [btnPanel, btnStatus, btnCheck, btnPush, btnHist].filter(Boolean);
    let META = null;
    const lock = (v) => bus.forEach(b => { b.disabled = v; });
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const t16 = (s) => String(s || '').replace('T', ' ').slice(0, 16);
    
    const stampTime = (s) => {
      const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s || '').replace(/^pre-/, ''));
      if (!m) return '';
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };

    function show(text, isErr) {
      out.style.display = 'block';
      out.textContent = text;
      out.style.color = isErr ? 'var(--err, #b3261e)' : '';
    }

    
    async function send(payload) {
      const res = await fetch('/admin-api/release', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify(payload),
      });
      const j = await res.json().catch(() => null);
      if (!j) throw new Error('返回格式不对（HTTP ' + res.status + '）');
      if (!j.ok && j.err) {
        const e = new Error(j.err + (j.targets ? '\n可选部署点：' + j.targets.join(', ') : '')
          + (j.modules ? '\n可选模块：' + j.modules.join(', ') : ''));
        e.targets = j.targets; e.modules = j.modules;
        throw e;
      }
      if (!j.ok) {
        
        const e = new Error('命令失败（' + (j.args || []).join(' ') + '）\n' + (j.out || '') + (j.err ? '\n[stderr]\n' + j.err : ''));
        throw e;
      }
      return j;
    }

    
    function renderInfo(d) {
      if (!d || !d.targets || !d.targets.length) { infoBox.hidden = true; return; }
      const t = d.targets[0];
      const inst = t.installed || {};
      const cur = Object.keys(inst).length
        ? Object.entries(inst).map(([k, v]) => {
          const m = (d.modules || {})[k];
          const latest = m ? m.version : null;
          const behind = latest !== null && latest !== v;
          return `<b>${esc(k)}</b> v${esc(v)}`
            + (behind ? ` <span style="color:var(--warn, #9a6a00)">（真源已 v${esc(latest)}，落后）</span>` : '');
        }).join('、')
        : '<span class="amuted">未记录</span>';

      const baks = t.baks || [];
      const baksHtml = baks.length ? baks.map((b) => {
        
        const hasMeta = b.version !== null && b.version !== undefined;
        const ver = hasMeta ? ('v' + b.version + (b.module ? ' · ' + b.module : '')) : '版本未记录';
        const who = hasMeta
          ? (b.by ? esc(b.by) : '未记录谁推的') + (b.at ? ' · ' + esc(t16(b.at)) : '')
          : '旧备份 · ' + esc(stampTime(b.stamp) || '?') + ' 生成（早于流水功能）';
        return `<li class="arel-bak">
          <span class="arel-bak-n"><code>${esc(b.dir)}</code></span>
          <span class="arel-bak-v">${esc(ver)}</span>
          <span class="arel-bak-w amuted">${who}</span>
          <button class="abtn abtn-sm" data-rollback="${esc(b.stamp)}">回到这一版</button>
        </li>`;
      }).join('') : '<li class="amuted asmall">还没有备份（第一次推送后才有）</li>';

      infoBox.hidden = false;
      infoBox.innerHTML = `<div class="arel-now">
        <div><b>${esc(t.label)}</b> <span class="amuted">${esc(t.dir)} · ${esc(t.host || '')}</span></div>
        <div style="margin-top:6px">当前装的：${cur}
          ${t.at ? `<span class="amuted asmall">（记录于 ${esc(t16(t.at))}）</span>` : ''}</div>
      </div>
      <div class="arel-baks">
        <div class="amuted asmall" style="margin:0 0 6px">
          可回滚的备份（新→旧）：
          <b>回滚前会先把当前状态另存一份</b>，所以回滚本身也能再回滚。
        </div>
        <ul class="arel-bak-list">${baksHtml}</ul>
      </div>`;
    }

    async function loadMeta() {
      const j = await send({ action: 'info', meta: true });
      const d = j.data || {};
      META = d;
      const cur = modSel.value, curT = tarSel.value;
      modSel.innerHTML = '<option value="">— 模块 —</option>'
        + Object.entries(d.modules || {}).map(([k, m]) =>
          `<option value="${esc(k)}">${esc(k)} · ${esc(m.name || '')} v${esc(m.version)}</option>`).join('');
      tarSel.innerHTML = '<option value="">— 部署点 —</option>'
        + (d.targets || []).map(t =>
          `<option value="${esc(t.key)}">${esc(t.label)}${(t.modules || []).length ? '（' + esc((t.modules || []).join(',')) + '）' : ''}</option>`).join('');
      if (cur) modSel.value = cur;
      if (curT) tarSel.value = curT;
      syncPush();
    }

    
    function pickModuleOf(key) {
      const t = ((META || {}).targets || []).find(x => x.key === key);
      const ms = (t && t.modules) || [];
      if (ms.length === 1 && modSel.value !== ms[0]) modSel.value = ms[0];
    }

    function syncPush() {
      btnPush.disabled = !(modSel.value && tarSel.value);
    }

    async function loadPanel() {
      const only = tarSel.value;
      if (!only) { infoBox.hidden = true; show('先选一个部署点（只会查这一个站，几秒钟）'); return; }
      lock(true);
      show('正在读 ' + only + ' 的版本与备份…');
      try {
        const j = await send({ action: 'info', only });
        out.style.display = 'none';
        renderInfo(j.data);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    
    async function doPush() {
      const m = modSel.value, t = tarSel.value;
      if (!m || !t) return;
      const mod = (modSel.selectedOptions[0] || {}).textContent || m;
      const tLabel = ((META || {}).targets || []).reduce((a, x) => (x.key === t ? x.label : a), t);
      if (!window.confirm('确定把 ' + mod + ' 推到 ' + tLabel + ' 吗？\n\n'
        + '会覆盖该站代码并重启服务。推送前会自动备份，推错了可以回到上一版。')) return;
      lock(true);
      show('推行中…（要校验上百个文件、打包、重启、探活，一两分钟）');
      try {
        const j = await send({ action: 'push', module: m, only: t });
        
        await loadPanel();
        show('✓ ' + (j.args || []).join(' ') + '  （' + Math.round((j.ms || 0) / 1000) + 's）\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    
    async function doRollback(stamp) {
      const t = tarSel.value;
      if (!t || !stamp) return;
      const li = infoBox.querySelector('[data-rollback="' + stamp + '"]');
      const line = li ? li.parentElement.textContent.replace(/\s+/g, ' ').trim()
        .replace(/ ?回到这一版 ?$/, '') : ('.bak-' + stamp);
      const tLabel = ((META || {}).targets || []).reduce((a, x) => (x.key === t ? x.label : a), t);
      if (!window.confirm('把 ' + tLabel + ' 回滚到这一版？\n\n' + line + '\n\n'
        + '回滚会重启服务；当前状态会先另存一份备份，回滚错了可以再回滚回来。')) return;
      lock(true);
      show('回滚中…（换代码 + 重启 + 探活，一分钟内）');
      try {
        const j = await send({ action: 'rollback', only: t, from: stamp });
        await loadPanel();
        show('✓ ' + (j.args || []).join(' ') + '  （' + Math.round((j.ms || 0) / 1000) + 's）\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    
    async function doHistory() {
      lock(true);
      histBox.innerHTML = '<p class="amuted asmall" style="margin:0">读取中…</p>';
      try {
        const j = await send({ action: 'history', limit: 30 });
        const rows = j.data || [];
        if (!rows.length) { histBox.innerHTML = '<p class="amuted asmall" style="margin:0">还没有流水（第一次推送之后才有）。</p>'; return; }
        histBox.innerHTML = `<div class="atable-wrap"><table class="atable">
          <thead><tr><th>时间</th><th>谁</th><th>动作</th><th>模块</th><th>部署点</th><th>结果</th></tr></thead>
          <tbody>${rows.map(h => {
    const items = h.items || [];
    const isRb = h.action === 'rollback';
    return items.length ? items.map(i => `<tr>
      <td class="anowrap amuted asmall">${esc(t16(h.at))}</td>
      <td>${esc(h.by || '')}</td>
      <td><code class="asmall">${esc(h.action || '')}</code></td>
      <td class="asmall">${esc(i.module || (h.modules || []).join(' '))}${!isRb && i.version != null ? ' v' + esc(i.version) : ''}</td>
      <td class="asmall">${esc(i.target)}${isRb
        ? (i.version != null ? `<span class="amuted"> → v${esc(i.version)}</span>` : '')
        : (i.from != null && i.from !== i.version ? `<span class="amuted">（原 v${esc(i.from)}）</span>` : '')}</td>
      <td class="asmall">${i.ok ? '<span style="color:var(--ok, #1a7f4b)">成功</span>' : '<span style="color:var(--err, #b3261e)">失败</span>'}
        ${i.bak ? `<span class="amuted"> · ${esc(i.bak)}</span>` : ''}</td>
    </tr>`).join('') : `<tr><td class="anowrap amuted asmall">${esc(t16(h.at))}</td><td>${esc(h.by || '')}</td>
      <td><code class="asmall">${esc(h.action || '')}</code></td><td class="asmall">${esc((h.modules || []).join(' '))}</td>
      <td>—</td><td class="asmall">—</td></tr>`;
  }).join('')}</tbody></table></div>`;
      } catch (e) { histBox.innerHTML = `<p class="asmall" style="margin:0;color:var(--err, #b3261e)">✗ ${esc(e.message)}</p>`; }
      finally { lock(false); syncPush(); }
    }

    async function doStatus() {
      lock(true);
      show('读取各站版本…（要挨个连服务器，十几秒）');
      try {
        const j = await send({ action: 'status' });
        show('✓ ' + Math.round((j.ms || 0) / 1000) + 's\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    async function doCheck() {
      lock(true);
      show('只做语法校验…');
      try {
        const j = await send({ action: 'check' });
        show('✓ ' + Math.round((j.ms || 0) / 1000) + 's\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    modSel.addEventListener('change', syncPush);
    tarSel.addEventListener('change', () => { pickModuleOf(tarSel.value); syncPush(); loadPanel(); });
    btnPanel.addEventListener('click', loadPanel);
    btnStatus.addEventListener('click', doStatus);
    btnCheck.addEventListener('click', doCheck);
    btnPush.addEventListener('click', doPush);
    btnHist.addEventListener('click', doHistory);
    infoBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rollback]');
      if (b) doRollback(b.dataset.rollback);
    });

    
    loadMeta().catch(e => show('✗ 发布服务不可用：' + e.message, true));
  }

  
  function initFieldUpload() {
    document.addEventListener('click', async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-upload-for]') : null;
      if (!btn) return;
      const input = document.getElementById(btn.dataset.uploadFor);
      if (!input) return;
      const prev = document.getElementById('pv_' + btn.dataset.uploadFor);
      
      const any = btn.dataset.uploadAny === '1';
      const file = await new Promise(resolve => {
        const pick = document.createElement('input');
        pick.type = 'file';
        pick.accept = any
          ? '.pdf,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv'
          : 'image/*';
        pick.addEventListener('change', () => resolve(pick.files && pick.files[0]));
        pick.click();
      });
      if (!file) return;
      const old = btn.textContent;
      btn.disabled = true;
      btn.textContent = '上传中…';
      try {
        let blob = file;
        if (!any) {
          try { if (window.MSImage && window.MSImage.toWebp) blob = await window.MSImage.toWebp(file); } catch (err) { blob = file; }
        }
        const res = await fetch('/admin-api/upload?name=' + encodeURIComponent(file.name || ''), {
          method: 'POST', body: blob, credentials: 'same-origin',
          headers: { 'content-type': 'application/octet-stream' },
        });
        const j = await res.json();
        if (!j.ok) throw new Error(j.err || '上传失败');
        input.value = j.url;
        if (prev && !j.doc) { prev.src = j.url; prev.hidden = false; }
        if (j.doc) {
          
          const sz = $('#fSize');
          if (sz && !sz.value.trim()) {
            const kb = (j.bytes || 0) / 1024;
            sz.value = kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(kb)) + ' KB';
          }
          toast('已上传附件（' + Math.round((j.bytes || 0) / 1024) + ' KB）');
        } else {
          toast('已上传（' + Math.round((j.bytes || 0) / 1024) + ' KB）');
        }
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    });
  }

  
  function boot() {
    initConfirmForms();
    initMenuScroll();
    initBurger();
    initList();
    initMeta();
    initMedia();
    initAppearance();
    initComments();
    initStats();
    initLinks();
    initSettings();
    initFieldUpload();
    initEditor();
    initRelease();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
