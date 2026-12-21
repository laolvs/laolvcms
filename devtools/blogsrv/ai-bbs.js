'use strict';
/* ============================================================================
   ai-bbs.js —— 论坛短帖的流水线入口（2026-12-11，补 §6.3 里没做的那一半）
   ----------------------------------------------------------------------------
   ★★ 为什么不塞进 ai-run.js：那一支已经在 cron 上跑着博客（每天 ~3 篇）。
      把短帖混进去，任何一处改错都会同时停掉博客和论坛两个渠道，
      而报错只会说"生成失败"，看不出是哪条线。**分开一个文件，坏一个不连坐另一个。**

   用法（在 43.155.168.125 上，node ≥22）：
     node tools/ai-bbs.js doctor                      配置自检（板块/题目/作者对账）
     node tools/ai-bbs.js plan  --weeks 1 [--apply]   排短帖选题（不给 --apply 只试算）
     node tools/ai-bbs.js list  [--status queued]     看短帖选题池
     node tools/ai-bbs.js run   --limit 1 [--dry]     生成 → 八道闸门 → 落库 bbs.db

   ★ 落库走 AI.bbsPublish()，它复刻的是论坛 server.js 里 doNew 的六步。
     这里不做任何"INSERT 简化版" —— 见 ai-content.js 里那段的注释。
   ========================================================================== */

const AI = require('../../blogsrv/lib/ai-content');

const AV = process.argv.slice(2);
const CMD = AV[0] || 'help';
function arg(name, dflt) {
  const i = AV.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const has = (n) => AV.includes('--' + n);

function table(rows, cols) {
  if (!rows.length) { console.log('（空）'); return; }
  const w = cols.map(c => Math.max(...[c[0], ...rows.map(r => String(c[1](r) == null ? '' : c[1](r)).length)]));
  console.log(cols.map((c, i) => c[0].padEnd(w[i])).join('  '));
  console.log(cols.map((c, i) => '-'.repeat(w[i])).join('  '));
  for (const r of rows) console.log(cols.map((c, i) => String(c[1](r) == null ? '' : c[1](r)).padEnd(w[i])).join('  '));
}

/* ── doctor：把"配置对不对"变成能判红的判据 ────────────────────────────────
   ★ 这一支最容易出的错不是写错代码，是**配置对不上**：
     板块 slug 改了、题目池漏了一个形态、人设改了昵称。
     这些都不会报错，只会让 plan 静默少几条、或者发到不存在的板块。 */
function doctor() {
  const c = AI.db(); AI.ensure(c);
  const b = AI.bbsDb();
  let bad = 0;
  const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? '  PASS  ' : '  FAIL  ') + msg); };

  /* 1 每个板块的 slug 必须真存在于论坛 categories，且未关闭 */
  const cats = b.prepare('SELECT slug,name,closed,topic_count FROM categories').all();
  const byslug = new Map(cats.map(x => [x.slug, x]));
  for (const slug of Object.keys(AI.BBS_CATS)) {
    const x = byslug.get(slug);
    say(!!x && !x.closed, `板块 ${slug} 存在且开放` + (x ? `（${x.name}，${x.topic_count} 主题）` : '（论坛里没有这个板块）'));
  }

  /* 2 每个形态必须有题目池，且够撑 3 周以上（否则第 3 周起静默发不出去）
     ★ manual 的形态不进排期，周数要求不适用 —— 对它报 FAIL 是假红。 */
  for (const [slug, cfg] of Object.entries(AI.BBS_CATS)) {
    const pool = AI.BBS_TITLES[cfg.form];
    const per = Math.max(1, Math.round(cfg.per));
    const weeks = pool ? Math.floor(pool.length / per) : 0;
    say(!!pool && pool.length >= 2, `形态 ${cfg.form}（${slug}）题目池 ${pool ? pool.length : 0} 条`);
    if (!cfg.manual) say(weeks >= 3, `形态 ${cfg.form} 题池可撑 ${weeks} 周（每周 ${per} 条，要求 ≥3 周 —— 不够就得人补题）`);
    const form = AI.BBS_FORM[cfg.form];
    say(!!form && form.length > 10, `形态 ${cfg.form} 有写法说明`);
  }

  /* 3 每个主笔人设必须能署名（这条是全部里最硬的） */
  for (const [slug, cfg] of Object.entries(AI.BBS_CATS)) {
    if (cfg.manual) {
      console.log(`  SKIP  ${slug}：站务公告只手动发 —— AI 按题编"我们改了搜索"，而实际没改，等于官方说假话`);
      continue;
    }
    for (const p of cfg.who) {
      const au = AI.bbsAuthor(c, b, p);
      if (!au.ok) console.log(`  SKIP  ${slug} / ${p}：${au.why}`);
      else say(true, `${slug} / ${p} → ${au.nick}（user_id=${au.uid}${au.fresh ? '，论坛首次发帖' : ''}）`);
    }
  }

  /* 4 国内时区与时段：排出来的时间必须落在这三个段里 */
  say(AI.BBS_SLOTS.length === 3, '时段分早/午/晚三段');

  const total = Object.values(AI.BBS_CATS).filter(x => !x.manual).reduce((s, x) => s + x.per, 0);
  console.log(`\n  每周计划 ${total} 条（§6.3 目标 ~16；差额来自被拦的人设与改为手动的站务）`);
  console.log(bad ? `\n  ★ ${bad} 项 FAIL` : '\n  全部通过');
  c.close(); b.close();
  return bad;
}

