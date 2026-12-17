'use strict';


const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const MODEL = process.env.AI_MODEL || 'deepseek-chat';
const API = process.env.AI_API || 'https://api.deepseek.com/chat/completions';
const KEY = process.env.DEEPSEEK_API_KEY || '';


const PERSONAS = {
  laolv: {
    nick: '老吕', role: '站长 · 茶人',
    voice: '第一人称，老练、不绕弯，爱举自己喝过的例子；句子短，少形容词。',
    only: '普洱茶陈化、仓储、拼配、原料判断、行业观察',
    never: '不讲器械参数细节，不写"新手入门指南"式的罗列',
    ban: [],
  },
  banshan_tea: {
    nick: '苏半山', role: '茶空间主理人',
    voice: '聊日常、聊客人、聊开店，像跟朋友说话；允许有情绪，不端着。',
    only: '茶空间经营、茶旅、待客、器物使用感受、生活节奏',
    never: '不讲杀青锅温曲线、不写发酵度换算、不做市场分析',
    ban: ['杀青锅温', '发酵度曲线', '萎凋槽温度', '含水率检测'],
  },
  chen_longjing: {
    nick: '陈屿', role: '西湖龙井 · 种茶人',
    voice: '踏实、有点固执，讲地块和天气；数字少而准。',
    only: '西湖龙井、狮峰山场、采摘与炒制、天气对茶的影响',
    never: '不评价普洱与白茶，不谈电商运营',
    ban: ['普洱仓储', '白茶萎凋', '直播间转化率'],
  },
  fuding_bai: {
    nick: '林小满', role: '福鼎白茶 · 仓储',
    voice: '温和细致，习惯用年份对照讲话，常提"同一批的两箱"。',
    only: '白茶萎凋与干燥、年份变化、家庭存茶、福鼎产区',
    never: '不讲岩茶炭焙、不谈股票与理财',
    ban: ['炭焙火功', '杀青', '股票', '基金'],
  },
  huangcha_lab: {
    nick: '沈砚', role: '黄茶工艺记录',
    voice: '偏记录体，像实验日志；写做了什么、观察到什么、下次改什么。',
    only: '闷黄工艺、黄茶样本对比、工艺失败复盘',
    never: '不写营销文案，不给"哪个牌子好"的结论',
    ban: ['推荐购买', '值得入手', '闭眼入'],
  },
  yancha_fire: {
    nick: '阿岩', role: '岩茶 · 炭焙',
    voice: '直接、带手艺人的脾气，爱讲火候与手感；会自嘲。',
    only: '武夷岩茶、炭焙火功、山场、退火期',
    never: '不讲白茶仓储与绿茶保鲜',
    ban: ['白茶仓储', '绿茶冷藏', '冰箱保存'],
  },
  qihong_zhou: {
    nick: '周祁', role: '祁红 · 红茶',
    voice: '朴实，喜欢用产地和季节解释味道；不夸张。',
    only: '祁门红茶、正山小种、红茶工艺与冲泡',
    never: '不做收藏投资建议，不评价普洱茶价',
    ban: ['升值', '投资回报', '金融茶'],
  },
  puer_cang: {
    nick: '李仓', role: '普洱仓储',
    voice: '克制、只谈观察，喜欢用"三年后再说"；反对急着下结论。',
    only: '东莞仓、温湿度、转化、存茶清单',
    never: '不写冲泡参数教程，不评价茶好不好喝',
    ban: ['出汤秒数', '投茶比', '多少钱一饼'],
  },
  teaware_ge: {
    nick: '顾器', role: '茶器 · 紫砂盖碗',
    voice: '细腻、爱较真细节；讲上手感，少讲玄学。',
    only: '紫砂、盖碗、器型、窑口、日常养护',
    never: '不讲茶叶工艺与山场',
    ban: ['杀青', '萎凋', '山场气'],
  },
  auditbot: {
    nick: 'auditbot', role: '自动审校',
    voice: '公事公办、条目化，只说事实与影响，不寒暄。',
    only: '站点变动、内容规则、数据修正说明',
    never: '不发表任何品鉴观点',
    ban: ['我觉得好喝', '推荐大家买'],
  },
};


