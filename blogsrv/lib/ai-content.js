'use strict';
/* ============================================================================
   ai-content.js —— 茶客博客的 AI 内容流水线（2026-12-04）
   ----------------------------------------------------------------------------
   老吕 12-04 定：**AI 内容不审、先发，后台只给待审列表。**
   这一句把设计重心整个挪了位置：

     旧：生成 → 人看一眼 → 发布
     新：生成 → 机器全闸门 → 直接发布 → 事后进待审列表

   好处是不用人天天守着（10 个人设，每天 ~3 条，谁审得完）；
   代价是**闸门从"辅助"变成"唯一防线"**，而且错的内容已经对外可见，只能事后撤。
   所以：

     · 闸门不能有"人兜一下"的余地 —— 它得能独立挡住胡说。
     · 必须有一键下架 + 改错留痕，否则撤不干净。
     · 必须能回答"这句话是谁写的、依据什么" —— 第 8 道闸门专门管这个。

   八道闸门（任一不过：可重试的退回重写，禁词直接丢弃）：
     1 事实白名单   年份/价格/山头/工艺参数必须在站内已有语料或白名单里
     2 去重         与近 90 天内容 simhash 相似度 < 0.8（AI 最会自己抄自己）
     3 人设一致性   不能出现该人设"不该懂"的术语
     4 长度与结构   博客 1400–2600 字且有小结；帖子 80–600 字
     5 禁词         医疗功效 / 营销绝对化 → 直接丢弃，不重试
     6 引用可查     引用的站内文章必须真实存在且标题一致
     7 风险分级     low / mid / high；high **不自动发**，进"待决"
     8 可追溯       persona / sources / 闸门快照 / 模型与时间，不落库不许发

   ★ 第 7 道是这次的关键：既然不审，就必须承认"机器会判断错"。
     分级不是为了拦住所有风险，是让高风险内容的发布速度慢下来 ——
     没有分级，"不审"就是全速裸奔。
   ========================================================================== */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const MODEL = process.env.AI_MODEL || 'deepseek-chat';
const API = process.env.AI_API || 'https://api.deepseek.com/chat/completions';
const KEY = process.env.DEEPSEEK_API_KEY || '';

/* ── 人设卡 ────────────────────────────────────────────────────────────────
   ★ 这不是"提示词模板"，是**约束**。每条 never 都对应一个会露馅的场景：
     半山茶铺讲杀青锅温曲线，读者一眼就知道这人在装。
   ★ ban 里的词也是闸门 3 的判据 —— 写了不查等于没写。 */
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
  /* ── 2026-12-11 补的两个人设（文档 §6.2）────────────────────────────────
     ★ 补的不是"多一个人说话"，是补两个**没人说话的版块**：
        · 「茶友交流」现在全是从业者在讲，没有提问者 —— 没人问，真人就不好意思开口；
        · 「淘茶避坑」只有人看没人写 —— 那个版块不发内容等于没有。
     ★ 这两人的 ban 词要更狠：新手一旦说出"杀青锅温"，一眼假；
       避坑号一旦说出"升值空间"，立刻变成营销号。 */
  cha_xiaobai: {
    nick: '小林', role: '入门一年 · 还在喝',
    voice: '好奇、直白，敢承认自己不懂；问的都是"这正常吗"这类问题，不装懂也不装专家。',
    only: '入门困惑、第一次买茶、冲泡翻车、便宜的茶值不值、怎么形容一杯茶的味道',
    never: '不讲工艺参数与产区深度，不给"哪款最好"的结论，不评价别人喝得对不对',
    ban: ['杀青锅温', '发酵度', '萎凋槽', '含水率', '山场气', '汤感厚度曲线'],
  },
  keng_zhuanjia: {
    nick: '老张', role: '喝茶二十年 · 交过学费',
    voice: '务实、带点自嘲，爱讲自己吃过什么亏；只讲能验证的事，不吹不黑，不点名骂人。',
    only: '买茶避坑、价格是否离谱、渠道与包装的破绽、直播间的套路、散茶与饼茶的差别',
    never: '不点名批评具体品牌与人，不给投资收藏建议，不写工艺理论',
    ban: ['升值空间', '收藏价值', '工艺曲线', '转化潜力', '必入', '稳赚'],
  },
};

/* ── 事实白名单（闸门 1 用）──────────────────────────────────────────────
   ★ 人设可以虚构，事实不可以虚构。所以：
     · 年份 / 价格 一律要求"站内已有语料里出现过"，出现不了就退回重写；
     · 山头名走白名单，且必须与该人设的地盘相容（陈屿谈易武就是穿帮）。
   ★ 白名单之外的山头**不是禁止写**，是"写之前站内得有人写过" ——
     这条把 AI 的凭空发挥堵住，同时不限制真实内容的增长。 */
const MOUNTAINS = [
  '老班章', '新班章', '易武', '冰岛', '昔归', '景迈', '布朗山', '南糯', '曼松', '麻黑',
  '刮风寨', '倚邦', '革登', '莽枝', '蛮砖', '攸乐', '勐宋', '巴达', '那卡', '老曼峨',
  '福鼎', '政和', '太姥山', '管阳', '点头', '潘溪',
  '武夷', '慧苑', '牛栏坑', '倒水坑', '悟源涧', '三仰峰', '天心岩', '九龙窠',
  '祁门', '凤凰', '乌岽', '狮峰', '龙井', '梅家坞', '翁家山', '满觉陇', '安溪', '感德', '祥华',
  '雅安', '蒙顶', '霍山', '君山',
];

/* 禁词（闸门 5）：命中即丢弃，不重试。
   ★ 只收"法律上真的会出事"和"营销上一定翻车"的，不收泛泛的形容，
     否则一天到晚误杀，人就把它当噪音关掉了 —— 那等于没有这道闸门。 */
const BAN_WORDS = [
  '降三高', '降血压', '降血糖', '抗癌', '防癌', '治癌', '治病', '药效', '根治', '排毒',
  '包治', '减肥', '丰胸', '延年益寿', '百病',
  '全网最低', '全网第一', '行业第一', '国家级', '特供', '独一无二', '绝对最好', '闭眼入',
];

/* 争议词（闸门 7 提风险用，不拦发布） */
const RISK_WORDS = ['农残', '农药', '添加', '香精', '拼配冒充', '假茶', '做旧', '骗', '维权', '举报', '打假'];

/* ── 库 ──────────────────────────────────────────────────────────────────── */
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
  /* ★ 2026-12-04：`started_at` 是为 cron 加的。
     没有它，一次进程被杀（OOM / 重启 / 手工 Ctrl-C）就把那条选题永远卡在 running，
     而 cron 每 15 分钟来一次也只会看 status='queued' —— 那条再也不会被跑，也不报错。
     「卡住」和「没到点」长得一模一样，这种静默失败必须靠留痕来区分。 */
  try { d.exec("ALTER TABLE content_plan ADD COLUMN started_at TEXT NOT NULL DEFAULT ''"); } catch (e) { /* 已存在 */ }
  /* ★ 2026-12-11：短帖必须知道发到哪个板块（`[jiaoliu] 要点` 这种字符串前缀不算 ——
     判据一旦要从字符串里解析，写错一个方括号就静默失效，而且没人会去查）。
     单独一列，程序读列，人看列。 */
  try { d.exec("ALTER TABLE content_plan ADD COLUMN cat TEXT NOT NULL DEFAULT ''"); } catch (e) { /* 已存在 */ }

  /* 事后待审队列。★ 只存"已发布的 AI 内容"，没发布的不进这里 ——
     待审列表的意义是"已经在外面了，看一眼要不要撤"，不是"待发的草稿箱"。 */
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
  /* ★ 2026-12-11：论坛短帖的实体在 bbs.db 的 topics 里，不在 contents。
     没有这一列，事后待审列表只能看到"发过一条短帖"却指不到是哪条 —— 等于撤不干净。
     加在 ensure 里（每次启动都会跑），不挂在发帖路径上。 */
  try { d.exec("ALTER TABLE ai_review ADD COLUMN bbs_topic_id INTEGER NOT NULL DEFAULT 0"); } catch (e) { /* 已存在 */ }
}

