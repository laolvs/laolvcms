#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const AV = process.argv.slice(2);
const CMD = AV[0] || 'plan';
function arg(n, dflt) {
  const i = AV.indexOf('--' + n);
  if (i < 0) return dflt;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
function flag(n) { return AV.includes('--' + n); }

const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const ONLY_POST = "type='post'";
const PUB = "status='publish' and deleted_at is null";
const LANGS = ['en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'];
const LANG_NAME = { en: 'English', ja: 'Japanese', ko: 'Korean', fr: 'French', es: 'Spanish', ru: 'Russian', ar: 'Arabic' };

const PROVIDER = String(arg('provider', process.env.LLM_PROVIDER || 'openai'));
const API_KEY = process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || '';
const BASE = String(arg('base', process.env.LLM_BASE_URL || 'https://api.deepseek.com')).replace(/\/+$/, '');
const MODEL = String(arg('model', process.env.LLM_MODEL || 'deepseek-chat'));
const MAXC = Number(arg('maxc', 2500));        
const CONC = Number(arg('conc', 1));           
const GAP = Number(arg('gap', 300));           
const RETRY = Number(arg('retry', 3));

const sleep = ms => new Promise(r => setTimeout(r, ms));

function open(ro) { return ro ? new DatabaseSync(DB, { readOnly: true }) : new DatabaseSync(DB); }


function marks(s) {
  s = String(s || '');
  return [
    (s.match(/```/g) || []).length,
    (s.match(/<img\b/gi) || []).length,
    (s.match(/(?<![\w])\/uploads\/[^\s)"']+/g) || []).length,
    (s.match(/https?:\/\/[^\s)"']+/g) || []).length,
    (s.match(/<\/[a-z]+>/gi) || []).length,
  ];
}
function sameMarks(a, b) { return marks(a).join() === marks(b).join(); }


function toChunks(text, max) {
  const parts = String(text || '').split(/\n{2,}/);
  const out = [];
  let buf = [], len = 0, fenceOpen = false;
  for (const p of parts) {
    const add = p.length + (buf.length ? 2 : 0);
    if (buf.length && !fenceOpen && len + add > max) { out.push(buf.join('\n\n')); buf = []; len = 0; }
    buf.push(p);
    len += p.length + (buf.length > 1 ? 2 : 0);
    if ((p.match(/```/g) || []).length % 2 === 1) fenceOpen = !fenceOpen;
  }
  if (buf.length) out.push(buf.join('\n\n'));
  return out.filter(s => s.length > 0);
}