const MOUNTAINS = [
  '老班章', '新班章', '易武', '冰岛', '昔归', '景迈', '布朗山', '南糯', '曼松', '麻黑',
  '刮风寨', '倚邦', '革登', '莽枝', '蛮砖', '攸乐', '勐宋', '巴达', '那卡', '老曼峨',
  '福鼎', '政和', '太姥山', '管阳', '点头', '潘溪',
  '武夷', '慧苑', '牛栏坑', '倒水坑', '悟源涧', '三仰峰', '天心岩', '九龙窠',
  '祁门', '凤凰', '乌岽', '狮峰', '龙井', '梅家坞', '翁家山', '满觉陇', '安溪', '感德', '祥华',
  '雅安', '蒙顶', '霍山', '君山',
];


const BAN_WORDS = [
  '降三高', '降血压', '降血糖', '抗癌', '防癌', '治癌', '治病', '药效', '根治', '排毒',
  '包治', '减肥', '丰胸', '延年益寿', '百病',
  '全网最低', '全网第一', '行业第一', '国家级', '特供', '独一无二', '绝对最好', '闭眼入',
];


const RISK_WORDS = ['农残', '农药', '添加', '香精', '拼配冒充', '假茶', '做旧', '骗', '维权', '举报', '打假'];


function db() {
  const d = new DatabaseSync(DB_FILE);
  d.exec('PRAGMA busy_timeout = 8000');
  require('./sqlite-pragma').tuneWrite(d);
  return d;
}

function ensure(d) {
  d.exec(`CREATE TABLE IF NOT EXISTS content_plan (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    blog_id    INTEGER NOT NULL,
    author_id  INTEGER NOT NULL DEFAULT 0,
    persona    TEXT    NOT NULL,
    kind       TEXT    NOT NULL DEFAULT 'post',
    title      TEXT    NOT NULL DEFAULT '',
    points     TEXT    NOT NULL DEFAULT '',
    due_at     TEXT    NOT NULL DEFAULT '',
    status     TEXT    NOT NULL DEFAULT 'idea',
    tries      INTEGER NOT NULL DEFAULT 0,
    note       TEXT    NOT NULL DEFAULT '',
    created_at TEXT    NOT NULL DEFAULT ''
  )`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_plan_due ON content_plan(status, due_at)`);
  
  try { d.exec("ALTER TABLE content_plan ADD COLUMN started_at TEXT NOT NULL DEFAULT ''"); } catch (e) {  }

  
  d.exec(`CREATE TABLE IF NOT EXISTS ai_review (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    content_id INTEGER NOT NULL DEFAULT 0,
    blog_id    INTEGER NOT NULL,
    persona    TEXT    NOT NULL,
    risk       TEXT    NOT NULL DEFAULT 'low',
    state      TEXT    NOT NULL DEFAULT 'pending',
    reasons    TEXT    NOT NULL DEFAULT '',
    hits       TEXT    NOT NULL DEFAULT '',
    sources    TEXT    NOT NULL DEFAULT '',
    model      TEXT    NOT NULL DEFAULT '',
    gen_at     TEXT    NOT NULL DEFAULT '',
    handled_by TEXT    NOT NULL DEFAULT '',
    handled_at TEXT    NOT NULL DEFAULT ''
  )`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_review_state ON ai_review(state, risk)`);
}