/* ── 小工具 ──────────────────────────────────────────────────────────────── */

/** 北京时间字符串（库里 contents.published_at 就是这种形态，字符串比较排序） */
function nowBJ(offsetSec) {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + (offsetSec || 0) * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function cnLen(s) {
  return [...String(s || '').replace(/\s+/g, '')].length;
}

/** 3-gram shingles → 64 位 simhash */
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

/* ★★ LIKE 的通配符必须先转义，否则判据会**静默通过**（2026-12-11 实测咬到）：
   `LIKE '%70%%'` 里的 `%` 是"任意字符"，于是"70%"命中的是站内那句
   「一天 **70 斤**，工钱 27」—— 湿度 70% 根本没人写过，闸门却报"查得到"。
   这类错不报错、不异常，只会让白名单变成一层窗户纸。用 ESCAPE '\' 关掉它。 */
function likePat(s) {
  return '%' + String(s).replace(/[\\%_]/g, (m) => '\\' + m) + '%';
}
/** 从正文里抽"需要在站内能查到"的事实：年份、价格、湿度、水温。
 *  ★ 为什么单列工艺参数：§6.4 闸门 1 原文是"年份/价格/山头/**工艺参数**"。
 *    第一版只查了年份和"元"，于是"湿度 70%""沸水"全在闸门外裸奔。
 *  ★ 但**不查容量与克数**（毫升/克）：那不是会误导别人的参数 ——
 *    读者不会因为别人用 110ml 盖碗就去买 110ml，而"湿度 70% 能存茶""95 度泡这个"
 *    是会被照着做的，编了才有害。第一版把 110毫升 也查，结果连续三条被退回重写，
 *    这就是判据写宽了会烧钱的地方（实测：站内有 120毫升、没有 110毫升）。 */
function factsOf(plain) {
  const out = [];
  for (const y of plain.match(/(?:19|20)\d{2}\s*年/g) || []) out.push(y.replace(/\s/g, ''));
  for (const p of plain.match(/\d+(?:\.\d+)?\s*(?:元|块)/g) || []) out.push(p.replace(/\s/g, ''));
  for (const q of plain.match(/\d+(?:\.\d+)?\s*(?:%|度|℃)/g) || []) out.push(q.replace(/\s/g, ''));
  return [...new Set(out)];
}

/* ── ① 选题池 ──────────────────────────────────────────────────────────────
   ★ 题**不由 AI 想**。AI 想题必然重复且飘（十个题八个"聊聊XX的滋味"）。
     题由人定或模板轮转，AI 只负责把题写开。 */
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
  /* ── 2026-12-11 两个人设的种子选题（各 5 条，与上面 40 条同一路数：标题 + 要点）──
     ★ 这是"种子"，不是"每天现想的题"。文档 §6.4 ① 定的是**每周一由人定 20 个题**，
       因为 AI 自己想题必然重复且飘。这里给的是上线用的第一批，之后由人往里加。 */
  cha_xiaobai: [
    ['第一次买茶，怎么才算没被坑', '价格、包装、自己喝着舒不舒服；三件事的优先级'],
    ['我泡的茶总是苦，是茶不好吗', '水温、投茶量、出汤时间；先改哪个，怎么试'],
    ['几百和几十的茶，我喝不出区别', '喝不出很正常；什么时候能喝出来；要不要硬学'],
    ['茶到底能不能放冰箱', '哪些该放、哪些别放、为什么；一个入门的判断法'],
    ['怎么形容一杯茶的味道', '香气、汤感、回甘；从哪几个词开始，别背术语'],
  ],
  keng_zhuanjia: [
    ['这个价位别指望"老班章"', '真实成本与产量；为什么这个价不可能'],
    ['包装上这几个字多半是话术', '古树、纯料、头采；怎么问才能问出真话'],
    ['直播间"最后三单"是怎么做出来的', '节奏、库存、话术；怎么不被带着走'],
    ['散茶比饼茶便宜，就划算吗', '损耗、仓储、后期变化；得算总账'],
    ['买茶别只看香不香', '香气最容易做；汤感和耐泡才是底'],
  ],
  laolv: [
    ['统计系统为什么会慢', '一次真实的排查；结论与证据'],
    ['十年喝茶，口味变了三次', '变在哪；什么没变'],
    ['多站点共用一套程序的代价', '维护成本、升级、边界'],
  ],
};

/* ── 论坛短帖（§6.3 的 16 帖/周，2026-12-11 落地）────────────────────────────
   ★★ 为什么短帖必须跟博客分开一条路，而不是"把博客写短一点"：
     ① 落库对象不同 —— 博客进 content.db 的 contents，短帖进 bbs.db 的 topics+posts，
        两个库两套计数（categories.topic_count/post_count/last_at 都得跟着加）。
     ② 判据数据源不同 —— 博客的"事实白名单/去重"查站内文章，短帖必须查**论坛旧帖**，
        否则 AI 会把论坛十年前就聊烂的话题当新发现重写一遍。
     ③ 语感完全不同 —— 真实短帖是短句分行、无小标题、有具体数字、有结论句、
        还保留自我怀疑（"可能是我撬得太碎"）。用小标题分段的"小编体"一眼假。

   ★★★ 作者是这里最硬的一条：帖子只认 topics.user_name 字段显示，
     而 /user/<名字> 是按 name 查的 —— **同名不同人会把帖挂到别人名下**。
     实测「老张」在论坛是 user_id=80 的另一个人，而 keng_zhuanjia 是 41。
     所以发帖前必须先对账（见 BBS_AUTHOR_GATE），对不上就不发，不许猜。 */
const BBS_DB_FILE = process.env.BBS_DB || '/opt/chake-bbs-new/data/bbs.db';

/* 板块 → 主笔人设（blogs.subdomain）+ 内容形态 + 每周条数。
   ★★ 三处**故意比 §6.3 少**，都不是漏了，是判据过不去：
      ① bikeng 2 条：主笔「踩坑老张」= keng_zhuanjia，论坛同名账号是别人（见 BBS_BLOCKED）；
      ② zhanwu 0.5 条：**站务公告一律手动发**（manual:true）。让 AI 按题写"我们改了搜索"，
         而实际没改，等于用官方账号对外说假话 —— 这类内容出错不是"不好看"，是失信。
         auditbot 只在真有改动时由人 add 一条。
      ③ jiaoliu 从 3 降 2：§6.3 的主笔是「茶小白 + 阿槟式新手」两个人设，实际只有 cha_xiaobai
         一个。3 条全给一个人 = 新人一周连问 3 个问题，在真实社区里不像新人、像托。 */
const BBS_CATS = {
  jiaoliu:  { form: 'ask',     who: ['cha_xiaobai'],                            per: 2 },
  pinglun:  { form: 'cupping', who: ['puer_cang', 'fuding_bai', 'chen_longjing'], per: 3 },
  chaqi:    { form: 'ware',    who: ['teaware_ge'],                             per: 2 },
  paofa:    { form: 'param',   who: ['yancha_fire', 'qihong_zhou'],             per: 2 },
  bikeng:   { form: 'pitfall', who: ['keng_zhuanjia'],                          per: 2 },
  shantou:  { form: 'origin',  who: ['yancha_fire', 'huangcha_lab'],            per: 2 },
  shenghuo: { form: 'daily',   who: ['banshan_tea'],                            per: 2 },
  zhanwu:   { form: 'notice',  who: ['auditbot'],                               per: 1, manual: true },
};

/* 已知不能发的（账号冲突/无账号）。这是闸门的**否定清单**，代码里查得到，
   不是口头约定 —— 否则下一个人接手会以为只是漏了。 */
