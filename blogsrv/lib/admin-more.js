'use strict';

const U = require('./admin');
const A = require('./admin-db');
const M = require('./media-name');
const D = require('./db');
const { esc } = require('./md');
const { langName, allLangs } = require('./i18n');

const { icon, fmtDate, notice, kb, SITE } = U;


function metaPage(ctx, type) {
  const isTag = type === 'tag';
  const rows = A.allMetas(type);
  const kv = a => A.getOption(a);

  const list = rows.map(m => {
    let i18n = {};
    try { i18n = JSON.parse(m.names_i18n || '{}') || {}; } catch (e) { i18n = {}; }
    const miss = allLangs().filter(l => l !== 'zh' && !i18n[l]).length;
    return `<tr data-id="${m.id}">
  <td class="ameta-cell">
    <input class="ameta-name" type="text" value="${esc(m.name)}" data-id="${m.id}" data-k="name" aria-label="名称">
  </td>
  <td><code class="amuted">${esc(m.slug)}</code></td>
  <td class="anowrap amuted">${m.cnt}</td>
  <td class="anowrap">
    ${miss ? `<span class="atag draft">缺 ${miss} 种译文</span>` : '<span class="atag publish">译全</span>'}
  </td>
  <td class="anowrap aright">
    <button class="abtn sm" data-meta-save="${m.id}">保存</button>
    <button class="abtn sm adanger" data-meta-del="${m.id}" data-name="${esc(m.name)}">删除</button>
  </td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">${isTag ? '标签' : '分类'}</h1>
</div>

<div class="acols">
  <section class="acard">
    <div class="acard-h"><h2>新建${isTag ? '标签' : '分类'}</h2></div>
    <div class="acard-b">
      <div class="afield tight">
        <label>名称</label>
        <input type="text" id="newMetaName" placeholder="${isTag ? '例如：老班章（多个用逗号隔开）' : '例如：纸上谈茶'}">
      </div>
      <div class="afield tight">
        <label>别名（URL）<span class="amuted">— 留空自动生成，只用英文字母和数字</span></label>
        <input type="text" id="newMetaSlug" placeholder="auto">
      </div>
      <button class="abtn primary" id="newMetaBtn" data-type="${type}">新建</button>
    </div>
  </section>

  <section class="acard">
    <div class="acard-h"><h2>说明</h2></div>
    <div class="acard-b">
      <p class="amuted" style="margin:0;line-height:1.75">
        名称可以直接改，改完点保存。${isTag ? '<b>一次可以建多个</b>，用逗号隔开，例如 <b>熟茶,老班章</b>。' : ''}<br>
        <b>别名不要随便改</b> —— 那是地址的一部分，改了老链接就 404
        （${isTag ? '标签' : '分类'}页被搜索引擎收录过）。<br>
        别名只认英文字母和数字。名称是中文、别名又留空时，地址里会用它自己的编号
        代替（例如 <b>/tag/${isTag ? 't' : 'c'}42/</b>）—— 能打开，但不好看。
        想要好看的地址，就在「别名」里自己填一个英文词。
        ${isTag ? '标签可以有很多，写文章时在右侧勾选。' : '分类建议保持少量，读者靠它认路。'}
      </p>
    </div>
  </section>
</div>

<div class="atable-wrap">
<table class="atable">
  <thead><tr><th>名称</th><th>别名</th><th>${isTag ? '文章数' : '文章数'}</th><th>译文</th><th></th></tr></thead>
  <tbody>${list || `<tr><td colspan="5" class="amuted">还没有${isTag ? '标签' : '分类'}。</td></tr>`}</tbody>
</table>
</div>
`;

  return { title: isTag ? '标签' : '分类', active: isTag ? 'tags' : 'cats', body, wide: true,
    currentPath: isTag ? '/admin/tags' : '/admin/cats' };
}


function mediaPage(ctx) {
  
  const q = (ctx && ctx.url && ctx.url.searchParams) || null;
  const from = String((q && q.get('from')) || '');
  const page = Math.max(1, Number((q && q.get('p')) || 1) || 1);
  const PER = 240;

  const MEDIA = require('./media');
  const c = (() => { try { return MEDIA.counts({}); } catch (e) { return { live: 0, trash: 0, site: 0, up: 0, bytes: 0 }; } })();

  
  const wantAll = String((q && q.get('all')) || '') === '1';
  const pool = (() => {
    try { return MEDIA.list({ limit: 100000, from, all: wantAll }); } catch (e) { return []; }
  })();
  const totalPages = Math.max(1, Math.ceil(pool.length / PER));
  const cur = Math.min(page, totalPages);
  const items = pool.slice((cur - 1) * PER, cur * PER);

  const total = pool.reduce((a, x) => a + x.size, 0);
  const webp = pool.filter(x => /\.webp$/i.test(x.name)).length;
  const noAlt = pool.filter(x => x.alt === null).length;
  const nSite = pool.filter(x => x.fromSite).length;
  const nUp = pool.length - nSite;

  const tab = (key, label, n) => `<a class="atab-l${from === key ? ' on' : ''}" href="/admin/media${key ? '?from=' + key : ''}">${esc(label)}<b>${n.toLocaleString('en-US')}</b></a>`;
  const pager = totalPages > 1 ? `<div class="apager">${Array.from({ length: Math.min(totalPages, 14) }, (_, i) => {
    const n = i + 1;
    return `<a class="apg${n === cur ? ' on' : ''}" href="/admin/media?${from ? 'from=' + from + '&' : ''}p=${n}">${n}</a>`;
  }).join('')}${totalPages > 14 ? `<span class="amuted">…共 ${totalPages} 页</span>` : ''}</div>` : '';

  const grid = items.map(m => {
    const shown = m.alt === null ? '' : m.alt;
    const label = shown || M.humanName(m.name);
    return `<figure class="amedia-i${m.alt === null ? ' is-noalt' : ''}${m.fromSite ? ' is-site' : ''}" data-url="${esc(m.url)}">
  <div class="amedia-thumb">
    <img src="${esc(m.url)}" alt="${esc(label || '图片')}" loading="lazy">
    ${m.alt === null ? '<span class="amedia-miss">缺 alt</span>' : ''}
  </div>
  <figcaption>
    <span class="amedia-n" title="${esc(m.name)}">${esc(m.name)}</span>
    <label class="amedia-altw">
      <span class="amedia-altl">alt</span>
      <input class="amedia-alt" type="text" maxlength="200" data-alt-for="${esc(m.url)}"
        value="${esc(shown)}" placeholder="点这里补一句">
    </label>
    <span class="amuted">${kb(m.size)} · ${esc(m.mtime)}${m.original ? ' · 原文件名 ' + esc(m.original) : ''}</span>
  </figcaption>
  <div class="amedia-act">
    <button type="button" class="abtn sm" data-copy="${esc(m.url)}">复制地址</button>
    <button type="button" class="abtn sm adanger" data-del-media="${esc(m.url)}">删除</button>
  </div>
</figure>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">媒体库</h1>
  <div class="ahead-act">
    <input type="file" id="mediaPick" accept="image/*" multiple hidden>
    <button class="abtn primary" id="mediaUploadBtn">＋ 上传图片</button>
  </div>
</div>

${/* ★ 回收站与体检入口（2026-12-08）：放在标题下面而不是塞进页签。
     老吕要的是"删除有后悔药"，那这颗药得在**删之前**就看得见 ——
     藏在页签里的话，人删完就关页面了，30 天后才想起"我的图呢"。 */''}
<div class="atabs" style="margin-bottom:10px">
  <a class="atab-l${!from ? ' on' : ''}" href="/admin/media">图片库<b>${c.live.toLocaleString('en-US')}</b></a>
  <a class="atab-l" href="/admin/media/trash">回收站<b>${c.trash}</b></a>
  <span class="amuted" style="margin-left:auto;align-self:center;font-size:13px">
    删除的图片保留 ${MEDIA.KEEP_DAYS} 天，之后自动真删
  </span>
  <button class="abtn sm" id="mediaBackfillBtn" title="把目录里已有、但数据库还没登记的文件补录进来">登记存量</button>
  <button class="abtn sm" id="mediaSweepBtn" title="目录里有、数据库里没有记录的文件 → 移入回收站">清扫无记录文件</button>
</div>

${noAlt ? notice('warn', `有 ${noAlt} 张还没写 alt。图片的 alt 是给两类人看的：靠读屏软件的人，和搜索引擎的图片检索。一句话说清"这张图画的是什么"就够了，不必是完整句子。`) : ''}
<div class="atabs">${tab('', '全部', pool.length)}${tab('site', '源站导入', nSite)}${tab('up', '本地上传', nUp)}</div>
${notice('info', `当前筛选共 ${pool.length.toLocaleString('en-US')} 张，合计 ${kb(total)}，其中 webp ${webp} 张。${nSite ? `「源站导入」是从老站导进来的图，正文直接按 /static/img/** 引用，**不要改名或挪目录**，否则文章会破图。` : ''}`)}
<datalist id="mediaUploadResult"></datalist>

${items.length ? `<div class="amedia-grid">${grid}</div>${pager}` : `<div class="aempty"><p>媒体库还是空的。</p>
  <button class="abtn primary" id="mediaUploadBtn2">上传第一张</button></div>`}
`;

  return { title: '媒体库', active: 'media', body, wide: true, currentPath: '/admin/media' };
}


function mediaTrashPage(ctx) {
  const MEDIA = require('./media');
  const list = (() => { try { return MEDIA.trashList({ limit: 500 }); } catch (e) { return []; } })();
  const c = (() => { try { return MEDIA.counts({}); } catch (e) { return { live: 0, trash: 0 }; } })();

  const rows = list.map(x => {
    
    const left = Math.max(0, MEDIA.KEEP_DAYS - x.days);
    return `<tr data-id="${x.id}">
  <td><div class="amedia-thumb" style="width:64px;height:64px;display:flex;align-items:center;justify-content:center;background:var(--wash)"><span class="amuted" style="font-size:11px">已移出</span></div></td>
  <td>
    <b>${esc(x.name)}</b>
    <div class="amuted" style="font-size:12px;margin-top:2px">${esc(x.url)}</div>
  </td>
  <td>${kb(x.size)}</td>
  <td class="amuted">${esc(x.createdAt)}</td>
  <td>${esc(String(x.deletedAt).slice(0, 10))}
    <div class="amuted" style="font-size:12px">${left > 0 ? '还剩 ' + left + ' 天' : '已到期'}</div></td>
  <td class="amuted" style="font-size:12px">${x.note === 'orphan-sweep' ? '无记录被清扫'
    : x.note === 'orphan-adopted' ? '删除时补录'
      : x.note === 'backfill' || x.note === 'admin-backfill' ? '存量补录'
        : '手动删除'}</td>
  <td class="anowrap">
    <button class="abtn sm" data-restore="${x.id}">恢复</button>
    <button class="abtn sm adanger" data-purge="${x.id}">彻底删除</button>
  </td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">回收站</h1>
  <div class="ahead-act">
    <a class="abtn" href="/admin/media">← 回媒体库</a>
    ${list.length ? `<button class="abtn adanger" id="mediaEmptyBtn">清空回收站</button>` : ''}
  </div>
</div>

${notice('info', `删除的图片会在这里放 ${MEDIA.KEEP_DAYS} 天，之后自动真删。
恢复就是把文件移回原位置、记录重新变成"在用"，文章里的引用立刻重新生效。`)}

${list.length ? `
<table class="atable amedia-trash">
  <thead><tr><th></th><th>文件</th><th>大小</th><th>上传日期</th><th>删除日期</th><th>来源</th><th>操作</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
${list.length >= 500 ? notice('warn', '回收站超过 500 项，这里只列最近的 500 项。建议点「清空回收站」——真要用某一张，它通常就在最前面。') : ''}
` : `<div class="aempty"><p>回收站是空的。</p>
<p class="amuted">这里只放被删掉的图片。删图之后如果后悔，30 天内都能在这儿找回。</p></div>`}
`;

  return { title: '回收站', active: 'media', body, wide: true, currentPath: '/admin/media/trash' };
}

const CM_STATUS = { pending: '待审', approved: '已通过', spam: '垃圾' };
const CM_BADGE = { pending: 'draft', approved: 'publish', spam: 'trash' };

function commentsPage(ctx) {
  const q = ctx.url.searchParams;
  const status = ['pending', 'approved', 'spam'].includes(q.get('status')) ? q.get('status') : 'all';
  const kind = ['normal', 'segment'].includes(q.get('kind')) ? q.get('kind') : '';
  const kw = (q.get('kw') || '').trim();
  const page = Number(q.get('page') || 1);

  const r = A.listComments({ status, kind, kw, page, perPage: 20 });
  const c = A.commentCounts();

  const baseQs = (extra = {}) => {
    const p = new URLSearchParams();
    const s = { status, kind, kw, ...extra };
    if (s.status && s.status !== 'all') p.set('status', s.status);
    if (s.kind) p.set('kind', s.kind);
    if (s.kw) p.set('kw', s.kw);
    const str = p.toString();
    return '/admin/comments' + (str ? '?' + str : '');
  };

  const tabs = [
    ['all', '全部', c.all], ['pending', '待审', c.pending],
    ['approved', '已通过', c.approved], ['spam', '垃圾', c.spam],
  ].map(([k, label, n]) => `<a class="atab${status === k ? ' on' : ''}" href="${esc(baseQs({ status: k, page: 1 }))}">${esc(label)} <span>${n}</span></a>`).join('');

  const rows = r.rows.map(x => {
    const seg = x.kind === 'segment';
    const body = String(x.body || '');
    return `<tr data-id="${x.id}">
  <td class="acheck"><input type="checkbox" name="cids" value="${x.id}" aria-label="选择"></td>
  <td class="cm-cell">
    <div class="cm-head">
      <b>${esc(x.author_name || '匿名')}</b>
      <span class="atag ${CM_BADGE[x.status] || 'trash'}">${CM_STATUS[x.status] || x.status}</span>
      ${seg ? `<span class="atag private">段评·第${esc(x.anchor_ref || '?')}段</span>` : ''}
      ${x.parent_id ? '<span class="atag draft">回复</span>' : ''}
    </div>
    ${x.quote ? `<div class="cm-q amuted asmall">${esc(String(x.quote).slice(0, 120))}</div>` : ''}
    <div class="cm-body">${esc(body.length > 600 ? body.slice(0, 600) + '…' : body)}</div>
    ${x.anchor_quote ? `<div class="cm-q amuted asmall">引用：“${esc(String(x.anchor_quote).slice(0, 120))}”</div>` : ''}
    <div class="amuted asmall">
      ${x.title
        ? `于 <a href="/admin/posts/${x.content_id}">${esc(x.title)}</a>`
        : '<span class="adanger">（原文已删除）</span>'}
      ${x.slug && x.title ? ` · <a href="/${esc(x.slug)}.html#cm-${x.id}" target="_blank" rel="noopener">在页面上看</a>` : ''}
      ${x.author_email ? ` · ${esc(x.author_email)}` : ''}
      ${x.ip ? ` · IP ${esc(x.ip)}` : ''}
    </div>
    <div class="arow-act">
      ${x.status !== 'approved' ? `<button type="button" data-cm-act="approved" data-id="${x.id}">通过</button>` : ''}
      ${x.status !== 'pending' ? `<button type="button" data-cm-act="pending" data-id="${x.id}">退回待审</button>` : ''}
      ${x.status !== 'spam' ? `<button type="button" data-cm-act="spam" data-id="${x.id}">标为垃圾</button>` : ''}
      <button type="button" class="adanger" data-cm-del="${x.id}" data-name="${esc(x.author_name)}">删除</button>
    </div>
  </td>
  <td class="anowrap amuted">${fmtDate(x.created_at)}</td>
</tr>`;
  }).join('');

  const mod = String(A.getOption('comment.moderation') === null ? '1' : A.getOption('comment.moderation')) === '1';
  const maxLinks = A.getOption('comment.max_links') || '3';
  const black = A.getOption('comment.blacklist') || '';
  const banned = A.getOption('comment.banned') || '';

  
  const cmSettings = ctx.adminRole === 'author' ? '' : `
<section class="acard" id="cmSettings">
  <div class="acard-h"><h2>评论设置</h2></div>
  <div class="acard-b">
    <div class="afield tight">
      <label class="acheck-row">
        <input type="checkbox" id="cmMod" ${mod ? 'checked' : ''}>
        <span>先审后发<span class="amuted">— 关掉后新评论立即显示（垃圾过滤仍然有效）</span></span>
      </label>
    </div>
    <div class="afield tight">
      <label for="cmMaxLinks">单条评论最多允许的链接数</label>
      <input type="number" id="cmMaxLinks" min="0" max="20" value="${esc(String(maxLinks))}">
      <p class="amuted ahint">超过就直接进垃圾。填 0 表示不限制。</p>
    </div>
    <div class="afield tight">
      <label for="cmBlack">内容关键词黑名单<span class="amuted">— 每行一个，命中即进垃圾</span></label>
      <textarea id="cmBlack" rows="4" placeholder="代开发票&#10;加微信">${esc(black)}</textarea>
    </div>
    <div class="afield tight">
      <label for="cmBanned">昵称 / 邮箱黑名单<span class="amuted">— 每行一个，命中即进垃圾</span></label>
      <textarea id="cmBanned" rows="3">${esc(banned)}</textarea>
    </div>
    <button class="abtn primary" id="cmSaveSettings">保存设置</button>
  </div>
</section>`;

  const body = `
<div class="ahead">
  <h1 class="ah1">评论</h1>
  ${/* ★ 博主版后台不给「评论设置」（2026-12-04）：先审后发 / 链接上限 /
        黑名单都是**全站**配置（options 里一条，所有租户共用）。
        给了他就是给了一个点了没反应的按钮 —— `/admin-api/comment/settings`
        那边已经 403，界面上再摆一个"保存设置"就是在骗人。 */''}
  ${ctx.adminRole === 'author' ? '' : `<div class="ahead-act">
    <a class="abtn ghost" href="#cmSettings">评论设置</a>
  </div>`}
</div>

<div class="atabs">${tabs}</div>

<form class="afilter" method="get" action="/admin/comments">
  ${status !== 'all' ? `<input type="hidden" name="status" value="${esc(status)}">` : ''}
  <input type="search" name="kw" value="${esc(kw)}" placeholder="搜评论内容、昵称或文章标题…" aria-label="搜索评论">
  <select name="kind" aria-label="按类型筛选">
    <option value="">全部类型</option>
    <option value="normal"${kind === 'normal' ? ' selected' : ''}>普通评论</option>
    <option value="segment"${kind === 'segment' ? ' selected' : ''}>段评</option>
  </select>
  <button class="abtn" type="submit">筛选</button>
  ${kw || kind ? `<a class="abtn ghost" href="${esc(baseQs({ kw: '', kind: '', page: 1 }))}">清除</a>` : ''}
</form>

${r.rows.length ? `
<div class="abulk">
  <select id="cmBulkAct" aria-label="批量操作">
    <option value="">批量操作</option>
    <option value="approved">通过并显示</option>
    <option value="pending">退回待审</option>
    <option value="spam">标为垃圾</option>
    <option value="delete">彻底删除</option>
  </select>
  <button class="abtn" type="button" id="cmBulkGo">应用</button>
  <span class="amuted" id="cmBulkCount"></span>
</div>

<div class="atable-wrap">
<table class="atable acmlist">
  <thead><tr>
    <th class="acheck"><input type="checkbox" id="cmCheckAll" aria-label="全选"></th>
    <th>评论</th><th>时间</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
</div>
${U.pager(baseQs({ page: 1 }), r.page, r.pages)}
` : `<div class="aempty">
  <p>${kw || kind ? '没有匹配的评论。' : (status === 'pending' ? '没有待审的评论，很干净。' : '还没有评论。')}</p>
  ${status === 'spam' ? '<p class="amuted">被判定为垃圾的评论不会出现在前台，可以批量删掉。</p>' : ''}
</div>`}

${cmSettings}
`;

  return { title: '评论', active: 'comments', body, wide: true, currentPath: '/admin/comments' };
}


function i18nPage() {
  const langs = allLangs().filter(l => l !== 'zh');
  const d = A.open();
  const total = d.prepare("SELECT COUNT(*) n FROM contents WHERE status='publish' AND type='post'").get().n;

  const rows = langs.map(l => {
    const pub = d.prepare(
      `SELECT COUNT(*) n FROM poly_contents p JOIN contents c ON c.id=p.group_id
        WHERE p.lang=? AND p.status='publish' AND c.status='publish' AND c.type='post'`).get(l).n;
    const manual = d.prepare(
      'SELECT COUNT(*) n FROM poly_contents WHERE lang=? AND manual_override=1').get(l).n;
    const pct = total ? Math.round(pub / total * 100) : 0;
    return `<tr>
  <td class="anowrap"><b>${esc(langName(l))}</b> <code class="amuted">${l}</code></td>
  <td class="anowrap">${pub} / ${total}</td>
  <td style="width:40%">
    <div class="abar-track"><div class="abar-fill${pct === 100 ? ' full' : ''}" style="width:${pct}%"></div></div>
  </td>
  <td class="anowrap amuted">${pct}%</td>
  <td class="anowrap amuted">${manual} 条人工</td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead"><h1 class="ah1">多语言</h1></div>

${notice('info', `中文原文 ${total} 篇。下表是各语言已发布的译文数量。「人工」= 有人改过，AI 重译会跳过这些行。`)}
<div class="atable-wrap"><table class="atable">
  <thead><tr><th>语言</th><th>已译</th><th>覆盖</th><th></th><th>备注</th></tr></thead>
  <tbody>${rows}</tbody></table></div>

<section class="acard" style="margin-top:20px">
  <div class="acard-h"><h2>怎么加译文</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0;line-height:1.8">
      进任意一篇文章，正文下面有「多语言正文」区，切到对应语言填标题和正文即可。
      保存时自动标记为人工译文，以后跑 AI 重译不会覆盖。<br>
      没填的语言，前台访问时会给中文原文（不会 404），语言切换菜单里也只列出已有译文的版本。
    </p>
  </div>
</section>
`;
  return { title: '多语言', active: 'i18n', body, wide: true, currentPath: '/admin/i18n' };
}


function appearancePage(o) {
  const CSS = require('./theme-css');
  const T = require('./theme');
  const isAdmin = String((o && o.adminRole) || '') === 'admin'
    || String((o && o.me && o.me.role) || '') === 'admin';
  const bid = Number(A.blogId()) || 1;
  const cur = isAdmin ? T.fallback() : (T.KINDS.has(D.opt('blog.palette', '')) ? D.opt('blog.palette', '') : T.fallback());
  const list = T.list();

  
  const cards = list.map(t => `<label class="atheme${cur === t.key ? ' on' : ''}" data-key="${esc(t.key)}">
  <input type="radio" name="palette" value="${esc(t.key)}" ${cur === t.key ? 'checked' : ''}>
  <div class="atheme-sw">${(t.swatch || []).map(c => `<i style="background:${esc(c)}"></i>`).join('')}</div>
  <div class="atheme-t">
    <b>${esc(t.name || t.key)}</b>
    <span class="atag ${cur === t.key ? 'publish' : 'pick'}"
      data-tag data-tag-base="${cur === t.key ? 'now' : 'pick'}"
      data-t-now="默认" data-t-pick="设为默认">${cur === t.key ? '默认' : '设为默认'}</span>
    <p>${esc(t.desc || '')}</p>
  </div>
</label>`).join('');

  const side = A.getOption('theme.options') || '{}';
  const latestN = (() => { try { return JSON.parse(side).latest_n || 8; } catch (e) { return 8; } })();
  const curName = (list.find(x => x.key === cur) || {}).name || cur;

  
  
  
  const LAYOUT_INFO = {
    laolv: {
      desc: '三栏、点线分隔、左栏放目录与导航。文章卡带摘要，适合"持续更新的博客"。正文 17px/1.78。',
    },
    teabook: {
      desc: '把网站当成一本书出版：章节号、细线、书页底色，衬线标题。适合"一章一章写下去"的长篇内容站。',
    },
    teadoc: {
      desc: '左栏「全部文章」树（分类分组）、右栏文内目录 + 收藏笔记、首页大 hero。衬线标题，适合"按顺序读的教程站"。已被「茶书」取代，留作备用。',
    },
    liumo: {
      desc: '大留白、无 hero，主列窄、字距松，像一篇写得很干净的随笔。适合"少而精"的个人写作。',
    },
    jianbai: {
      desc: '白卡片 + 左右竖线分层 + 左侧图标栏。边界清楚、信息分区明显，适合"条目多、要一眼分清"的站。',
    },
    vitedoc: {
      desc: 'VitePress 风：顶栏 + 左栏目录 + 正文 + 右侧大纲，靛蓝主色。适合"技术手册、产品说明书"。',
    },
    kangri: {
      desc: '从 kangri.org 整站移植：专题、编年、词典、人物页各有专用版式。只在特定站点按需启用。',
    },
    corp: {
      desc: '企业站：产品/案例/招聘/下载四个栏目 + 首页区块 + 询盘表单 + 结构化数据。绑定独立域名后前台才走这一套。',
    },
  };
  const curLayout = CSS.layoutDir(D.opt('blog.layout', '') || 'laolv');
  const layoutKeys = isAdmin ? [...CSS.LAYOUTS] : CSS.BLOG_LAYOUTS.slice();
  const layoutCards = layoutKeys.map(k => {
    const info = LAYOUT_INFO[k] || { desc: '' };
    const name = CSS.layoutName(k);          
    const on = k === curLayout;
    return `<label class="alayout${on ? ' on' : ''}" data-key="${esc(k)}">
  <input type="radio" name="layout" value="${esc(k)}" ${on ? 'checked' : ''}>
  <div class="alayout-t">
    <b>${esc(name)}</b>
    <span class="atag ${on ? 'publish' : 'pick'}"
      data-tag data-tag-base="${on ? 'now' : 'pick'}"
      data-t-now="当前" data-t-pick="选用这个主题">${on ? '当前' : '选用这个主题'}</span>
    <p>${esc(info.desc)}</p>
  </div>
</label>`;
  }).join('') + `<div class="apal-bar">
    <button class="abtn primary" id="saveLayout">应用版式</button>
    <a class="abtn ghost" href="/" target="_blank" rel="noopener">看前台</a>
    <span class="amuted">版式只影响这个博客，不会推给其它站</span>
  </div>`;

  const body = `
<div class="ahead"><h1 class="ah1">外观</h1></div>

<section class="acard">
  <div class="acard-h">
    <h2>版式</h2>
    <span class="amuted">每个博客各选一套，互不影响</span>
  </div>
  <div class="acard-b">
    ${layoutCards}
  </div>
</section>

${`
<section class="acard">
  <div class="acard-h">
    <h2>色系</h2>
    <p class="amuted">${isAdmin
      ? '选完点「应用」。应用后七个频道同时换色，访客看到的初始色就是这个。'
      : '选完点「应用」。只影响你这个博客，别的站不受影响，全站默认色系也不动。'}</p>
  </div>
  <div class="acard-b">
    <div class="athemes athemes-pal">${cards}</div>
    <div class="apal-bar">
      <button class="abtn primary" id="saveTheme">应用色系</button>
      <a class="abtn ghost" id="palettePreview" href="/?palette=${esc(cur)}" target="_blank" rel="noopener">在新窗口看效果</a>
      <span class="amuted" id="paletteNow">当前：${esc(curName)}</span>
    </div>
    <p class="amuted ahint">访客可以在页脚点色点换配色，那是他自己的偏好（存 30 天），不影响你这里的默认值。
      预览链接只对已登录的管理员生效，普通访客打开就是默认色系 —— 免得搜索引擎爬到一堆同内容页面。</p>
    <div id="paletteSync" class="apal-sync" hidden></div>
  </div>
</section>

${isAdmin ? `
<section class="acard">
  <div class="acard-h"><h2>侧栏与列表</h2></div>
  <div class="acard-b">
    <div class="afield tight">
      <label for="latestN">侧栏「最新文章」显示条数</label>
      <input type="number" id="latestN" min="1" max="30" value="${latestN}">
    </div>
    <button class="abtn" id="saveSideOpt">保存</button>
  </div>
</section>
` : `
<section class="acard">
  <div class="acard-h"><h2>侧栏与列表</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0;line-height:1.75">
      侧栏条数属于<b>站点级设置</b>（全站共用一份），要改请找站长。
      上面那两块 —— 版式与色系 —— 都是你自己的，随时可以换。
    </p>
  </div>
</section>
`}
`
}
`;
  return { title: '外观', active: 'appearance', body, currentPath: '/admin/appearance' };
}


function usersPage(ctx) {
  const body = `
<div class="ahead"><h1 class="ah1">用户</h1></div>

${notice('info', '账号不在这套博客的库里 —— 统一账号中心（accountd）管理，各频道共用同一个登录态（Cookie 的域按本站域名自动算）。')}

<section class="acard">
  <div class="acard-h"><h2>当前登录</h2></div>
  <div class="acard-b">
    <dl class="adl">
      <dt>账号</dt><dd>${esc(ctx.me.username || '')}</dd>
      <dt>昵称</dt><dd>${esc(ctx.me.nickname || '')}</dd>
      <dt>角色</dt><dd>${ctx.me.role === 'admin' ? '超级管理员' : '普通用户'}</dd>
    </dl>
    <a class="abtn" href="/my" target="_blank" rel="noopener">打开账号中心 →</a>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>用户与站点管理</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 12px;line-height:1.75">
      注册审核、用户列表、站点管理都在账号中心做，这里不重复造一套
      —— 两处都能改的话，迟早出现"这边改了那边没同步"。
    </p>
    <a class="abtn" href="/my" target="_blank" rel="noopener">账号中心</a>
  </div>
</section>
`;
  return { title: '用户', active: 'users', body, currentPath: '/admin/users' };
}


function statsCard(g, field) {
  const enabled = String(g('stats.enabled', '1')) !== '0';
  
  const origin = g('stats.origin', '') || (process.env.STAT_ORIGIN || '');
  const siteId = String(g('stats.site_id', '')).trim();
  const foot = g('stats.foot', '');
  const footHasSjs = /<\/?script[^>]+src=["']?https?:\/\/[^"'\s>]+\/s\.js/i.test(foot);

  const preview = !enabled ? '（已关闭，页面不输出统计代码）'
    : footHasSjs ? '（使用你在「其它自定义代码」里粘贴的那段 s.js）'
      : siteId ? `<script async src="${origin}/s.js" data-site="${siteId}"></script>`
        : '（还没填站点 ID，页面不会输出统计代码）';
  const ok = enabled && (siteId || footHasSjs);

  return `<section class="acard" id="statCard">
  <div class="acard-h">
    <h2>统计</h2>
    <span class="atag ${ok ? 'publish' : 'draft'}">${ok ? '已接入' : '未接入'}</span>
  </div>
  <div class="acard-b">
    <div class="afield tight">
      <label class="acheck-row">
        <input type="checkbox" id="statEnabled" ${enabled ? 'checked' : ''}>
        <span>启用访问统计<span class="amuted">— 关掉后页面完全不输出统计脚本</span></span>
      </label>
    </div>
    ${field('stats.origin', '统计服务地址', '留空 = 不装统计。要统计就填本站的统计服务地址（如 https://本站域名）')}
    <div class="afield tight">
      <label for="s_stats.site_id">站点 ID<span class="amuted">— 统计后台「站点 → 安装代码」里那串 8 位字符</span></label>
      <input type="text" id="s_stats.site_id" name="stats.site_id" value="${esc(siteId)}"
             placeholder="例如 b1ee735e" autocomplete="off" spellcheck="false">
    </div>
    <div class="afield tight">
      <label>页面实际会输出的代码</label>
      <pre class="acode" id="statPreview">${esc(preview)}</pre>
    </div>
    ${footHasSjs ? `<p class="amuted ahint">「其它自定义代码」里已有一段 s.js —— 会优先用你贴的那段，
      上面的站点 ID 只作备用，不会重复上报。</p>` : ''}
    <button class="abtn primary" id="statSave">保存统计设置</button>
    ${origin ? `<a class="abtn ghost" href="${esc(origin)}/admin" target="_blank" rel="noopener">去统计后台看数据</a>` : ''}
  </div>
</section>`;
}

function linksCard(g) {
  let rows = [];
  try {
    const arr = JSON.parse(g('links', '') || '[]');
    if (Array.isArray(arr)) rows = arr;
  } catch (e) { rows = []; }

  const text = rows.map(x =>
    [x.name || '', x.url || '', x.desc || ''].join(' | ').replace(/\s*\|\s*$/, '')
  ).join('\n');

  return `<section class="acard" id="linksCard">
  <div class="acard-h">
    <h2>友链与网址导航</h2>
    <span class="atag ${rows.length ? 'publish' : 'draft'}">${rows.length ? rows.length + ' 条' : '空'}</span>
  </div>
  <div class="acard-b">
    <div class="afield tight">
      <label for="linksText">一行一条，格式：<code>名称 | 网址 | 说明</code>
        <span class="amuted">— 说明可以省略；网址必须带 https://</span></label>
      <textarea id="linksText" rows="6" spellcheck="false"
        placeholder="学茶网 | https://xuecha.org/ | 跟老吕学茶">${esc(text)}</textarea>
    </div>
    <button class="abtn primary" id="linksSave">保存友链</button>
    <a class="abtn ghost" href="/links" target="_blank" rel="noopener">看这一页</a>
    <p class="amuted ahint">保存在 options.links（JSON）。前台 /links 与各语言的 /en/links 都会读到。</p>
  </div>
</section>`;
}

function settingsPage(ctx) {
  const sp = (ctx && ctx.url && ctx.url.searchParams) || new URLSearchParams();
  const tab = ['site', 'blogger', 'social', 'adv'].includes(sp.get('tab')) ? sp.get('tab') : 'site';

  const g = (n, dflt = '') => {
    const v = A.getOption(n);
    return v === null ? dflt : v;
  };

  const field = (name, label, hint, opts = {}) => {
    const v = g(name);
    const input = opts.textarea
      ? `<textarea name="${name}" rows="${opts.rows || 3}" placeholder="${esc(opts.ph || '')}">${esc(v)}</textarea>`
      : `<input type="${opts.type || 'text'}" name="${name}" value="${esc(v)}" placeholder="${esc(opts.ph || '')}">`;
    return `<div class="afield tight">
      <label for="s_${name}">${esc(label)}${hint ? `<span class="amuted">— ${esc(hint)}</span>` : ''}</label>
      ${input}
    </div>`;
  };

  const TABS = [['site', '站点'], ['blogger', '博主与社交'], ['adv', '高级']];
  const tabs = `<div class="atabs">${TABS.map(([k, label]) =>
    `<a class="atab${tab === k ? ' on' : ''}" href="/admin/settings?tab=${k}">${esc(label)}</a>`).join('')}</div>`;

  let panels = '';
  if (tab === 'site') {
    panels = `<div class="acols">
  <section class="acard">
    <div class="acard-h"><h2>站点</h2></div>
    <div class="acard-b">
      ${field('site.name', '站点名称', '显示在标题与页脚')}
      ${field('site.subtitle', '副标题', '页脚与分享卡片用')}
      ${field('site.description', '站点描述', 'SEO description', { textarea: true })}
      ${field('site.icp', 'ICP 备案号', '留空则不显示。★ 默认就是空的 —— 别人拿走这套程序，页面上不该印着我们的号')}
      ${field('site.company_host', '企业站域名', '如 company.example.com。绑定后这个域名显示企业站，本站仍是博客；留空 = 不绑定')}
      <p class="amuted ahint">企业站用<b>同一套库、同一个后台</b>：内容在「企业站」菜单里管，后台永远只有一个。<br>
        绑定域名前先把它解析到本站（Caddy 也要有这一段），否则域名打不开页面。</p>
    </div>
  </section>
  <section class="acard">
    <div class="acard-h"><h2>位置与地图</h2>
      <p class="amuted">填了坐标，/contact 页就会出现地图卡（一键导航）</p></div>
    <div class="acard-b">
      ${field('map.lat', '纬度', '如 21.9718。★ 用高德/腾讯地图取点（GCJ-02），别用 GPS 原始坐标，差 100–700 米')}
      ${field('map.lng', '经度', '如 100.4524')}
      ${field('map.zoom', '地图缩放', '留空 = 15。数字越大越近，15 大约是一个街区')}
      ${field('map.name', '地点名称', '地图卡标题，如：后月勐海茶厂')}
      ${field('map.addr', '详细地址', '会显示在地图下方，也会被「复制地址」按钮原样复制')}
      ${field('map.tel', '联系电话', '地图卡里给一个可点的拨号入口；留空则不显示')}
      <p class="amuted ahint">企业站读的是「企业站 → 企业信息」里的坐标；这里填了会优先用这里的。<br>
        坐标和地址都空着时，<b>/contact 不出这一页</b>（页脚也不会出现入口）—— 不给访客一个空页面。</p>
    </div>
  </section>
  <section class="acard">
    <div class="acard-h"><h2>列表与分页</h2></div>
    <div class="acard-b">
      ${field('theme.options.per_page', '每页文章数', '首页与列表页')}
      <p class="amuted ahint">改完设置后前台缓存 30 秒内自动生效，不用重启。</p>
    </div>
  </section>
</div>`;
  } else if (tab === 'blogger') {
    panels = `<div class="acols">
  <section class="acard">
    <div class="acard-h"><h2>博主信息</h2></div>
    <div class="acard-b">
      ${field('blogger.nick', '昵称')}
      ${field('blogger.role', '身份', '例如：茶人 · 写作者')}
      ${field('blogger.bio', '介绍', '', { textarea: true })}
      ${field('blogger.avatar', '头像地址', '留空用默认图标')}
      ${field('blogger.cover', '封面图地址', '留空用渐变')}
    </div>
  </section>
  <section class="acard">
    <div class="acard-h"><h2>社交</h2></div>
    <div class="acard-b">
      ${field('blogger.email', '邮箱')}
      ${field('blogger.wechat', '微信')}
      ${field('blogger.weibo', '微博')}
      ${field('blogger.github', 'GitHub')}
      ${field('blogger.bilibili', '哔哩哔哩')}
      ${field('blogger.qr', '公众号二维码图片地址')}
    </div>
  </section>
</div>`;
  } else {
    panels = `<section class="acard">
    <div class="acard-h"><h2>其它自定义代码</h2></div>
    <div class="acard-b">
      ${field('stats.foot', '页脚注入的 HTML', '这里会真的注入到 </body> 前；s.js 不重复输出', { textarea: true, rows: 4 })}
      <p class="amuted ahint">只放第三方脚本（百度统计、客服挂件等）。统计代码请用下面那张卡的站点 ID。</p>
    </div>
  </section>

${statsCard(g, field)}

${linksCard(g)}`;
  }

  const body = `
<div class="ahead">
  <h1 class="ah1">设置</h1>
  <button class="abtn primary" id="saveSettings">保存设置</button>
</div>

${tabs}
${panels}
`;
  return { title: '设置', active: 'settings', body, wide: true, currentPath: '/admin/settings' };
}


function blogsetPage(ctx) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { B = null; }
  if (!B) return null;
  const blog = B.current();
  
  if (!blog || !blog.id || !blog.subdomain) return null;

  const base = String(B.baseDomain() || '');
  const home = 'https://' + blog.subdomain + (base ? '.' + base : '');
  const title = String(blog.title || '');
  const desc = String(blog.desc || '');
  const opened = String(blog.created_at ? fmtDate(new Date(Number(blog.created_at)).toISOString()) : '');

  const body = `
<div class="ahead">
  <h1 class="ah1">博客设置</h1>
  <div class="ahead-act">
    <a class="abtn ghost" href="${esc(home + '/')}" target="_blank" rel="noopener">看看博客</a>
  </div>
</div>

<form class="acard" method="post" action="/admin/blog/do">
  <div class="acard-h"><h2>这是什么博客</h2></div>
  <div class="acard-b">
    <div class="afield">
      <label for="bsTitle">博客名<span class="amuted">— 显示在浏览器标签页和页头，最多 40 字</span></label>
      <input type="text" id="bsTitle" name="title" value="${esc(title)}" maxlength="40"
        placeholder="例如：山里茶事" required>
    </div>
    <div class="afield">
      <label for="bsDesc">一句话简介<span class="amuted">— 首页副标题和搜索结果里用，最多 120 字</span></label>
      <input type="text" id="bsDesc" name="desc" value="${esc(desc)}" maxlength="120"
        placeholder="例如：在勐海住了十年，只写喝得懂的茶。">
    </div>
    <button class="abtn primary" type="submit">保存</button>
    <span class="amuted" style="margin-left:10px">改完前台立刻生效，不用重启。</span>
  </div>
</form>

<section class="acard" style="margin-top:18px">
  <div class="acard-h"><h2>地址</h2></div>
  <div class="acard-b">
    <dl class="adl">
      <dt>博客地址</dt><dd><a class="alink" href="${esc(home + '/')}" target="_blank" rel="noopener">${esc(blog.subdomain + (base ? '.' + base : ''))}</a></dd>
      <dt>后台地址</dt><dd><code>${esc(home + '/admin')}</code></dd>
      ${opened ? `<dt>开通于</dt><dd>${esc(opened)}</dd>` : ''}
      <dt>状态</dt><dd>${String(blog.status) === 'open' ? '正常' : '已关闭'}</dd>
    </dl>
    <p class="amuted" style="margin:14px 0 0;line-height:1.8">
      这个地址指向你自己的一份内容，和别人的博客互不干扰 ——
      你在这里发的文章，只会出现在这个地址上。
    </p>
    <p class="amuted" style="margin:8px 0 0;line-height:1.8">
      想换地址（换一层子域）请找站长：旧地址要留一个跳转，否则收藏过的人就打不开了。
    </p>
  </div>
</section>`;

  return { title: '博客设置', active: 'blogset', body, currentPath: '/admin/blog' };
}


function blogsPage(ctx) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { B = null; }
  const base = String((B && B.baseDomain()) || '');

  let rows = [];
  let readErr = '';
  try {
    const d = A.open();
    
    rows = d.prepare(`
      SELECT b.id, b.subdomain, b.title, b.desc, b.status, b.created_at,
             COALESCE(NULLIF(TRIM(u.display_name), ''), u.username, '') AS owner,
             (SELECT COUNT(*) FROM contents c
               WHERE COALESCE(c.blog_id,0) = b.id AND c.type='post' AND c.status='publish') AS posts,
             (SELECT COUNT(*) FROM contents c
               WHERE COALESCE(c.blog_id,0) = b.id AND c.type='post' AND c.status='draft') AS drafts
        FROM blogs b LEFT JOIN users u ON u.id = b.user_id
       WHERE TRIM(COALESCE(b.subdomain,'')) <> ''
       ORDER BY b.id`).all();
  } catch (e) {
    rows = [];
    readErr = String((e && e.message) || e);
    console.error('[admin/blogs] 读 blogs 失败：' + readErr);
  }

  
  const total = rows.length;

  const trs = rows.map((r) => {
    const host = r.subdomain + (base ? '.' + base : '');
    const isOpen = String(r.status) === 'open';
    return `<tr>
  <td>
    <b>${esc(String(r.title || r.subdomain))}</b>
    ${isOpen ? '' : '<span class="atag draft">已关闭</span>'}
    <div class="amuted" style="font-size:12.5px;margin-top:2px">${esc(host)}</div>
  </td>
  <td class="anowrap">${esc(r.owner || r.subdomain)}</td>
  <td class="aright anowrap">${Number(r.posts) || 0} 篇${Number(r.drafts) ? `<span class="amuted">（草稿 ${r.drafts}）</span>` : ''}</td>
  <td class="anowrap aright">
    <a class="abtn ghost" href="https://${esc(host)}/" target="_blank" rel="noopener">看前台</a>
    <a class="abtn primary" href="https://${esc(host)}/admin" target="_blank" rel="noopener">进后台</a>
  </td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">博客</h1>
</div>
<p class="amuted" style="margin:-8px 0 18px;line-height:1.8">
  这是本站开通的 <b>${total}</b> 个博客。每个博客的文章、评论、图片都在<b>它自己的后台</b>里 ——
  点「进后台」看到的，就是博主看到的那一套（平台身份可以直接进去管）。
  <br>本站自己的「文章」是空的，因为主站不写文章，文章都在这些博客里。
  ${rows.some(r => !r.owner) ? `<br><span class="amuted">「博主」一列取本机账号表；走账号中心的站没有本地账号时，显示博主的二级域名。</span>` : ''}
</p>

${total ? `<section class="acard">
  <div class="acard-h"><h2>全部博客</h2></div>
  <div class="acard-b" style="padding:0">
    <table class="atable">
      <thead><tr><th>博客</th><th>博主</th><th class="aright">已发布</th><th></th></tr></thead>
      <tbody>${trs}</tbody>
    </table>
  </div>
</section>` : (readErr ? `<section class="acard"><div class="acard-b">
  <p class="adanger"><b>读取博客列表失败</b>：${esc(readErr)}</p>
  <p class="amuted">这不是"没有博客"，是数据库那边出错了 —— 把这句话给站长看。</p>
</div></section>` : `<section class="acard"><div class="acard-b">
  <p class="amuted">还没有人开博客。用户在前台「开通博客」之后会出现在这里。</p>
</div></section>`)}
`;

  return { title: '博客', active: 'blogs', body, currentPath: '/admin/blogs' };
}


function corpSitesPage(ctx) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { B = null; }
  const base = String((B && B.baseDomain()) || '');

  let rows = [];
  let readErr = '';
  try {
    const d = A.open();
    
    rows = d.prepare(`
      SELECT b.id, b.subdomain, b.title, b.desc, b.status, b.created_at,
             COALESCE(NULLIF(TRIM(u.display_name), ''), u.username, '') AS owner,
             (SELECT COUNT(*) FROM contents c
               WHERE COALESCE(c.blog_id,0) = b.id AND c.type='product'
                 AND c.status='publish' AND c.deleted_at IS NULL) AS products,
             (SELECT COUNT(*) FROM corp_messages m
               WHERE COALESCE(m.blog_id,0) = b.id) AS msgs,
             (SELECT COUNT(*) FROM corp_messages m
               WHERE COALESCE(m.blog_id,0) = b.id AND COALESCE(m.handled,0)=0) AS unread
        FROM blogs b LEFT JOIN users u ON u.id = b.user_id
       WHERE b.kind='corp' AND TRIM(COALESCE(b.subdomain,'')) <> ''
       ORDER BY b.id`).all();
  } catch (e) {
    rows = [];
    readErr = String((e && e.message) || e);
    console.error('[admin/corps] 读企业站列表失败：' + readErr);
  }

  const total = rows.length;

  const trs = rows.map((r) => {
    const host = r.subdomain + (base ? '.' + base : '');
    const isOpen = String(r.status) === 'open';
    const unread = Number(r.unread) || 0;
    return `<tr>
  <td>
    <b>${esc(String(r.title || r.subdomain))}</b>
    ${isOpen ? '' : '<span class="atag draft">已关闭</span>'}
    <div class="amuted" style="font-size:12.5px;margin-top:2px">${esc(host)}</div>
  </td>
  <td class="anowrap">${esc(r.owner || r.subdomain)}</td>
  <td class="aright anowrap">${Number(r.products) || 0} 个茶品</td>
  <td class="aright anowrap">${Number(r.msgs) || 0} 条留言${
      unread ? `<span class="atag publish" style="margin-left:6px">${unread} 待联系</span>` : ''}</td>
  <td class="anowrap aright">
    <a class="abtn ghost" href="https://${esc(host)}/" target="_blank" rel="noopener">看前台</a>
    <a class="abtn primary" href="https://${esc(host)}/admin/corp" target="_blank" rel="noopener">进后台</a>
  </td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">企业站</h1>
</div>
<p class="amuted" style="margin:-8px 0 18px;line-height:1.8">
  这是本站开通的 <b>${total}</b> 个企业站。<b>每个企业站的茶品、案例、留言、首页都在它自己的后台里</b> ——
  点「进后台」进去看到的，就是站主看到的那一套（平台身份可以直接进去管）。
  <br>要改某一个企业站的资料，就去那个站的后台改；这一页只管"有哪些站、现在什么状况"。
  ${rows.some(r => !r.owner) ? `<br><span class="amuted">「站主」一列取本机账号表；走账号中心的站没有本地账号时，显示二级域名。</span>` : ''}
</p>

${total ? `<section class="acard">
  <div class="acard-h"><h2>全部企业站</h2></div>
  <div class="acard-b" style="padding:0">
    <table class="atable">
      <thead><tr><th>企业站</th><th>站主</th><th class="aright">在架茶品</th><th class="aright">留言</th><th></th></tr></thead>
      <tbody>${trs}</tbody>
    </table>
  </div>
</section>` : (readErr ? `<section class="acard"><div class="acard-b">
  <p class="adanger"><b>读取企业站列表失败</b>：${esc(readErr)}</p>
  <p class="amuted">这不是"没有企业站"，是数据库那边出错了 —— 把这句话给站长看。</p>
</div></section>` : `<section class="acard"><div class="acard-b">
  <p class="amuted">还没有企业站。用户在前台「开通站点」里选「企业站」之后会出现在这里。</p>
</div></section>`)}
`;

  return { title: '企业站', active: 'corps', body, currentPath: '/admin/corps' };
}

module.exports = { metaPage, mediaPage, mediaTrashPage, commentsPage, i18nPage, appearancePage, usersPage, settingsPage, blogsetPage, blogsPage, corpSitesPage };