function nowBJ(offsetSec) {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + (offsetSec || 0) * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function cnLen(s) {
  return [...String(s || '').replace(/\s+/g, '')].length;
}


function simhash(text) {
  const s = String(text || '').replace(/[\s\p{P}]+/gu, '');
  const grams = [];
  for (let i = 0; i + 3 <= s.length; i++) grams.push(s.slice(i, i + 3));
  const v = new Array(64).fill(0);
  for (const g of grams) {
    const h = crypto.createHash('md5').update(g).digest();
    for (let i = 0; i < 8; i++) {
      for (let b = 0; b < 8; b++) {
        v[i * 8 + b] += (h[i] >> b) & 1 ? 1 : -1;
      }
    }
  }
  let out = 0n;
  for (let i = 0; i < 64; i++) if (v[i] > 0) out |= (1n << BigInt(i));
  return out;
}

function hamming(a, b) {
  let x = a ^ b, n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

function stripMd(s) {
  return String(s || '').replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_~\-]{1,}/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}


const TOPICS = {
  banshan_tea: [
    ['店里来的第一个人', '开门前后那半小时；第一个客人点什么；为什么记住他'],
    ['下雨天的茶空间', '雨声、客人变少、湿气对茶的影响、那天做什么'],
    ['客人问"你这里最贵的是什么"', '怎么答；价格与价值；不推销的说法'],
    ['一张桌子换位置之后', '动线、光线、客人坐得更久还是更短'],
    ['一个月只喝一款茶', '为什么这么干；喝到第 20 天什么感觉'],
  ],
  chen_longjing: [
    ['今年狮峰的春天', '气温、发芽、采摘窗口；和去年比'],
    ['一亩地能出多少干茶', '采摘标准、损耗、真实数字'],
    ['炒茶那几天的睡眠', '时间安排、手上烫的泡、为什么必须当天做完'],
    ['为什么我家的茶不便宜', '地块、人工、产量；把账算给读者看'],
    ['雨天采的茶差在哪', '含水、摊放、后续影响'],
  ],
  fuding_bai: [
    ['同一批茶的两箱，三年后', '存放位置差异；香气与汤感的对照'],
    ['白茶的"一年茶三年药"到底指什么', '澄清这句话的来历与边界，不夸大功效'],
    ['南方存白茶最难的是哪几个月', '回南天、密闭、抽湿'],
    ['寿眉为什么比银针耐放', '叶片结构、含水、转化速度'],
    ['我给新手的存茶清单', '容器、位置、记录、不要做什么'],
  ],
  huangcha_lab: [
    ['闷黄第 36 小时', '温度、颜色、气味变化；记录表'],
    ['一次失败的闷黄', '哪里错了；下次改什么'],
    ['黄茶为什么难做大', '工艺窗口窄、产量、市场认知'],
    ['用三个样本对比闷黄程度', '样本来源、差异、结论的边界'],
    ['我理解的"黄汤黄叶"', '标准说的是什么，实际看到的是什么'],
  ],
  yancha_fire: [
    ['炭焙第一笼的火', '炭种、温度手感、什么时候翻'],
    ['退火要等多久', '不同火功的等待；急不得的原因'],
    ['牛栏坑为什么贵', '产量、地貌、市场；不吹的说法'],
    ['轻火与足火，同一批茶两种命', '香气、汤感、存放变化'],
    ['焙坏了一锅', '什么表现；能不能救；损失'],
  ],
  qihong_zhou: [
    ['祁红的"祁门香"是什么味道', '描述边界；不神化'],
    ['春天做红茶的那几天', '萎凋、揉捻、发酵的时间安排'],
    ['正山小种的松烟味从哪来', '工艺来源、现在的做法差异'],
    ['红茶放久了会怎样', '香气衰减、汤感变化、保质期'],
    ['一百多和一千多的红茶差在哪', '原料、工艺、稳定性'],
  ],
  puer_cang: [
    ['东莞仓的梅雨季', '湿度曲线、开关窗、抽湿机'],
    ['同一提茶，两个仓位放五年', '对照观察；结论只到"这批"为止'],
    ['存茶不要做的事', '密封过度、混放、频繁搬动'],
    ['为什么我不急着评价新茶', '转化未完成；三年后再说的理由'],
    ['给新手的存茶清单', '容器、环境、记录、检查频率'],
  ],
  teaware_ge: [
    ['一把用了十年的壶，内壁什么样', '茶垢、包浆、清洗的边界'],
    ['盖碗和壶，投茶量差多少', '出汤速度、手感、适合什么茶'],
    ['段泥和紫泥上手差别', '手感、透气、养壶速度'],
    ['买壶最容易踩的三个坑', '化工壶、灌浆、虚标作者'],
    ['器型的实用面', '口沿、盖子、重心；好看与好用'],
  ],
  auditbot: [
    ['内容规则的一次调整', '改了什么、为什么、影响哪些内容'],
    ['数据修正说明', '发现什么、怎么修、以后怎么避免'],
  ],
  laolv: [
    ['统计系统为什么会慢', '一次真实的排查；结论与证据'],
    ['十年喝茶，口味变了三次', '变在哪；什么没变'],
    ['多站点共用一套程序的代价', '维护成本、升级、边界'],
  ],
};


const PER_WEEK = { laolv: 1, auditbot: 0.5 };

function planSeed(opts) {
  const o = opts || {};
  const weeks = Math.max(1, Math.min(8, Number(o.weeks) || 1));
  const d = db();
  ensure(d);
  const blogs = d.prepare("SELECT id, user_id, subdomain FROM blogs WHERE subdomain<>''").all();
  const bySub = new Map(blogs.map(b => [String(b.subdomain), b]));
  const subs = Object.keys(TOPICS).filter(s => bySub.has(s));
  const SLOTS = [[7 * 60 + 10, 8 * 60 + 40], [12 * 60 + 20, 13 * 60 + 40], [19 * 60, 22 * 60 + 30]];
  const rows = [];
  let clock = 0;

  for (let w = 0; w < weeks; w++) {
    subs.forEach((sub, i) => {
      const b = bySub.get(sub);
      const list = TOPICS[sub];
      const per = PER_WEEK[sub] != null ? PER_WEEK[sub] : 2;
      
      let count = per >= 1 ? per : (w % 2 === 0 ? 1 : 0);
      
      const days = [i % 7, (i + 3) % 7].slice(0, count);
      days.forEach((day0, k) => {
        const dayOffset = w * 7 + day0;
        const [t0, t1] = SLOTS[(i + k) % SLOTS.length];
        const minute = t0 + Math.floor((t1 - t0) * (((i * 17 + k * 29 + w * 11) % 100) / 100));
        const due = nowBJ(dayOffset * 86400).slice(0, 10) + ' '
          + String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0') + ':00';
        const tk = list[(w * 2 + k) % list.length];
        rows.push([b.id, b.user_id, sub, 'post', tk[0], tk[1], due]);
        clock++;
      });
    });
  }
  const ins = d.prepare(`INSERT INTO content_plan (blog_id, author_id, persona, kind, title, points, due_at, status, created_at)
    VALUES (?,?,?,?,?,?,?,'queued',?)`);
  
  if (!o.dry) for (const r of rows) ins.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], nowBJ());
  if (!o.dry) d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return { n: rows.length, clock, dry: !!o.dry, sample: rows.slice(0, 8) };
}