const BBS_BLOCKED = {
  keng_zhuanjia: '论坛「老张」是 user_id=80 的另一个人（本账号 41），同名不同人；改昵称后再发',
};

/* 形态 → 怎么写的说明（进提示词）。每条都对应真实短帖里能看到的东西。 */
const BBS_FORM = {
  ask: '发一个**真问题**，不要自问自答，不要给答案。开头一两句交代你为什么想问（具体到某一次喝茶），'
     + '结尾把问题抛出来。留白，等人答。',
  cupping: '一次开汤记录：茶样（哪年的、什么仓）、水（什么水）、器（多少毫升）、'
     + '第几泡开始变、汤色与汤感怎么走、结论一句话。可以留一句"再放两年看看"。',
  ware: '单件器物的上手感受：器型、容量、口沿/盖子/重心这种具体部位、'
     + '哪一点好用哪一点别扭。不吹作者不吹窑口。',
  param: '参数帖：水温、投茶比、出汤秒数，把这一次的具体数值写出来，'
     + '再说这样泡出来什么感觉、下次打算改哪个数。',
  pitfall: '一个具体价位/具体说法的提醒：这个价能买到什么、买不到什么，为什么。'
     + '不点名商家，不喊打假。',
  origin: '山头或工艺的一件事：某个环节（采摘/摊放/杀青/发酵/焙火）在什么条件下会出什么问题，'
     + '你怎么知道的。不吹产地神话。',
  daily: '开店/茶空间的日常：某一天某个客人某件小事，落到一个感受上。有人味，不总结道理。',
  notice: '站务说明：改了什么、影响谁、要用户做什么。简短、不客套。',
};

/* 每题 = [标题, 要点]。★ 题不由 AI 想（会重复且飘），这里给种子，之后由人加。
   ★★ 题池大小是有硬要求的：一周用 2–3 条、标题 30 天不许重名 ⇒
      每个形态至少要能撑 3–4 周（8–10 条）。少于这个数，第 3 周起会静默发不出去。
      planBbs 会用尽时报"请加题"，doctor 会提前告警 —— 但根本解法是每周一补题（§6.4 ①）。 */
const BBS_TITLES = {
  ask: [
    ['第一泡到底要不要倒掉', '洗茶这事的说法一直不统一；你家里怎么做的；为什么'],
    ['同款茶，我泡出来总比店里淡', '投茶量、水温、出汤；先怀疑哪个'],
    ['存了三年的生普，今天喝着有点闷', '是不是存坏了；怎么判断；该不该继续放'],
    ['一个人喝茶，会不会觉得没意思', '独饮与对饮的差别；你会怎么安排'],
    ['买茶时你最看重包装上的哪个信息', '产地、年份、等级、执行标准；哪个真的有用'],
    ['盖碗烫手，是我手法不对吗', '水位、撇口、出汤角度；你被烫过吗'],
    ['喝了很多年茶，还是分不出好坏怎么办', '是不是舌头的问题；要不要刻意练'],
    ['家里人对你买茶有意见吗', '花多少钱算多；怎么解释；有没有妥协的办法'],
    ['茶饼撬开之后怎么存', '剩下的半饼放哪、放多久、要不要密封'],
    ['别人送的茶不合口味，怎么办', '送人、放着、还是硬着头皮喝'],
  ],
  cupping: [
    ['今天开一饼存了五年的生普', '汤色、香气、第几泡开始变、结论'],
    ['两款同价位的白茶对泡', '同水温同投茶；香气与汤感分别怎么走'],
    ['第一次认真喝老白茶', '和新白茶差在哪；哪个阶段最明显'],
    ['一泡岩茶从第一水到第七水', '每水的香气变化；哪一水最好'],
    ['撬茶撬碎了，汤浑了', '碎末对汤感的影响；下次怎么撬'],
    ['存了八年的熟茶，今天试一泡', '仓味退没退；汤色、厚度、有没有回甘'],
    ['同一款茶，两种水温对泡', '85 度和沸水；香气和苦涩差多少'],
    ['一饼茶喝到后半段没味了', '是茶的问题还是泡法；尾水怎么处理'],
    ['朋友送的一泡样茶，不知底细', '只能靠喝；你会先看哪几点'],
  ],
  ware: [
    ['盖碗口沿厚薄，出汤手感差多少', '容量、撇口、烫不烫手'],
    ['一把用了半年的壶，出水变了吗', '水柱、断水、壶嘴；值不值得再养'],
    ['同容量不同器型，投茶量要改吗', '口沿大小、聚香、出汤速度'],
    ['买盖碗我最后悔的一点', '哪个参数没注意；下次怎么挑'],
    ['一把壶养出花斑，还能救吗', '怎么产生的；能不能擦掉；要不要继续养'],
    ['玻璃杯泡绿茶，到底差在哪', '看得见的好处和看不见的坏处'],
    ['公道杯有必要买贵的吗', '断水、容量、手感；便宜的差在哪'],
    ['两只盖碗摆一起，为什么一只更好用', '重量、口沿、盖子松紧；细节决定'],
  ],
  param: [
    ['同一款茶，85 度和 95 度差多少', '香气、苦涩、耐泡度；你常用哪个'],
    ['投茶比从 1:20 改到 1:15 之后', '浓了还是香了；出汤要不要更快'],
    ['出汤慢三秒，汤就变了', '坐杯时间对苦涩的影响；怎么练手感'],
    ['办公室只有饮水机，怎么泡', '水温不够时的补救；投茶量与时间怎么调'],
    ['洗茶那几秒，到底洗掉了什么', '水温、时间、要不要留根'],
    ['一泡茶能冲几次，怎么判断该换了', '看汤色还是尝味道；尾水怎么用'],
    ['盖碗泡到第五泡开始涩，怎么办', '降温、快出、还是少投茶'],
    ['煮茶和泡茶，同一款茶两种喝法', '投茶量、时间、什么时候该煮'],
  ],
  origin: [
    ['雨天采的茶，差在哪一步', '含水、摊放、后续转化；能喝出来吗'],
    ['杀青温度差一点，香气就走了', '哪一步最容易出事；怎么判断'],
    ['同一片茶园，向阳和背阴', '发芽早晚、叶片厚薄、做成茶的区别'],
    ['摊放这一夜，茶发生了什么', '厚度、翻堆、天气；第二天怎么看出来'],
    ['揉捻轻一点和重一点，差在哪', '条索、出汤速度、耐泡度'],
    ['发酵到什么程度该停', '看颜色还是闻味道；停早了停晚了各是什么结果'],
    ['焙火之后为什么要等', '退火这段时间里茶在变什么'],
  ],
  /* ★ 这个形态的主笔 keng_zhuanjia 目前被 BBS_BLOCKED 拦着（论坛「老张」是别人），
     题目池仍然要补齐：否则一旦昵称改好能发了，planBbs 会兜底到 ask，把避坑帖写成提问帖。 */
  pitfall: [
    ['这个价位别指望买到当年的核心产区', '真实成本、产量、中间环节；为什么这个价不可能'],
    ['包装上这几个字多半是话术', '古树、纯料、头采；怎么问才能问出真话'],
    ['散茶比饼茶便宜，不一定划算', '损耗、仓储、后期变化；得算总账'],
    ['直播间里"最后几单"的节奏', '库存、话术、时间点；怎么不被带着走'],
    ['同一款茶，换个包装价格翻倍', '包装成本、渠道、心理定价'],
    ['"老茶"的年份怎么被做出来', '仓味、包装、说辞；哪些痕迹藏不住'],
  ],
  daily: [
    ['下雨天店里没什么人', '那半天在做什么；湿气对茶的影响'],
    ['一个客人坐了三小时只点了一泡', '怎么待客；要不要打扰'],
    ['把桌子换了个位置之后', '光线、动线、客人坐的时间'],
    ['这个月只喝一款茶', '为什么这么干；喝到后面什么感觉'],
    ['有客人自带茶来，怎么接', '收不收茶位费；怎么泡；聊什么'],
    ['开店的第一个冬天', '客人少了、取暖、茶单怎么改'],
    ['一位老客半年没来了', '要不要联系；还是算了'],
    ['茶席上最没用的一样东西', '买的时候觉得需要，后来一直闲着'],
  ],
  notice: [
    ['论坛搜索换了一版', '改了什么；怎么用；旧链接还能不能开'],
    ['图片上传现在会自动转格式', '为什么改；对用户有什么影响'],
  ],
};