async function callOpenAI(system, user) {
  if (!API_KEY) throw new Error('没有 key：请 export LLM_API_KEY=（或 DEEPSEEK_API_KEY / OPENAI_API_KEY）');
  let lastErr;
  for (let i = 0; i < RETRY; i++) {
    try {
      const res = await fetch(BASE + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
        body: JSON.stringify({
          model: MODEL,
          temperature: 0.2,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
      });
      const txt = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${txt.slice(0, 200)}`);
      const j = JSON.parse(txt);
      const c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!c || !String(c).trim()) throw new Error('模型返回空');
      return String(c).trim();
    } catch (e) {
      lastErr = e;
      await sleep(1000 * Math.pow(2, i));   
    }
  }
  throw lastErr;
}


const MOCK_TAG = '[EN] ';
async function callMock(system, user) {
  await sleep(1);
  if (PROVIDER === 'mock-bad') {
    
    return user.replace(/<img\b[^>]*>/gi, '[IMG]')
      .replace(/\/uploads\//g, '/translated/')
      .split('\n').map(l => (l ? MOCK_TAG + l : l)).join('\n');
  }
  return user.split('\n').map(l => (l ? MOCK_TAG + l : l)).join('\n');
}

async function chat(system, user) {
  return PROVIDER === 'mock' || PROVIDER === 'mock-bad' ? callMock(system, user) : callOpenAI(system, user);
}

function sysPrompt(lang) {
  return `You are a professional translator for a Chinese tea brand's blog (Houyue / 后月, Pu'er tea).
Translate the user's Chinese text into ${LANG_NAME[lang]}.

Absolute rules:
1. Output ONLY the translation. No preamble, no explanation, no quotes around it.
2. Preserve ALL markdown structure exactly: fenced code blocks (triple backticks), headings (#), lists, tables, bold/italic markers.
3. Preserve ALL HTML tags and attributes exactly as-is (e.g. <img src="...">, <br>, <a href="...">).
4. Preserve ALL URLs, image paths (e.g. /uploads/xxx.webp), file names and numbers EXACTLY — never translate or reformat them.
5. Keep the same paragraph breaks (blank lines) as the source.
6. Tea terminology: 普洱=puer tea, 生茶=raw tea, 熟茶=ripe tea, 古树=ancient tree, 山头=mountain area, 晒红=sun-dried black tea, 众筹=crowdfunding, 白皮书=whitepaper. Keep brand name 后月 as "Houyue".
7. If the source is empty, output nothing.
Do not add translator notes. Do not summarize. Do not shorten.`;
}


async function trField(lang, text, field) {
  const s = String(text == null ? '' : text);
  if (!s.trim()) return '';
  const chunks = field === 'content' ? toChunks(s, MAXC) : [s];
  const out = [];
  for (const c of chunks) {
    let got = await chat(sysPrompt(lang), c);
    
    if (field === 'content' && !sameMarks(c, got)) {
      const again = await chat(sysPrompt(lang),
        'Retry. Your previous output dropped or altered structural markers (code fences / <img> / /uploads paths / URLs / closing tags). This is the text again — keep every marker exactly as in the source:\n\n' + c);
      if (!sameMarks(c, again)) {
        throw new Error(`结构不符(${field}) 源${marks(c).join('/')} 译${marks(again).join('/')}`);
      }
      got = again;
    }
    out.push(got);
    await sleep(GAP);
  }
  return out.join('\n\n');
}


function missing(d, lang, limit) {
  const sql = `select c.id, c.slug, c.title, c.excerpt, c.keywords, c.description, c.content
    from contents c
    where ${PUB} and c.${ONLY_POST}
      and not exists(select 1 from poly_contents p where p.group_id=c.id and p.lang=?)
    order by c.published_at, c.id ${limit ? 'limit ' + Number(limit) : ''}`;
  return d.prepare(sql).all(lang);
}


function cmdPlan() {
  const d = open(true);
  const total = d.prepare(`select count(*) n from contents where ${PUB} and ${ONLY_POST}`).get().n;
  console.log(`\n=== 七语翻译缺口  ${DB} ===`);
  console.log(`已发布 post ${total} 篇`);
  for (const l of ['tw', ...LANGS]) {
    const n = d.prepare(`select count(*) n from contents c where ${PUB} and c.${ONLY_POST}
      and exists(select 1 from poly_contents p where p.group_id=c.id and p.lang=?)`).get(l).n;
    const mark = l === 'tw' ? '（opencc s2t，已离线完成）' : '';
    console.log(`  ${l}  ${n}/${total}  缺 ${total - n} ${mark}`);
  }
  console.log(`\n模型：${PROVIDER} base=${BASE} model=${MODEL} key=${API_KEY ? '已设置' : '★ 未设置'}`);
  console.log(`分段上限 ${MAXC} 字 / 并发 ${CONC} / 间隔 ${GAP}ms`);
  const need = LANGS.reduce((a, l) => a + (total - d.prepare(`select count(*) n from contents c where ${PUB} and c.${ONLY_POST}
      and exists(select 1 from poly_contents p where p.group_id=c.id and p.lang=?)`).get(l).n), 0);
  console.log(`\n七语合计待翻译 ${need} 行`);
}


async function cmdRun() {
  const langs = String(arg('langs', '')).split(',').map(s => s.trim()).filter(Boolean);
  const bad = langs.filter(l => !LANGS.includes(l));
  if (!langs.length) { console.error('✗ 缺 --langs en,ja,...（tw 走 fill-post-i18n.js）'); process.exit(2); }
  if (bad.length) { console.error('✗ 不支持的语种：' + bad.join(',') + '（tw 请用 fill-post-i18n.js）'); process.exit(2); }
  const limit = arg('limit', 0) ? Number(arg('limit')) : 0;
  const onlyIds = arg('ids', '') ? String(arg('ids', '')).split(',').map(Number).filter(Boolean) : null;
  const dry = flag('dry');
  const outFile = String(arg('out', ''));
  const log = fs.createWriteStream(outFile || path.join(require('os').tmpdir(), 'tr-' + Date.now() + '.jsonl'), { flags: 'a' });

  const d = open(dry);   
  const ins = d.prepare(`insert into poly_contents
    (group_id, lang, title, slug, excerpt, keywords, description, content,
     status, ai_generated, source_lang, created_at, updated_at,
     cat_ids, tag_ids, manual_override, ai_revision, stale, last_ai_at)
    values (?,?,?,?,?,?,?,?, 'publish', 1, 'zh', ?, ?, null, null, 0, 0, 0, null)`);

  let okN = 0, failN = 0, skipN = 0;
  for (const lang of langs) {
    let rows = missing(d, lang, limit);
    
    if (onlyIds) rows = rows.filter(r => onlyIds.includes(r.id));
    console.log(`\n[${lang}] 待翻译 ${rows.length} 篇`);
    for (const r of rows) {
      const ex = d.prepare('select id from poly_contents where group_id=? and lang=?').get(r.id, lang);
      if (ex) { skipN++; continue; }
      const tag = `#${r.id} ${String(r.title).slice(0, 26)}`;
      try {
        const o = {};
        for (const f of ['title', 'excerpt', 'keywords', 'description', 'content']) {
          o[f] = await trField(lang, r[f], f);
        }
        if (!o.title.trim()) throw new Error('title 译成空');
        if (!sameMarks(r.content, o.content)) throw new Error('content 结构不符');
        log.write(JSON.stringify({ group_id: r.id, lang, ok: true, ...o }) + '\n');
        if (!dry) {
          const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
          ins.run(r.id, lang, o.title, r.slug || '', o.excerpt || '', o.keywords || '',
            o.description || '', o.content || '', now, now);
        }
        okN++;
        console.log(`  ${dry ? 'DRY ' : 'OK  '} ${tag}`);
      } catch (e) {
        failN++;
        log.write(JSON.stringify({ group_id: r.id, lang, ok: false, err: String(e.message || e) }) + '\n');
        console.log(`  FAIL ${tag}  ← ${e.message}`);
      }
      await sleep(GAP);
    }
  }
  log.end();
  console.log(`\n✓ 成功 ${okN} / 失败 ${failN} / 跳过 ${skipN}${dry ? '（dry run，未写库）' : ''}`);
  if (outFile) console.log('  明细：' + outFile);
  if (failN) process.exit(1);
}


async function cmdSelftest() {
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'tr-selftest-' + Date.now() + '.db');
  fs.copyFileSync(DB, tmp);
  const { execFileSync } = require('child_process');
  const self = process.argv[1];
  const strip = s => String(s || '').replace(new RegExp(MOCK_TAG.replace(/[[\]]/g, '\\$&'), 'g'), '');

  const pre = new DatabaseSync(tmp);
  const maxId = pre.prepare("select coalesce(max(id),0) m from poly_contents where lang='en'").get().m;
  pre.close();

  console.log('\n=== selftest 1/4：mock 翻译 3 篇 en，写入临时库副本');
  execFileSync(process.execPath, [self, 'run', '--langs', 'en', '--limit', '3',
    '--db', tmp, '--provider', 'mock', '--gap', '0'], { stdio: 'inherit' });

  const d = new DatabaseSync(tmp);
  
  const rows = d.prepare(`select p.id tid, p.group_id, p.content tc, p.title tt, c.content zc
    from poly_contents p join contents c on c.id=p.group_id
    where p.lang='en' and p.id > ?`).all(maxId);

  console.log(`\n=== selftest 2/4：拼回零丢失（去除 mock 前缀后必须与中文原文逐字相等）  本次新插 ${rows.length} 行`);
  let loss = 0;
  for (const r of rows) {
    const back = strip(r.tc).replace(/\n{2,}/g, '\n\n');
    const src = String(r.zc || '').replace(/\n{2,}/g, '\n\n');
    if (back !== src) { loss++; console.log(`  ✗ #${r.group_id} 长度 ${back.length} vs ${src.length}`); }
  }
  if (!rows.length) { console.log('  FAIL  本次没插入任何行'); loss = 999; }
  else console.log(loss === 0 ? `  PASS  ${rows.length} 篇拼回逐字一致` : `  FAIL  ${loss} 篇有丢失`);

  console.log('\n=== selftest 3/4：结构指纹与中文一致（同闸门 P4 口径）');
  let sb = 0;
  for (const r of rows) if (!sameMarks(r.zc, r.tc)) { sb++; console.log(`  ✗ #${r.group_id}`); }
  console.log(sb === 0 && rows.length ? `  PASS  ${rows.length} 篇结构一致` : `  FAIL  ${sb} 篇结构不符`);

  
  console.log('\n=== selftest 4/4：重跑不覆盖、不重复');
  const ids = rows.map(r => r.tid);
  const snap = d.prepare(`select id, title from poly_contents where id in (${ids.join(',') || 0})`).all();
  d.close();
  execFileSync(process.execPath, [self, 'run', '--langs', 'en', '--limit', '3',
    '--db', tmp, '--provider', 'mock', '--gap', '0'], { stdio: 'inherit' });
  const d2 = new DatabaseSync(tmp);
  let changed = 0;
  for (const s of snap) {
    const now = d2.prepare('select title from poly_contents where id=?').get(s.id);
    if (!now || now.title !== s.title) changed++;
  }
  const dup = d2.prepare(`select group_id, lang, count(*) n from poly_contents
    group by group_id, lang having n > 1`).all();
  d2.close();
  const idem = changed === 0 && dup.length === 0;
  console.log(changed === 0 ? `  PASS  已译 ${snap.length} 行标题未被改动` : `  FAIL  ${changed} 行被改`);
  console.log(dup.length === 0 ? '  PASS  无重复 (group_id,lang)' : `  FAIL  ${dup.length} 组重复`);

  fs.unlinkSync(tmp);
  const pass = loss === 0 && sb === 0 && idem;
  console.log(`\n================ selftest：${pass ? 'PASS' : 'FAIL'} ================`);
  if (!pass) process.exit(1);
}


(async () => {
  try {
    if (CMD === 'plan') cmdPlan();
    else if (CMD === 'run') await cmdRun();
    else if (CMD === 'selftest') await cmdSelftest();
    else { console.log('子命令：plan | run --langs en --limit N --dry | selftest'); process.exit(2); }
  } catch (e) {
    console.error('✗ ' + (e && e.message || e));
    process.exit(1);
  }
})();