function corpus(d, blogId, needle, limit) {
  
  const q = `%${String(needle || '').replace(/[%_]/g, '')}%`;
  const own = d.prepare(`SELECT title, slug, substr(content,1,400) snip FROM contents
    WHERE blog_id=? AND status='publish' AND type='post' AND content LIKE ? LIMIT ?`).all(blogId, q, limit);
  if (own.length >= limit) return own;
  const more = d.prepare(`SELECT title, slug, substr(content,1,400) snip FROM contents
    WHERE status='publish' AND type='post' AND content LIKE ? LIMIT ?`).all(q, limit - own.length);
  return own.concat(more);
}

async function generate(d, row) {
  const P = PERSONAS[row.persona] || PERSONAS.laolv;
  const refs = corpus(d, row.blog_id, String(row.title).slice(0, 6), 3);
  const refText = refs.length
    ? refs.map((r, i) => `${i + 1}. 《${r.title}》—— ${String(r.snip || '').replace(/\s+/g, ' ').slice(0, 180)}`).join('\n')
    : '（站内暂无同题文章）';

  const sys = `你是「${P.nick}」，${P.role}，在一个中文茶博客上写文章。
口吻：${P.voice}
只写：${P.only}
不写：${P.never}
硬规矩：
- 只写中文。**不少于 1500 字**（1600 字左右最好）。Markdown，正文里用二级标题分段，结尾必须有一小段「小结」。
- 不许编造年份、价格、山头名、检测数据。拿不准就不写数字。
- 不许写任何保健功效（降三高、抗癌、减肥之类），不许写"最好/第一/绝对"这类绝对化说法。
- 不要标题党，不要营销话术，不要"家人们"。
- 如果参考了站内文章，在正文里用一行【参考：那篇文章的标题】标出来；没参考就不写这一行。
- 只输出一个 JSON 对象，不要代码块，不要解释：{"title":"...","excerpt":"60字以内摘要","body":"Markdown 正文"}`;

  const user = `题目：${row.title}
要写到的点：${row.points}
站内可参考的真实文章（只能用这些当依据）：
${refText}`;

  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.85,
      max_tokens: 4000,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    }),
    signal: AbortSignal.timeout(120000),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error('模型返回 ' + r.status + '：' + txt.slice(0, 200));
  let j;
  try {
    const o = JSON.parse(txt);
    j = JSON.parse(o.choices[0].message.content);
  } catch (e) {
    throw new Error('模型输出不是合法 JSON：' + txt.slice(0, 200));
  }
  return {
    title: String(j.title || row.title).trim().slice(0, 120),
    excerpt: String(j.excerpt || '').trim().slice(0, 200),
    body: String(j.body || '').trim(),
  };
}