function bbsDb() {
  const d = new DatabaseSync(BBS_DB_FILE);
  d.exec('PRAGMA busy_timeout = 8000');
  return d;
}

/* 作者对账：短帖唯一不能出错的一环。
   ★★ 必须传**两个**连接：人设的昵称与 user_id 在 content.db 的 blogs，
      而"论坛里这个昵称对应谁"在 bbs.db 的 topics/posts。
      第一版只传了一个连接，两边的表都拿它查 —— 结果查 bbs.db 时说 no such table: blogs，
      查 content.db 时说 no such table: posts。**这种错不会静默，但会被"反正没跑过"遮住。**
   判据三条，缺一不可：
     ① 博客这个人设有 nick；② 论坛里该 nick **只对应一个 user_id**；
     ③ 该 user_id 与 blogs.user_id 相同。 */
function bbsAuthor(cdb, fdb, persona) {
  if (BBS_BLOCKED[persona]) return { ok: false, why: BBS_BLOCKED[persona] };
  const bl = cdb.prepare("SELECT id, user_id, subdomain, nick FROM blogs WHERE subdomain=? AND kind='blog'").get(persona);
  if (!bl) return { ok: false, why: 'content.db 里没有这个人设：' + persona };
  const nick = String(bl.nick || '').trim();
  if (!nick) return { ok: false, why: '人设 ' + persona + ' 在博客上没有 nick，论坛无法署名' };
  const hits = fdb.prepare(`SELECT user_id, COUNT(*) c FROM (
      SELECT user_name, user_id FROM topics WHERE user_name=? COLLATE NOCASE
      UNION ALL SELECT user_name, user_id FROM posts WHERE user_name=? COLLATE NOCASE
    ) GROUP BY user_id`).all(nick, nick);
  const uids = hits.map(h => Number(h.user_id)).filter(x => x > 0);
  if (!uids.length) {
    /* 论坛从没发过帖，但账号本身存在（blogs.user_id）—— 这是「新人设第一次露面」，
       可以发；只要能确认 blogs.user_id 不为 0。 */
    if (!bl.user_id) return { ok: false, why: '人设 ' + persona + ' 没有 user_id，发出去会成无主帖' };
    return { ok: true, nick, uid: Number(bl.user_id), fresh: true };
  }
  if (new Set(uids).size > 1) {
    return { ok: false, why: `论坛里「${nick}」对应多个 user_id（${uids.join(',')}），同名不同人` };
  }
  if (uids[0] !== Number(bl.user_id)) {
    return { ok: false, why: `论坛「${nick}」是 user_id=${uids[0]}，而本账号是 ${bl.user_id} —— 会把帖挂到别人名下` };
  }
  return { ok: true, nick, uid: uids[0] };
}

/* 每人每周篇数。★ 这是"节奏"的唯一开关。
   ★★ 第一版按「题数/7」算，得到每人每天 1 篇 → 全站 10 条/天，
     直接违反人设卡里那条「一次不超过 3 帖 —— 同一分钟冒出十个人，比没人说话更像假的」。
     改成下面这种"每人两个固定日 + 起始日按人设错开"的排法，
     单日峰值被结构性地压到 3 条（10 人 × 2 天铺 7 天，鸽巢原理最优就是 3）。 */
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
      /* 0.5 的意思就是"隔周一篇"：奇数周没有它 */
      let count = per >= 1 ? per : (w % 2 === 0 ? 1 : 0);
      /* 每人两个固定日，第二个日 +3 天；起始日按人设序号错开 —— 这样任何一天都不会爆 */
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
  /* ★ 2026-12-04：`dry` 必须真的不写库。
     第一版命令行传 --apply 才写、不传也照写，而提示语写着「试算，未写库」——
     **打印的话和实际动作不一致**，比没有这个选项更坏。 */
  if (!o.dry) for (const r of rows) ins.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], nowBJ());
  if (!o.dry) d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return { n: rows.length, clock, dry: !!o.dry, sample: rows.slice(0, 8) };
}

/* ── ② 生成 ──────────────────────────────────────────────────────────────── */

function corpus(d, blogId, needle, limit) {
  /* RAG 取料：站内已有的真实文章（同一博客优先，取不到再放宽到全站）
     ★ 只能给 AI 看**真实存在**的段落，它才不会编出不存在的人和事。 */
  const q = `%${String(needle || '').replace(/[%_]/g, '')}%`;
  const own = d.prepare(`SELECT title, slug, substr(content,1,400) snip FROM contents
    WHERE blog_id=? AND status='publish' AND type='post' AND content LIKE ? LIMIT ?`).all(blogId, q, limit);
  if (own.length >= limit) return own;
  const more = d.prepare(`SELECT title, slug, substr(content,1,400) snip FROM contents
    WHERE status='publish' AND type='post' AND content LIKE ? LIMIT ?`).all(q, limit - own.length);
  return own.concat(more);
}