async function main() {
  if (CMD === 'doctor') { process.exit(doctor() ? 1 : 0); }

  const d = AI.db();
  AI.ensure(d);

  if (CMD === 'plan') {
    /* `--if-low N`：这一类"每周一重算"的任务必须自带闸门，
       否则每周都会把未来 7 天再叠一遍，两份都合法、都查不出错。 */
    const low = Number(arg('if-low', 0)) || 0;
    if (low) {
      const have = d.prepare("SELECT COUNT(*) c FROM content_plan WHERE kind='bbs' AND status='queued' AND due_at<=? AND due_at>?")
        .get(AI.nowBJ(7 * 86400), AI.nowBJ()).c;
      if (have >= low) { console.log(`未来 7 天已有 ${have} 条短帖（阈值 ${low}），本次不新增。`); return; }
      console.log(`未来 7 天只有 ${have} 条短帖（阈值 ${low}），补池。`);
    }
    const apply = has('apply');
    const r = AI.planBbs({ weeks: Number(arg('weeks', 1)) || 1, dry: !apply });
    console.log('短帖选题' + (apply ? '已写入 ' : '试算（未写库）') + r.n + ' 条');
    if (r.placed.length) {
      table(r.placed, [
        ['时间', x => x.due], ['板块', x => x.cat], ['作者', x => x.nick],
        ['user_id', x => x.uid], ['题目', x => x.title],
      ]);
    }
    if (r.skipped.length) {
      console.log('\n  未排的（不是忘了，是判据没过）：');
      for (const s of r.skipped) console.log('    · ' + s);
    }
    return;
  }

  if (CMD === 'add') {
    /* ★ 这是"题由人定"的唯一入口（§6.4 ①）。文档里写着"每周一由人定 20 个题"，
       如果没有一条不用写 SQL 的命令，那句话就只能停在文档里 —— 最后还是模板轮转。 */
    const cat = String(arg('cat', '')).trim();
    const persona = String(arg('persona', '')).trim();
    const title = String(arg('title', '')).trim();
    const points = String(arg('points', '')).trim();
    const dueIn = String(arg('due', '')).trim();
    if (!cat || !persona || !title) {
      console.log('用法：add --cat <板块> --persona <子域> --title "题目" [--points "要点；要点"] [--due "YYYY-MM-DD HH:MM"]');
      console.log('  板块：' + Object.keys(AI.BBS_CATS).join(' '));
      return;
    }
    const b = AI.bbsDb();
    const catRow = b.prepare('SELECT slug,name,closed FROM categories WHERE slug=?').get(cat);
    if (!catRow) {
      console.log('没有这个板块：' + cat + '。可选：' + b.prepare('SELECT slug FROM categories ORDER BY sort').all().map(r => r.slug).join(' '));
      b.close(); return;
    }
    if (catRow.closed) { console.log('板块已关闭：' + cat); b.close(); return; }
    /* 人设必须能署名 —— 这条不通过就别排，排了到时候也是被判据拦在门外 */
    const au = AI.bbsAuthor(d, b, persona);
    if (!au.ok) {
      console.log('这个人设不能发短帖：' + au.why);
      console.log('  可选人设：' + d.prepare('SELECT subdomain FROM blogs WHERE kind=?').all('blog').map(r => r.subdomain).join(' '));
      b.close(); return;
    }
    /* 标题不许与已排/近 30 天已发重复（否则排进去也是白排，闸门会拦） */
    const dup = d.prepare("SELECT id FROM content_plan WHERE kind='bbs' AND title=? AND status IN ('queued','running')").get(title);
    if (dup) { console.log('这个题已经在选题池里（id=' + dup.id + '）：' + title); b.close(); return; }
    const dupB = b.prepare('SELECT id FROM topics WHERE title=? AND deleted_at=0 AND created_at>=?').get(title, Math.floor(Date.now() / 1000) - 30 * 86400);
    if (dupB) { console.log('这个题近 30 天已经发过（topic#' + dupB.id + '）：' + title); b.close(); return; }

    /* 时间：不给就排到最近一个"空且不撞"的时段。短帖的间隔要求是 **2 小时**（§6.6 规矩二），
       比博客的 30 分钟更严 —— 论坛里同一批人连着冒出来更像刷量。 */
    let when = dueIn;
    if (!when) {
      const toMin = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
      const busy = {};
      for (const r of d.prepare("SELECT due_at FROM content_plan WHERE kind='bbs' AND status IN ('queued','running')").all()) {
        const k = String(r.due_at || '').slice(0, 10);
        if (k) (busy[k] = busy[k] || []).push(toMin(String(r.due_at).slice(11, 16)));
      }
      const nowS = AI.nowBJ();
      for (let i = 0; i <= 7 && !when; i++) {
        const day = AI.nowBJ(i * 86400).slice(0, 10);
        for (const [t0, t1] of AI.BBS_SLOTS) {
          const mid = Math.floor((t0 + t1) / 2);
          const hh = String(Math.floor(mid / 60)).padStart(2, '0'), mm = String(mid % 60).padStart(2, '0');
          const cand = day + ' ' + hh + ':' + mm + ':00';
          if (cand <= nowS) continue;
          if ((busy[day] || []).some(m => Math.abs(m - mid) < 120)) continue;
          if ((busy[day] || []).length >= 3) continue;
          when = cand; break;
        }
      }
      if (!when) { console.log('未来 7 天没有不撞的时段（每天最多 3 条、间隔要 ≥2 小时），请用 --due 指定'); b.close(); return; }
    } else {
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(when)) { console.log('--due 要写成 "YYYY-MM-DD HH:MM"：' + when); b.close(); return; }
      if (when.length === 16) when += ':00';
      if (when <= AI.nowBJ()) { console.log('--due 在过去：' + when + '（现在 ' + AI.nowBJ() + '）'); b.close(); return; }
    }

    const bl = d.prepare("SELECT id, user_id FROM blogs WHERE subdomain=? AND kind='blog'").get(persona);
    d.prepare(`INSERT INTO content_plan (blog_id, author_id, persona, kind, cat, title, points, due_at, status, created_at)
      VALUES (?,?,?,?,?,?,?,?,'queued',?)`)
      .run(bl.id, bl.user_id, persona, 'bbs', cat, title, points, when, AI.nowBJ());
    d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    b.close();
    console.log('已排入：' + when + '  ' + cat + '  ' + au.nick + '  《' + title + '》');
    return;
  }

  if (CMD === 'list') {
    const st = String(arg('status', ''));
    const rows = d.prepare(`SELECT p.*, b.subdomain FROM content_plan p LEFT JOIN blogs b ON b.id=p.blog_id
      WHERE p.kind='bbs'` + (st ? ' AND p.status=?' : '') + ' ORDER BY p.due_at LIMIT 200')
      .all(...(st ? [st] : []));
    table(rows, [
      ['id', r => r.id], ['计划时间', r => r.due_at], ['板块', r => r.cat || '?'],
      ['人设', r => r.subdomain], ['状态', r => r.status], ['试', r => r.tries],
      ['题目', r => r.title], ['备注', r => String(r.note || '').slice(0, 36)],
    ]);
    return;
  }

  if (CMD === 'run') {
    const limit = Math.max(1, Number(arg('limit', 1)) || 1);
    const dry = has('dry');
    const force = has('force');

    /* 复位僵尸：进程被杀时选题会停在 running，cron 只看 queued ⇒ 它再也不会被跑，
       而且不报错。「卡住」和「没到点」长得一模一样，必须靠留痕区分。 */
    const stale = d.prepare(`UPDATE content_plan SET status='queued', note=substr(note || ' | 超时复位 ', 1, 200)
      WHERE kind='bbs' AND status='running' AND started_at<>'' AND started_at < ?`).run(AI.nowBJ(-40 * 60));
    if (stale.changes) console.log('（复位超时占用 ' + stale.changes + ' 条）');

    const now = AI.nowBJ();
    const rows = d.prepare(`SELECT p.*, b.subdomain FROM content_plan p JOIN blogs b ON b.id=p.blog_id
      WHERE p.kind='bbs' AND p.status='queued' AND (?=1 OR p.due_at<=?) ORDER BY p.due_at LIMIT ?`)
      .all(force ? 1 : 0, now, limit);
    if (!rows.length) { console.log('没有到点的短帖选题（当前 ' + now + '）。先 plan 或等时间到。'); return; }

    for (const row of rows) {
      /* 板块缺失就当场拒绝 —— 别兜底到 jiaoliu 把一条"淘茶避坑"发进茶友交流 */
      if (!row.cat) {
        d.prepare("UPDATE content_plan SET status='failed', note=? WHERE id=?").run('选题没有板块（cat 为空），拒绝发布', row.id);
        console.log(`✗ #${row.id} 《${row.title}》 没有板块，跳过`);
        continue;
      }
      d.prepare('UPDATE content_plan SET status=?, started_at=? WHERE id=?').run('running', AI.nowBJ(), row.id);
      process.stdout.write(`▶ #${row.id} ${row.cat} ${row.subdomain} 《${row.title}》 … `);

      let last = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        let art;
        try {
          art = await AI.generate(d, row);
        } catch (e) {
          last = '生成失败：' + e.message;
          d.prepare('UPDATE content_plan SET tries=tries+1, note=? WHERE id=?').run(last.slice(0, 300), row.id);
          await new Promise(r => setTimeout(r, 3000 * (attempt + 1)));
          continue;
        }
        const g = AI.gates(d, row, art);
        if (!g.ok && g.drop) {
          last = '丢弃：' + g.reasons.filter(x => !x.ok).map(x => '闸门' + x.gate + ' ' + x.why).join('；');
          d.prepare("UPDATE content_plan SET status='dropped', tries=tries+1, note=? WHERE id=?").run(last.slice(0, 300), row.id);
          break;
        }
        if (!g.ok) {
          last = '退回：' + g.reasons.filter(x => !x.ok).map(x => '闸门' + x.gate + ' ' + x.why).join('；');
          d.prepare('UPDATE content_plan SET tries=tries+1, note=? WHERE id=?').run(last.slice(0, 300), row.id);
          continue;
        }
        if (dry) {
          console.log(`闸门通过（dry）风险=${g.risk} 字数=${AI.cnLen(AI.stripMd(art.body))} 作者=${g.author.nick}/${g.author.uid}`);
          console.log('---- 试写正文 ----\n' + art.title + '\n' + art.body + '\n------------------');
          d.prepare("UPDATE content_plan SET status='queued', started_at=? WHERE id=?").run('', row.id);
          last = null;
          break;
        }
        try {
          const pub = AI.bbsPublish(row, art, g, { model: process.env.AI_MODEL || 'deepseek-chat', gen_at: AI.nowBJ() });
          console.log(`已发 topic#${pub.topicId} /topic/${pub.topicId} 板块=${pub.cat} 作者=${pub.nick}(${pub.uid}) 风险=${pub.risk}`);
          last = null;
        } catch (e) {
          last = '落库失败：' + e.message;
          d.prepare('UPDATE content_plan SET tries=tries+1, note=? WHERE id=?').run(last.slice(0, 300), row.id);
        }
        break;
      }
      if (last) {
        console.log('未通过：' + last);
        d.prepare("UPDATE content_plan SET status='failed' WHERE id=?").run(row.id);
      }
    }
    return;
  }

  console.log(`用法：
  doctor                          配置自检（板块/题目池/作者对账），有 FAIL 时退出码 1
  plan   --weeks 1 [--apply]      排短帖选题（不给 --apply 只试算、真不写库）
  list   [--status queued]        看短帖选题池
  run    --limit 1 [--dry] [--force]  生成 → 八道闸门 → 落库 bbs.db`);
}

main().catch(e => { console.error(e && e.stack || e); process.exit(1); });