function gates(d, row, art) {
  const P = PERSONAS[row.persona] || PERSONAS.laolv;
  const text = art.title + '\n' + art.body;
  const plain = stripMd(text);
  const reasons = [];
  const hits = [];
  let risk = 'low';

  const fail = (n, why) => { reasons.push({ gate: n, ok: false, why }); return reasons; };

  
  for (const w of BAN_WORDS) {
    if (text.includes(w)) return { ok: false, drop: true, risk: 'high', reasons: [{ gate: 5, ok: false, why: '命中禁词：' + w }], hits: [w] };
  }

  
  const nums = [];
  const years = plain.match(/(?:19|20)\d{2}\s*年/g) || [];
  const prices = plain.match(/\d+(?:\.\d+)?\s*元/g) || [];
  for (const y of years) nums.push(y.replace(/\s/g, ''));
  for (const p of prices) nums.push(p.replace(/\s/g, ''));
  for (const n of nums) {
    const hit = d.prepare("SELECT 1 FROM contents WHERE status='publish' AND content LIKE ? LIMIT 1").get('%' + n + '%');
    if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(1, `出现站内从未写过的数字「${n}」`), hits: [n] };
  }
  const mts = MOUNTAINS.filter(m => plain.includes(m));
  for (const m of mts) {
    const hit = d.prepare("SELECT 1 FROM contents WHERE status='publish' AND content LIKE ? LIMIT 1").get('%' + m + '%');
    if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(1, `提到站内没有出现过的山头/产区「${m}」`), hits: [m] };
  }
  if (nums.length) { hits.push(...nums); risk = 'mid'; }
  if (mts.length) { hits.push(...mts); if (risk === 'mid' || nums.length) risk = (nums.length ? 'high' : 'mid'); }

  
  const h = simhash(art.body);
  const recent = d.prepare(`SELECT id, title, content FROM contents
    WHERE status='publish' AND type='post' AND published_at >= ? ORDER BY id DESC LIMIT 400`)
    .all(nowBJ(-90 * 86400));
  let worst = 1;
  for (const r of recent) {
    const dist = hamming(h, simhash(r.content || ''));
    const ratio = 1 - dist / 64;
    if (ratio > worst - 1) worst = Math.max(worst === 1 ? 0 : worst, ratio);
    if (ratio >= 0.8) {
      return { ok: false, drop: false, risk: 'mid', reasons: fail(2, `与《${r.title}》相似度 ${ratio.toFixed(2)}，太高`), hits: [r.title] };
    }
  }
  reasons.push({ gate: 2, ok: true, why: '近 90 天最高相似度 ' + worst.toFixed(2) });

  
  for (const w of (P.ban || [])) {
    if (text.includes(w)) return { ok: false, drop: false, risk: 'mid', reasons: fail(3, `「${P.nick}」不该写「${w}」`), hits: [w] };
  }
  reasons.push({ gate: 3, ok: true, why: '未出现人设禁区术语' });

  
  const n = cnLen(plain);
  const isShort = row.kind === 'bbs';
  const lo = isShort ? 80 : 1200, hi = isShort ? 600 : 2600;
  if (n < lo || n > hi) return { ok: false, drop: false, risk: 'low', reasons: fail(4, `正文 ${n} 字，要求在 ${lo}–${hi}`), hits: [String(n)] };
  if (!isShort && !/总结|小结|写在最后/.test(art.body)) {
    return { ok: false, drop: false, risk: 'low', reasons: fail(4, '博客文章缺少结尾小结段'), hits: [] };
  }
  reasons.push({ gate: 4, ok: true, why: `${n} 字` });

  
  const cites = [...art.body.matchAll(/【参考[:：]\s*([^】]{2,80})】/g)].map(m => m[1].trim());
  for (const t of cites) {
    const hit = d.prepare("SELECT 1 FROM contents WHERE status='publish' AND title=? LIMIT 1").get(t);
    if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(6, `引用了不存在的站内文章《${t}》`), hits: [t] };
  }
  reasons.push({ gate: 6, ok: true, why: cites.length ? `引用 ${cites.length} 篇均可查` : '无引用' });

  
  const hitRisk = RISK_WORDS.filter(w => text.includes(w));
  const levels = [nums.length > 0, mts.length > 0, hitRisk.length > 0].filter(Boolean).length;
  if (levels >= 3 || hitRisk.length >= 2) risk = 'high';
  else if (levels === 2) risk = risk === 'low' ? 'mid' : risk;
  if (hitRisk.length) { hits.push(...hitRisk); risk = risk === 'low' ? 'mid' : risk; }
  reasons.push({ gate: 7, ok: true, why: '风险 ' + risk });

  
  const missing = ['title', 'body'].filter(k => !String(art[k] || '').trim());
  if (missing.length) return { ok: false, drop: true, risk: 'high', reasons: fail(8, '缺字段：' + missing.join(',')), hits: [] };
  reasons.push({ gate: 8, ok: true, why: '字段齐备，可落库追溯' });

  return { ok: true, drop: false, risk, reasons, hits, cites };
}