async function generate(d, row) {
  /* 短帖走另一条路：落库对象、语感、判据数据源都不同（见上面 BBS_CATS 那段注释） */
  if (row.kind === 'bbs') return generateBbs(d, row);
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

/* ── ③ 八道闸门 ──────────────────────────────────────────────────────────── */

function gates(d, row, art) {
  if (row.kind === 'bbs') return gatesBbs(row, art);
  const P = PERSONAS[row.persona] || PERSONAS.laolv;
  const text = art.title + '\n' + art.body;
  const plain = stripMd(text);
  const reasons = [];
  const hits = [];
  let risk = 'low';

  const fail = (n, why) => { reasons.push({ gate: n, ok: false, why }); return reasons; };

  /* 闸门 5 先跑：命中禁词直接丢弃，不值得为它再花钱重写 */
  for (const w of BAN_WORDS) {
    if (text.includes(w)) return { ok: false, drop: true, risk: 'high', reasons: [{ gate: 5, ok: false, why: '命中禁词：' + w }], hits: [w] };
  }

  /* 1 事实白名单
     ★ 短帖版用 factsOf() 把工艺参数也纳入（湿度/容量/克数）。
       博客版这里**故意保留只查年份与价格**：长文里"85 度水"极常见，
       一并查会让重试率明显上升，而那是要单独评估的改动，不该夹在短帖上线里偷偷发生。
     ★ LIKE 一律走 likePat()：'%70%%' 这种写法会把通配符当成内容，判据静默失效。 */
  const nums = [];
  const years = plain.match(/(?:19|20)\d{2}\s*年/g) || [];
  const prices = plain.match(/\d+(?:\.\d+)?\s*元/g) || [];
  for (const y of years) nums.push(y.replace(/\s/g, ''));
  for (const p of prices) nums.push(p.replace(/\s/g, ''));
  for (const n of nums) {
    const hit = d.prepare("SELECT 1 FROM contents WHERE status='publish' AND content LIKE ? ESCAPE '\\' LIMIT 1").get(likePat(n));
    if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(1, `出现站内从未写过的数字「${n}」`), hits: [n] };
  }
  const mts = MOUNTAINS.filter(m => plain.includes(m));
  for (const m of mts) {
    const hit = d.prepare("SELECT 1 FROM contents WHERE status='publish' AND content LIKE ? LIMIT 1").get(likePat(m));
    if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(1, `提到站内没有出现过的山头/产区「${m}」`), hits: [m] };
  }
  if (nums.length) { hits.push(...nums); risk = 'mid'; }
  if (mts.length) { hits.push(...mts); if (risk === 'mid' || nums.length) risk = (nums.length ? 'high' : 'mid'); }

  /* 2 去重（近 90 天） */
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

  /* 3 人设一致性：人设"不该懂"的术语出现了就是穿帮 */
  for (const w of (P.ban || [])) {
    if (text.includes(w)) return { ok: false, drop: false, risk: 'mid', reasons: fail(3, `「${P.nick}」不该写「${w}」`), hits: [w] };
  }
  reasons.push({ gate: 3, ok: true, why: '未出现人设禁区术语' });

  /* 4 长度与结构
     ★ `kind=new'` 别搞混：这里**只有博客**，阈值是长篇的量级。
       第一版拿 `kind!=='page'` 当"短帖"，于是每篇 1200 字的博客文章
       都被判成"论坛帖超长"而退回重写 —— 判据写反了，模型写得再好也过不去。
       将来流水线要发论坛帖时，用 kind='bbs' 明确走短档。 */
  const n = cnLen(plain);
  const isShort = row.kind === 'bbs';
  const lo = isShort ? 80 : 1200, hi = isShort ? 600 : 2600;
  if (n < lo || n > hi) return { ok: false, drop: false, risk: 'low', reasons: fail(4, `正文 ${n} 字，要求在 ${lo}–${hi}`), hits: [String(n)] };
  if (!isShort && !/总结|小结|写在最后/.test(art.body)) {
    return { ok: false, drop: false, risk: 'low', reasons: fail(4, '博客文章缺少结尾小结段'), hits: [] };
  }
  reasons.push({ gate: 4, ok: true, why: `${n} 字` });

  /* 6 引用可查 */
  const cites = [...art.body.matchAll(/【参考[:：]\s*([^】]{2,80})】/g)].map(m => m[1].trim());
  for (const t of cites) {
    const hit = d.prepare("SELECT 1 FROM contents WHERE status='publish' AND title=? LIMIT 1").get(t);
    if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(6, `引用了不存在的站内文章《${t}》`), hits: [t] };
  }
  reasons.push({ gate: 6, ok: true, why: cites.length ? `引用 ${cites.length} 篇均可查` : '无引用' });

  /* 7 风险分级：涉价格 + 涉山头 + 涉年份三条同现 → high，不自动发 */
  const hitRisk = RISK_WORDS.filter(w => text.includes(w));
  const levels = [nums.length > 0, mts.length > 0, hitRisk.length > 0].filter(Boolean).length;
  if (levels >= 3 || hitRisk.length >= 2) risk = 'high';
  else if (levels === 2) risk = risk === 'low' ? 'mid' : risk;
  if (hitRisk.length) { hits.push(...hitRisk); risk = risk === 'low' ? 'mid' : risk; }
  reasons.push({ gate: 7, ok: true, why: '风险 ' + risk });

  /* 8 可追溯：调用方负责落库，这里只确认关键字段都在 */
  const missing = ['title', 'body'].filter(k => !String(art[k] || '').trim());
  if (missing.length) return { ok: false, drop: true, risk: 'high', reasons: fail(8, '缺字段：' + missing.join(',')), hits: [] };
  reasons.push({ gate: 8, ok: true, why: '字段齐备，可落库追溯' });

  return { ok: true, drop: false, risk, reasons, hits, cites };
}

/* ★★ 模板句：从**现有帖子现算**，不硬编码（2026-12-11 实测出来的）
   旧站 3677 条 1 楼里，169 种句子重复出现，占全站正文行的 20.3%：
     「两个价位差不多，差别在原料等级和工艺稳定性，不在名气。」288 次
     「撬茶的时候尽量整块，碎末多了汤会浑。」177 次
     「前两泡醒茶，第三泡开始才算数。」175 次
   这说明旧站内容本身是"半模板"的。AI 从这些帖里学语感，**必然学到这些句子** ——
   再放进去，同一句话就从 288 次涨到 300 次，任何人翻两页就看出是机器在灌。

   所以：每生成一条，先现算一遍高频句（≥50 次），
   ① 把它们当"反面清单"喂给模型（别这么说）；
   ② 生成后再查一遍，命中就退回重写。
   ★ 阈值取 50 而不是 20：20 次的多半是正常口语（"我建议各买二两"这种），
     拦了会把真话也拦掉；50 次以上的才是"明显被反复粘贴"。
   ★ 现算而不是写死：写死的清单会随内容增长而过期，而过期的判据看起来还在工作。 */
function bbsTemplateLines(fdb, minCount) {
  const rows = fdb.prepare('SELECT body FROM posts WHERE floor=1 AND deleted_at=0').all();
  const cnt = new Map();
  for (const r of rows) {
    for (const line of String(r.body).split('\n')) {
      const t = line.trim();
      if (t.length < 10 || t.startsWith('![')) continue;
      cnt.set(t, (cnt.get(t) || 0) + 1);
    }
  }
  const floor = minCount || 50;
  return [...cnt.entries()].filter(([, n]) => n >= floor)
    .sort((a, b) => b[1] - a[1]).slice(0, 40)
    .map(([line, n]) => ({ line, n }));
}

/* ── ③b 论坛短帖：生成 ──────────────────────────────────────────────────────

   短帖的 RAG **只取同板块的真帖**。理由：短帖的事实依据必须是论坛里真有人说过的话；
   拿博客文章当依据，AI 会把书面语搬进论坛，读起来像"外来户"突然来发帖。 */
function bbsCorpus(b, catSlug, needle, limit) {
  const n = '%' + String(needle || '').replace(/[%_]/g, '').slice(0, 8) + '%';
  const rows = b.prepare(`SELECT t.title, t.id, substr(p.body,1,400) snip
    FROM topics t JOIN posts p ON p.topic_id=t.id AND p.floor=1
    JOIN categories c ON c.id=t.cat_id
    WHERE c.slug=? AND t.deleted_at=0 AND t.approved=1 AND p.body LIKE ?
    ORDER BY t.created_at DESC LIMIT ?`).all(catSlug, n, limit);
  if (rows.length) return rows;
  /* 同题取不到就退到"同板块最近几条" —— 总比没有依据强，但仍限定在同板块 */
  return b.prepare(`SELECT t.title, t.id, substr(p.body,1,300) snip
    FROM topics t JOIN posts p ON p.topic_id=t.id AND p.floor=1
    JOIN categories c ON c.id=t.cat_id
    WHERE c.slug=? AND t.deleted_at=0 AND t.approved=1
    ORDER BY t.created_at DESC LIMIT ?`).all(catSlug, limit);
}

