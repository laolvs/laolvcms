'use strict';


const crypto = require('node:crypto');
const bcrypt = require('./vendor/bcrypt.min.js');

const ROLE_LABEL = { admin: '管理员', editor: '编辑', user: '作者', subscriber: '读者' };


function db() {
  return require('./local-auth').db();
}


function genPassword(n) {
  const A = 'abcdefghjkmnpqrstuvwxyz';
  const B = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const C = '23456789';
  const all = A + B + C;
  const bytes = crypto.randomBytes(n || 12);
  let out = '';
  for (let i = 0; i < (n || 12); i++) out += all[bytes[i] % all.length];
  return out;
}

function rowToUser(u) {
  const st = String(u.status || 'active');
  return {
    id: Number(u.id),
    username: String(u.username || ''),
    email: String(u.email || ''),
    nickname: String(u.display_name || u.username || ''),
    role: String(u.role || 'subscriber'),
    status: st,
    approved: st === 'pending' ? 0 : 1,
    created_at: String(u.created_at || ''),
    last_login_at: String(u.last_login_at || ''),
    
    has_password: /^\$2[aby]\$\d{2}\$/.test(String(u.password || ''))
      && !String(u.password).includes('KGARCHIVEPLACEHOLDER'),
  };
}

async function fetchUsers(cookie, q) {
  const kw = String((q && q.kw) || '').trim();
  const status = String((q && q.status) || '').trim();
  const d = db();
  const where = [];
  const args = [];
  if (kw) {
    where.push('(username LIKE ? OR display_name LIKE ? OR email LIKE ?)');
    args.push('%' + kw + '%', '%' + kw + '%', '%' + kw + '%');
  }
  if (status === 'pending') where.push("status='pending'");
  else if (status === 'disabled') where.push("status='disabled'");
  else if (status === 'active') where.push("status='active'");
  const sql = 'SELECT * FROM users' + (where.length ? ' WHERE ' + where.join(' AND ') : '')
    + ' ORDER BY id DESC LIMIT 500';
  let rows = [];
  try { rows = d.prepare(sql).all(...args); } catch (e) { return { ok: false, err: '读用户表失败：' + e.message }; }
  const pend = d.prepare("SELECT COUNT(*) n FROM users WHERE status='pending'").get();
  return { ok: true, users: rows.map(rowToUser), pending: Number(pend && pend.n || 0) };
}

async function act(cookie, form) {
  const op = String(form.op || '');
  const id = Number(form.id) || 0;
  const d = db();

  if (op === 'create') {
    const username = String(form.username || '').trim();
    
    const autoPw = !String(form.pw || '').trim();
    const pw = String(form.pw || '').trim() || genPassword(12);
    const role = ROLE_LABEL[form.role] ? String(form.role) : 'subscriber';
    if (!username) return { ok: false, err: '账号不能为空' };
    if (!/^[\w\u4e00-\u9fa5.-]{2,20}$/.test(username)) return { ok: false, err: '账号要 2–20 个字符（中英文/数字/_ . -）' };
    const dup = d.prepare('SELECT id FROM users WHERE username=?').get(username);
    if (dup) return { ok: false, err: '这个账号已经存在' };
    const t = new Date().toISOString();
    
    d.prepare('INSERT INTO users(username,email,password,role,display_name,bio,avatar,website,last_login_ip,status,must_change_pw,created_at,updated_at)'
      + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(username, String(form.email || '').trim(), bcrypt.hashSync(pw, 12), role,
        String(form.nickname || username).slice(0, 20), '', '', '', '', 'active', autoPw ? 1 : 0, t, t);
    return {
      ok: true, msg: `已创建，初始密码只显示这一次：${pw}`, strong: true,
      password: pw, mustChangePw: autoPw,
    };
  }

  if (!id) return { ok: false, err: '缺少用户 id' };
  const u = d.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) return { ok: false, err: '用户不存在' };

  const setStatus = (st) => {
    d.prepare('UPDATE users SET status=?,updated_at=? WHERE id=?').run(st, new Date().toISOString(), id);
    
    if (st !== 'active') { try { d.prepare('DELETE FROM sessions WHERE user_id=?').run(id); } catch (e) {  } }
  };

  if (op === 'approve') { setStatus('active'); return { ok: true, msg: '已通过审核' }; }
  if (op === 'reject') { setStatus('disabled'); return { ok: true, msg: '已驳回' }; }
  if (op === 'disable') { setStatus('disabled'); return { ok: true, msg: '已停用' }; }
  if (op === 'enable') { setStatus('active'); return { ok: true, msg: '已启用' }; }

  if (op === 'role') {
    const role = String(form.role || '');
    if (!ROLE_LABEL[role]) return { ok: false, err: '角色不对' };
    d.prepare('UPDATE users SET role=?,updated_at=? WHERE id=?').run(role, new Date().toISOString(), id);
    return { ok: true, msg: `已改为「${ROLE_LABEL[role]}」` };
  }

  if (op === 'resetpw') {
    const pw = String(form.pw || '').trim() || genPassword(12);
    if (pw.length < 8) return { ok: false, err: '密码至少 8 位' };
    d.prepare('UPDATE users SET password=?,updated_at=? WHERE id=?')
      .run(bcrypt.hashSync(pw, 12), new Date().toISOString(), id);
    try { d.prepare('DELETE FROM sessions WHERE user_id=?').run(id); } catch (e) {  }
    return { ok: true, msg: `新密码已生成，只显示这一次：${pw}`, strong: true };
  }

  if (op === 'delete') {
    if (String(form.confirm || '') !== 'delete') return { ok: false, err: '删除要勾选确认' };
    
    if (Number(u.id) === Number(form.meId || 0)) return { ok: false, err: '不能删除当前登录的账号' };
    try { d.prepare('DELETE FROM sessions WHERE user_id=?').run(id); } catch (e) {  }
    try { d.prepare('DELETE FROM users WHERE id=?').run(id); } catch (e) { return { ok: false, err: '删除失败：' + e.message }; }
    return { ok: true, msg: '已删除' };
  }

  return { ok: false, err: '不认识的操作' };
}

module.exports = { fetchUsers, act, ROLE_LABEL };