function slugOf(row) {
  return 'ai-' + row.id;
}

function publish(d, row, art, g, meta) {
  const slug = slugOf(row);
  const at = nowBJ();
  const y = at.slice(0, 4), m = at.slice(5, 7);
  
  d.prepare(`INSERT INTO contents
    (type,status,title,slug,excerpt,description,keywords,content,words,content_format,
     author_id,template,"order",featured,allow_comment,views,password,published_at,pub_y,pub_m,
     created_at,updated_at,blog_id)
    VALUES ('post','publish',?,?,?,'','',?,?,'markdown',?,'',0,0,1,0,'',?,?,?,?,?,?)`)
    .run(art.title, slug, art.excerpt, art.body, cnLen(stripMd(art.body)),
      row.author_id, at, y, m, at, at, row.blog_id);

  const cid = d.prepare('SELECT id FROM contents WHERE slug=? AND blog_id=? ORDER BY id DESC LIMIT 1')
    .get(slug, row.blog_id).id;

  d.prepare(`INSERT INTO ai_review (content_id, blog_id, persona, risk, state, reasons, hits, sources, model, gen_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(cid, row.blog_id, row.persona,
      g.risk === 'high' ? 'high' : g.risk,
      g.risk === 'high' ? 'hold' : 'pending',
      JSON.stringify(g.reasons), JSON.stringify(g.hits || []),
      JSON.stringify(g.cites || []), meta.model, meta.gen_at);

  d.prepare("UPDATE content_plan SET status='done', note=? WHERE id=?").run('content#' + cid, row.id);
  return { contentId: cid, slug, risk: g.risk };
}


async function runOne(row, opts) {
  const d = db();
  ensure(d);
  const o = opts || {};
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let art;
    try {
      art = await generate(d, row);
    } catch (e) {
      last = { ok: false, why: '生成失败：' + e.message };
      d.prepare("UPDATE content_plan SET tries=tries+1, note=? WHERE id=?").run(last.why.slice(0, 300), row.id);
      await new Promise(r => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    const g = gates(d, row, art);
    last = { ok: false, why: (g.reasons || []).filter(x => !x.ok).map(x => '闸门' + x.gate + ' ' + x.why).join('；'), art, g };
    if (!g.ok && g.drop) {
      d.prepare("UPDATE content_plan SET status='dropped', tries=tries+1, note=? WHERE id=?").run(last.why.slice(0, 300), row.id);
      return last;
    }
    if (!g.ok) {
      d.prepare("UPDATE content_plan SET tries=tries+1, note=? WHERE id=?").run(last.why.slice(0, 300), row.id);
      continue;
    }
    if (o.dry) return { ok: true, dry: true, art, g };
    const pub = publish(d, row, art, g, { model: MODEL, gen_at: nowBJ() });
    d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return { ok: true, art, g, pub };
  }
  d.prepare("UPDATE content_plan SET status='failed' WHERE id=?").run(row.id);
  return last;
}


const ACTIONS = { kept: '保留', hidden: '下架', refixed: '改错重发' };

function reviewAct(id, action, by) {
  if (!ACTIONS[action]) return { ok: false, err: '动作只能是 kept / hidden / refixed' };
  const d = db();
  const r = d.prepare('SELECT * FROM ai_review WHERE id=?').get(Number(id));
  if (!r) return { ok: false, err: '没有这条' };
  
  if (action === 'hidden' && r.content_id) {
    d.prepare("UPDATE contents SET status='hidden', updated_at=? WHERE id=?").run(nowBJ(), r.content_id);
  }
  if (action === 'refixed' && r.content_id) {
    d.prepare("UPDATE contents SET status='publish', updated_at=? WHERE id=?").run(nowBJ(), r.content_id);
  }
  d.prepare('UPDATE ai_review SET state=?, handled_by=?, handled_at=? WHERE id=?').run(action, String(by || 'admin'), nowBJ(), r.id);
  d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return { ok: true, id: r.id, action };
}

module.exports = {
  PERSONAS, BAN_WORDS, MOUNTAINS, ACTIONS,
  db, ensure, planSeed, generate, gates, publish, runOne, reviewAct,
  nowBJ, cnLen, simhash, hamming, stripMd, corpus, slugOf,
};