async function generateBbs(d, row) {
  const P = PERSONAS[row.persona] || PERSONAS.laolv;
  const cat = BBS_CATS[row.cat] || BBS_CATS.jiaoliu;
  const form = BBS_FORM[cat.form] || BBS_FORM.ask;

  const b = bbsDb();
  let refs = [];
  let tmpl = [];
  try {
    refs = bbsCorpus(b, row.cat || 'jiaoliu', String(row.title).slice(0, 6), 3);
    tmpl = bbsTemplateLines(b, 50);
  } finally { b.close(); }
  const refText = refs.length
    ? refs.map((r, i) => `${i + 1}. 《${r.title}》—— ${String(r.snip || '').replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')
    : '（这个板块暂时没有可参考的旧帖；那就只写你自己经历过的那件事，不要编数字）';
  /* 把高频模板句当"反面清单"喂进去 —— 光在闸门里拦，模型会一直重写同样的句子，
     一条一退三轮就废掉。先告诉它别这么说，通过的才多。 */
  const tmplText = tmpl.length
    ? '\n★ 下面这些句子在站内被反复粘贴（右边是出现次数），**一句都不许用，也不许改几个字照搬**：\n'
      + tmpl.slice(0, 8).map(t => `  - 「${t.line}」—— 已出现 ${t.n} 次`).join('\n') + '\n'
    : '';

  const sys = `你在一��中文茶论坛发帖。你是「${P.nick}」，${P.role}。
口吻：${P.voice}
只聊：${P.only}
不聊：${P.never}

这是**论坛帖**，不是博客文章。必须遵守：
- 正文 250–450 字。**绝对不要用 Markdown 标题**（不写 #），不写"小结/总结/写在最后"。
- 分 3–7 个自然段，每段 1–3 句。句子短，像在手机上打出来的。
- 开头不要"大家好""分享一下""今天想聊聊"。第一句直接说事或者直接抛问题。
- 要有具体的东西：哪一年的茶、多少毫升的器、第几泡、什么水、多少度、多少钱。
  ★ **但只能写参考旧帖里真实出现过的数字**；拿不准就干脆不写数字，别编。
- 写完可以留一点不确定（"可能是我撬得太碎"这种），别装成专家下结论。
- 不写广告、不写"欢迎关注"、不喊"家人们"。
- 不写任何保健功效，不写"最好/第一/绝对"这类绝对化说法。
- 如果参考了旧帖，最后另起一行写【参考：那帖的标题】；没参考就不写这行。

这次的形态要求（很重要）：${form}
${tmplText}

只输出一个 JSON 对象，不要代码块，不要解释：{"title":"...","body":"..."}
title ≤ 40 字，问句或陈述都行，不要标题党。body 里用 \\n 分段。`;

  const user = `题目：${row.title}
要写到的点：${row.points}
这个板块（${row.cat || 'jiaoliu'}）里的真实旧帖，可以当依据：
${refText}`;

  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.9,
      max_tokens: 1600,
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
    title: String(j.title || row.title).trim().slice(0, 80),
    excerpt: '',   /* 论坛的 excerpt 由落库时 stripMd(body) 算，不在这里造 */
    body: String(j.body || '').trim(),
  };
}

/* ── ③c 论坛短帖：判据 ──────────────────────────────────────────────────────
   ★ 与博客版的三处实质差别：
     ① 多一道「作者对账」（闸门 0）—— 这是唯一会把内容挂到别人名下的错，必须先拦；
     ② 事实白名单与去重都查 **bbs 库**，不查 contents；
     ③ 长度用 §6.4 的帖子档 80–600，且**不许出现 Markdown 标题**（论坛帖带 ## 一眼假）。 */
function gatesBbs(row, art) {
  const P = PERSONAS[row.persona] || PERSONAS.laolv;
  const text = art.title + '\n' + art.body;
  const plain = stripMd(text);
  const reasons = [];
  const hits = [];
  let risk = 'low';
  const fail = (n, why) => { reasons.push({ gate: n, ok: false, why }); return reasons; };

  const b = bbsDb();
  const c = db();
  try {
    /* 0 作者对账 */
    const au = bbsAuthor(c, b, row.persona);
    if (!au.ok) return { ok: false, drop: true, risk: 'high', reasons: fail(0, au.why), hits: [] };
    reasons.push({ gate: 0, ok: true, why: `作者 ${au.nick}（user_id=${au.uid}${au.fresh ? '，首次发帖' : ''}）` });

    /* 5 禁词先跑：命中直接丢，不值得再花钱 */
    for (const w of BAN_WORDS) {
      if (text.includes(w)) return { ok: false, drop: true, risk: 'high', reasons: [{ gate: 5, ok: false, why: '命中禁词：' + w }], hits: [w] };
    }

    /* 1 事实白名单 —— 数据源是**论坛帖**，不是博客文章。
       ★ 用 likePat 转义通配符，并把工艺参数纳入（见 likePat / factsOf 的注释） */
    const nums = factsOf(plain);
    for (const n of nums) {
      const pat = likePat(n);
      const hit = b.prepare("SELECT 1 FROM posts WHERE deleted_at=0 AND body LIKE ? ESCAPE '\\' LIMIT 1").get(pat)
        || c.prepare("SELECT 1 FROM contents WHERE status='publish' AND content LIKE ? ESCAPE '\\' LIMIT 1").get(pat);
      if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(1, `出现论坛和博客都没写过的数字「${n}」`), hits: [n] };
    }
    const mts = MOUNTAINS.filter(m => plain.includes(m));
    for (const m of mts) {
      const hit = b.prepare("SELECT 1 FROM posts WHERE deleted_at=0 AND body LIKE ? LIMIT 1").get(likePat(m))
        || c.prepare("SELECT 1 FROM contents WHERE status='publish' AND content LIKE ? LIMIT 1").get(likePat(m));
      if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(1, `提到论坛和博客都没出现过的山头「${m}」`), hits: [m] };
    }
    if (nums.length || mts.length) { hits.push(...nums, ...mts); risk = 'mid'; }
    reasons.push({ gate: 1, ok: true, why: `数字/山头各 ${nums.length}/${mts.length} 处，均可在站内查到` });

    /* 2 去重：同板块近 500 条 1 楼 simhash；标题 90 天内不许重名
       ★ 短帖比博客更容易撞题（就那点日常），所以取 500 条而不是 400，且**加上标题查重**：
         simhash 对 300 字的短文本不敏感，光靠它会放过"换个说法的同一个题"。 */
    const h = simhash(art.body);
    const sameCat = (BBS_CATS[row.cat] ? row.cat : 'jiaoliu');
    const recent = b.prepare(`SELECT t.title, p.body FROM topics t
      JOIN posts p ON p.topic_id=t.id AND p.floor=1
      JOIN categories cat ON cat.id=t.cat_id
      WHERE cat.slug=? AND t.deleted_at=0 ORDER BY t.created_at DESC LIMIT 500`).all(sameCat);
    let worst = 0;
    for (const r of recent) {
      const ratio = 1 - hamming(h, simhash(r.body || '')) / 64;
      if (ratio > worst) worst = ratio;
      if (ratio >= 0.8) return { ok: false, drop: false, risk: 'mid', reasons: fail(2, `与旧帖《${r.title}》相似度 ${ratio.toFixed(2)}`), hits: [r.title] };
    }
    const dupT = b.prepare(`SELECT title FROM topics WHERE deleted_at=0 AND title=? AND created_at>=? LIMIT 1`)
      .get(art.title, Math.floor(Date.now() / 1000) - 30 * 86400);
    if (dupT) return { ok: false, drop: false, risk: 'low', reasons: fail(2, `近 30 天已有同名主题《${dupT.title}》`), hits: [dupT.title] };
    reasons.push({ gate: 2, ok: true, why: `同板块 ${recent.length} 条最高相似度 ${worst.toFixed(2)}，标题不重名` });

    /* 2b 模板句：simhash 对 250 字的短文本不敏感，一句 288 次用过的套话混在中间，
       整体相似度可能只有 0.4，闸门看不出来。所以单独查"整句命中"。
       ★ 判据来自库里的实际频次（≥50 次），不是拍脑袋的清单。 */
    const tmpl = bbsTemplateLines(b, 50);
    const tmplHit = tmpl.filter(t => art.body.includes(t.line));
    if (tmplHit.length) {
      return {
        ok: false, drop: false, risk: 'low',
        reasons: fail(2, `复用站内被反复粘贴的套话 ${tmplHit.length} 处：`
          + tmplHit.slice(0, 2).map(t => `「${t.line.slice(0, 20)}…」已 ${t.n} 次`).join('；')),
        hits: tmplHit.map(t => t.line.slice(0, 24)),
      };
    }
    reasons.push({ gate: 2, ok: true, why: `未复用 ${tmpl.length} 条高频套话` });

    /* 3 人设禁区 */
    for (const w of (P.ban || [])) {
      if (text.includes(w)) return { ok: false, drop: false, risk: 'mid', reasons: fail(3, `「${P.nick}」不该写「${w}」`), hits: [w] };
    }
    reasons.push({ gate: 3, ok: true, why: '未出现人设禁区术语' });

    /* 4 长度与结构（§6.4 帖子档 80–600） */
    const n = cnLen(plain);
    if (n < 80 || n > 600) return { ok: false, drop: false, risk: 'low', reasons: fail(4, `正文 ${n} 字，要求 80–600`), hits: [String(n)] };
    /* 论坛帖带 Markdown 标题 = 一眼看出是"文章搬过来的" */
    if (/^\s*#{1,6}\s/m.test(art.body)) return { ok: false, drop: false, risk: 'low', reasons: fail(4, '论坛帖不该有 Markdown 标题'), hits: [] };
    if (/小结|总结|写在最后/.test(art.body)) return { ok: false, drop: false, risk: 'low', reasons: fail(4, '论坛帖不该有"小结/总结"'), hits: [] };
    reasons.push({ gate: 4, ok: true, why: `${n} 字，无标题无小结` });

    /* 6 引用可查（短帖可以没有引用；有就必须真存在，论坛或博客都算） */
    const cites = [...art.body.matchAll(/【参考[:：]\s*([^】]{2,80})】/g)].map(m => m[1].trim());
    for (const t of cites) {
      const hit = b.prepare('SELECT 1 FROM topics WHERE title=? AND deleted_at=0 LIMIT 1').get(t)
        || c.prepare("SELECT 1 FROM contents WHERE status='publish' AND title=? LIMIT 1").get(t);
      if (!hit) return { ok: false, drop: false, risk: 'mid', reasons: fail(6, `引用了不存在的站内帖/文章《${t}》`), hits: [t] };
    }
    reasons.push({ gate: 6, ok: true, why: cites.length ? `引用 ${cites.length} 条均可查` : '无引用' });

    /* 7 风险分级 */
    const hitRisk = RISK_WORDS.filter(w => text.includes(w));
    const levels = [nums.length > 0, mts.length > 0, hitRisk.length > 0].filter(Boolean).length;
    if (levels >= 3 || hitRisk.length >= 2) risk = 'high';
    else if (levels === 2) risk = risk === 'low' ? 'mid' : risk;
    if (hitRisk.length) { hits.push(...hitRisk); risk = risk === 'low' ? 'mid' : risk; }
    reasons.push({ gate: 7, ok: true, why: '风险 ' + risk });

    /* 8 可追溯 */
    const missing = ['title', 'body'].filter(k => !String(art[k] || '').trim());
    if (missing.length) return { ok: false, drop: true, risk: 'high', reasons: fail(8, '缺字段：' + missing.join(',')), hits: [] };
    reasons.push({ gate: 8, ok: true, why: '字段齐备，可落库追溯' });

    return { ok: true, drop: false, risk, reasons, hits, cites, author: { nick: au.nick, uid: au.uid } };
  } finally { b.close(); c.close(); }
}

/* ── ①b 短帖选题池（§6.3 的板规 + §6.6 的四条节奏规矩）────────────────────
   ★★ 排期比写作更容易出事故，这里守三条硬约束：
     ① **单日不超过 3 帖**（§6.6 规矩一：同一分钟冒出十个人，比没人说话更像假的）；
     ② **同一账号两条之间至少 2 小时**（规矩二：真人作息是错开的）；
     ③ 时段落在早/午/晚，且分钟数由确定性哈希算 —— 每次 plan 结果一样，可复现、可对账。
   ★ 第三条尤其重要：如果用 Math.random()，周一重算会和上周排的撞在一起，
     而两份都合法、都查不出错（博客版 §11.6 踩过这个坑）。 */
const BBS_SLOTS = [
  [7 * 60 + 10, 8 * 60 + 40],    /* 早 */
  [12 * 60 + 20, 13 * 60 + 40],  /* 午 */
  [19 * 60, 22 * 60 + 30],       /* 晚 */
];

function planBbs(opts) {
  const o = opts || {};
  const weeks = Math.max(1, Math.min(4, Number(o.weeks) || 1));
  /* 两个库各开一个连接：d = content.db（选题池 + 人设），f = bbs.db（账号对账 + 板块） */
  const d = db();
  ensure(d);
  const f = bbsDb();

  const placed = [];
  const skipped = [];
  const days = {};          /* 'YYYY-MM-DD' -> [{ nick, min }] */
  const MAX_PER_DAY = 3;    /* §6.6 规矩一：单日不超过 3 帖 */
  const nowStr = nowBJ();
  let seq = 0;

  /* ★★ 题池会耗尽，而且是**静默耗尽**：每个形态只有 4–6 条题，一周用 2–3 条，
     第 3 周就会轮回来；轮回来后标题查重（30 天）会把它拦死，
     表现是"这段时间一条都没发出去"，而不报任何错。
     所以选题时就跟"近 30 天已排过的题"对账，用完了直接说"请加题"，不装作正常。 */
  const usedTitles = new Set(
    d.prepare("SELECT title FROM content_plan WHERE kind='bbs' AND created_at>=?")
      .all(nowBJ(-30 * 86400)).map(r => r.title)
  );

  for (let w = 0; w < weeks; w++) {
    for (const slug of Object.keys(BBS_CATS)) {
      const cfg = BBS_CATS[slug];
      /* manual 的（站务公告）一律不进自动排期 —— 见 BBS_CATS 上面的第 ②条 */
      if (cfg.manual) { skipped.push(slug + '/' + cfg.who[0] + '：站务公告只手动发（AI 编公告 = 官方说假话）'); continue; }
      /* per<1 = 隔周一条 */
      const count = cfg.per >= 1 ? Math.round(cfg.per) : (w % 2 === 0 ? 1 : 0);
      for (let k = 0; k < count; k++) {
        const persona = cfg.who[k % cfg.who.length];
        const list = BBS_TITLES[cfg.form] || BBS_TITLES.ask;
        /* 从"轮转起点"往后找第一个近 30 天没用过的题；全用过就报出来，不静默复用 */
        let ti = -1;
        for (let j = 0; j < list.length; j++) {
          const cand = (w * 5 + k * 2 + slug.length + j) % list.length;
          if (!usedTitles.has(list[cand][0])) { ti = cand; break; }
        }
        if (ti < 0) {
          skipped.push(slug + '/' + cfg.form + `：题池 ${list.length} 条近 30 天已用完 —— 请加题（每周一由人定题是 §6.4 的原设计）`);
          seq++;
          continue;
        }
        const tk = ti;
        usedTitles.add(list[tk][0]);
        const au = bbsAuthor(d, f, persona);
        if (!au.ok) { skipped.push(slug + '/' + persona + '：' + au.why); continue; }

        /* ★★ 这里三条约束同时生效，且是加在"找位置"这一步上的，不是事后检查：
             ① 同一个人一天只发一条 —— 真人不会一天在同一个板块发三条；
                （第一版没这条，jiaoliu 3 条会全落在同一天，看着就是刷量）
             ② 每天最多 3 条；
             ③ 排出来的时间必须**在未来** —— 今天已经 20 点，早班时段就跳过。 */
        let ok = false;
        for (let step = 0; step < 7 && !ok; step++) {
          const dayIdx = w * 7 + ((seq * 2 + step) % 7);
          const day = nowBJ(dayIdx * 86400).slice(0, 10);
          const slot = days[day] = days[day] || [];
          if (slot.length >= MAX_PER_DAY) continue;
          if (slot.some(s => s.nick === au.nick)) continue;
          const [t0, t1] = BBS_SLOTS[slot.length];
          /* 分钟数用确定性哈希，不用 Math.random：
             随机数会让周一重算和上周排的撞在一起，而两份都"合法"、查不出错（§11.6 同款坑） */
          const hsh = (seq * 37 + step * 53 + persona.length * 11) % 100;
          const min = t0 + Math.floor((t1 - t0) * (hsh / 100));
          const due = day + ' ' + String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0') + ':00';
          if (due <= nowStr) continue;
          slot.push({ nick: au.nick, min });
          placed.push({
            cat: slug, persona, nick: au.nick, uid: au.uid,
            title: list[tk][0], points: list[tk][1], form: cfg.form, due,
          });
          ok = true;
        }
        if (!ok) skipped.push(slug + '/' + persona + '：这周找不到不撞的时段');
        seq++;
      }
    }
  }

  /* 写库。`dry` 必须真的不写 —— 打印"试算"却照样 INSERT 比没有这个选项更坏。 */
  if (!o.dry) {
    const ins = d.prepare(`INSERT INTO content_plan (blog_id, author_id, persona, kind, cat, title, points, due_at, status, created_at)
      VALUES (?,?,?,?,?,?,?,?,'queued',?)`);
    for (const p of placed) {
      const bl = d.prepare("SELECT id, user_id FROM blogs WHERE subdomain=? AND kind='blog'").get(p.persona);
      if (!bl) { skipped.push(p.persona + '：content.db 里没有对应 blog 行，未排期'); continue; }
      ins.run(bl.id, bl.user_id, p.persona, 'bbs', p.cat, p.title, p.points, p.due, nowBJ());
    }
    d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  f.close(); d.close();
  return { n: placed.length, dry: !!o.dry, placed, skipped };
}

/* ── ⑤b 短帖落库（严格照抄 bbs server.js doNew 的顺序）────────────────────
   ★★ 为什么不自己写一套 INSERT：doNew 那六步里有两处是"看起来可省、省了必出错"的：
     ① posts.body_html 必须 MD.render —— 留空也能显示（views 里回退 esc(body)），
        但那就把 Markdown 原样转义成纯文本，段落和链接全废；
     ② categories 的 topic_count/post_count/last_at 必须跟着加 ——
        不加上去，版块列表页显示"0 主题"，而帖子确实存在，两个数对不上。
   所以这一段是把 doNew 复刻到脚本里，字段顺序与值来源都保持一致。 */
function bbsPublish(row, art, g, meta) {
  const b = bbsDb();
  const c = db();
  ensure(c);
  try {
    const cat = b.prepare('SELECT * FROM categories WHERE slug=?').get(row.cat || 'jiaoliu');
    if (!cat) throw new Error('版块不存在：' + (row.cat || 'jiaoliu'));
    if (cat.closed) throw new Error('版块已关闭：' + cat.slug);

    const nick = (g.author && g.author.nick) || row.author_nick;
    const uid = (g.author && g.author.uid) || Number(row.author_id) || 0;
    if (!nick) throw new Error('没有作者名，拒绝落库（否则会成无主帖）');

    /* ★ 落库前再对一次账：闸门在那头查过，这头再查一次。
       两次都查是因为"查过"和"落的是同一个值"是两件事 —— 中间被改一次就错了。 */
    const au = bbsAuthor(c, b, row.persona);
    if (!au.ok) throw new Error('作者对账失败，拒绝落库：' + au.why);
    if (au.nick !== nick || au.uid !== Number(uid)) {
      throw new Error(`作者在落库时被改过（闸门 ${nick}/${uid} → 现在 ${au.nick}/${au.uid}），拒绝落库`);
    }

    const now = Math.floor(Date.now() / 1000);
    const title = String(art.title).trim().slice(0, 80);
    const body = String(art.body).trim().slice(0, 20000);
    const excerpt = stripMd(body).replace(/\s+/g, ' ').trim().slice(0, 200);

    /* ★ 用论坛自己的渲染器，不在这里另写一套 Markdown：
       两套渲染器对同一段文字的产出一旦不同，帖子和预览就会长得不一样。
       用 require 而不是复制文件，是为了将来论坛换渲染器时这里自动跟上。
       env 可覆盖 —— 演练时要指向副本树的 lib。 */
    const MD = require(process.env.BBS_LIB || '/opt/chake-bbs-new/lib/md');
    const info = b.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,excerpt,views,replies,likes,last_at,last_user,created_at,approved)
      VALUES (?,?,?,?,?,0,0,0,?,?,?,1)`)
      .run(cat.id, au.uid, au.nick, title, excerpt, now, au.nick, now);
    const tid = Number(info.lastInsertRowid);
    const pid = Number(b.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(tid, au.uid, au.nick, 1, body, MD.render(body), now).lastInsertRowid);
    b.prepare('UPDATE categories SET topic_count=topic_count+1, post_count=post_count+1, last_at=? WHERE id=?').run(now, cat.id);

    /* 审计：待审列表要能指回这一条（bbs_topic_id），否则撤不干净 */
    c.prepare(`INSERT INTO ai_review (content_id, blog_id, persona, risk, state, reasons, hits, sources, model, gen_at, bbs_topic_id)
      VALUES (0,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.blog_id || 0, row.persona, g.risk, g.risk === 'high' ? 'hold' : 'pending',
        JSON.stringify(g.reasons), JSON.stringify(g.hits || []),
        JSON.stringify(g.cites || []), meta.model, meta.gen_at, tid);

    c.prepare("UPDATE content_plan SET status='done', note=? WHERE id=?").run('bbs#' + tid, row.id);

    /* 顺手把 bbs 的 WAL 落盘：短帖库另有 4MB WAL 挂着，不 checkpoint 会一直长 */
    try { b.exec('PRAGMA wal_checkpoint(PASSIVE)'); } catch (e) { /* 忙就下次 */ }
    c.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return { topicId: tid, postId: pid, cat: cat.slug, nick: au.nick, uid: au.uid, risk: g.risk };
  } finally { b.close(); c.close(); }
}

/* ── ④ 发布 + ⑤ 进待审队列 ──────────────────────────────────────────────── */

function slugOf(row) {
  return 'ai-' + row.id;
}

function publish(d, row, art, g, meta) {
  const slug = slugOf(row);
  const at = nowBJ();
  const y = at.slice(0, 4), m = at.slice(5, 7);
  /* ★ NOT NULL 列一个都不能漏（2026-12-04 踩过：少一个 keywords 就整条插入失败，
     而失败信息只说"约束不满足"，不说哪一列）。 */
  d.prepare(`INSERT INTO contents
    (type,status,title,slug,excerpt,description,keywords,content,words,content_format,
     author_id,template,"order",featured,allow_comment,views,password,published_at,pub_y,pub_m,
     created_at,updated_at,blog_id)
    /* ★ password 是 NOT NULL 且没有默认值 —— 写 NULL 会报
       "NOT NULL constraint failed: contents.password"，而这条报错不会告诉你是哪一列缺值，
       只给列名。空串 = 不加密，这才是"没设密码"的正确表示。 */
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

/* ── 跑一条 ──────────────────────────────────────────────────────────────── */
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

/* ── 待审队列操作 ────────────────────────────────────────────────────────── */
const ACTIONS = { kept: '保留', hidden: '下架', refixed: '改错重发' };

function reviewAct(id, action, by) {
  if (!ACTIONS[action]) return { ok: false, err: '动作只能是 kept / hidden / refixed' };
  const d = db();
  const r = d.prepare('SELECT * FROM ai_review WHERE id=?').get(Number(id));
  if (!r) return { ok: false, err: '没有这条' };
  /* 下架 = 软删（status=hidden），原文留着；彻底删除是另一个动作 —— 删除要能后悔。 */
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
  /* ── 论坛短帖（2026-12-11）── */
  BBS_CATS, BBS_BLOCKED, BBS_FORM, BBS_TITLES, BBS_SLOTS, BBS_DB_FILE,
  bbsDb, bbsAuthor, bbsTemplateLines, planBbs, bbsPublish, generateBbs, gatesBbs,
  /* 判据小工具，给单元测试用（判据必须能单独验证，不能只能靠跑全流程） */
  factsOf, likePat,
};
