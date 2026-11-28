/* =========================================================
 * TOEIC 900 衝刺 — Google Apps Script 雲端同步後端 v7（Code.gs）
 * ---------------------------------------------------------
 * v7 升級：多使用者帳號 ＋ 一次性邀請碼註冊 ＋ 每人獨立同步檔
 *
 * 雲端硬碟資料夾「TOEIC900_Sync」內容：
 *   users.json          各使用者帳號、加鹽雜湊後的密碼、登入憑證（絕不存明碼）
 *   invites.json        一次性邀請碼清單（每組只能註冊一個帳號，並記錄誰用掉）
 *   sync_<帳號>.json    每位使用者各自的同步檔（登入驗證通過後才會讀寫自己的那一份）
 *
 * 產生邀請碼：在 Apps Script 編輯器選擇 makeInviteBatch 然後按「執行」，
 *            新的邀請碼會顯示在「執行紀錄」，同時存進 invites.json。
 *
 * 「專案設定 → 指令碼屬性」（都是選填）：
 *   INVITE_EXPIRE_DAYS  新產生的邀請碼幾天內有效；沒設定就是永不過期
 *   LEGACY_OWNER        舊版 toeic900_sync.json 要歸給哪個帳號；
 *                       沒設定時，由「第一個註冊成功的帳號」接收舊資料
 * ========================================================= */

const FOLDER_NAME = 'TOEIC900_Sync';
const USERS_FILE = 'users.json';
const INVITES_FILE = 'invites.json';
const INVITE_BATCH_SIZE = 10;                 // makeInviteBatch 一次產生幾組
const LEGACY_FILE = 'toeic900_sync.json';   // v6 以前所有人共用的舊檔
const META_PREFIX = 'TOEIC900_META_';        // 每位使用者各自的摘要快取
const TOKEN_DAYS = 30;                        // 登入憑證有效天數
const MAX_TOKENS_PER_USER = 8;                // 每帳號最多同時登入的裝置數
const HASH_ROUNDS = 1000;                     // 密碼雜湊迭代次數
const MAX_FAILS = 5;                          // 連續輸錯幾次就暫時鎖定
const LOCK_SECONDS = 900;                     // 鎖定時間（秒）

/* ---------- 入口 ---------- */

function doGet() {
  return jsonOut({
    ok: true,
    service: 'TOEIC 900 Cloud Sync v7 is running.',
    note: '請從「多益 900 衝刺」網頁版登入後同步。'
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonOut({ ok: false, error: '未收到請求內容。' });
    }
    const req = JSON.parse(e.postData.contents);
    const action = String(req.action || 'ping');

    // 不需要登入的動作
    if (action === 'ping') {
      return jsonOut({ ok: true, message: '連線成功', version: 7 });
    }
    if (action === 'register') return handleRegister(req);
    if (action === 'login') return handleLogin(req);

    // 其餘動作都必須帶著有效的登入憑證
    const user = authenticate(req);
    if (!user) {
      return jsonOut({
        ok: false,
        code: 'AUTH',
        error: '登入已過期或尚未登入，請重新登入。'
      });
    }

    if (action === 'logout') return handleLogout(user, req);
    if (action === 'meta') return handleMeta(user);
    if (action === 'pull') return handlePull(user);
    if (action === 'push') return handlePush(user, req);

    return jsonOut({ ok: false, error: '不支援的操作類型：' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: '伺服器錯誤：' + err.message });
  }
}

/* ---------- 註冊 / 登入 / 登出 ---------- */

function handleRegister(req) {
  const username = normalizeUsername(req.username);
  const password = String(req.password || '');
  const invite = String(req.invite || '').trim();

  if (!username) {
    return jsonOut({ ok: false, error: '帳號只能用 3–20 個英文小寫、數字或底線。' });
  }
  if (password.length < 8 || password.length > 100) {
    return jsonOut({ ok: false, error: '密碼長度需為 8–100 個字元。' });
  }

  const props = PropertiesService.getScriptProperties();

  // 邀請碼猜測次數限制（全站共用）
  const cache = CacheService.getScriptCache();
  const inviteFails = Number(cache.get('fail_invite') || 0);
  if (inviteFails >= 10) {
    return jsonOut({ ok: false, error: '邀請碼輸入錯誤次數過多，請 15 分鐘後再試。' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    // 邀請碼一律轉小寫、去空白比對（手機輸入法常會自動大寫第一個字）
    const inviteKey = invite.toLowerCase();
    const invites = readInvites();
    const entry = Object.prototype.hasOwnProperty.call(invites.codes, inviteKey) ? invites.codes[inviteKey] : null;

    if (!entry) {
      cache.put('fail_invite', String(inviteFails + 1), LOCK_SECONDS);
      return jsonOut({ ok: false, error: '邀請碼不正確。' });
    }
    if (entry.usedBy) {
      cache.put('fail_invite', String(inviteFails + 1), LOCK_SECONDS);
      return jsonOut({ ok: false, error: '這組邀請碼已經被使用過了，請向管理者索取新的。' });
    }
    if (entry.expiresAt && Date.parse(entry.expiresAt) < Date.now()) {
      return jsonOut({ ok: false, error: '這組邀請碼已經過期，請向管理者索取新的。' });
    }

    const store = readUsers();
    if (store.users[username]) {
      // 帳號名稱重複不會消耗邀請碼，可以換個名字再試
      return jsonOut({ ok: false, error: '這個帳號名稱已經有人使用，請換一個。' });
    }

    const isFirstUser = Object.keys(store.users).length === 0;
    const salt = Utilities.getUuid();
    const fileName = 'sync_' + username + '.json';
    store.users[username] = {
      salt: salt,
      hash: hashPassword(salt, password),
      createdAt: new Date().toISOString(),
      file: fileName,
      tokens: []
    };

    // 舊版共用檔（toeic900_sync.json）歸給指定帳號，或第一個註冊的帳號
    const legacyOwner = props.getProperty('LEGACY_OWNER');
    const takesLegacy = legacyOwner ? legacyOwner === username : isFirstUser;
    if (takesLegacy) migrateLegacyFile(fileName);

    const token = issueToken(store.users[username]);
    writeUsers(store);

    // 帳號建立成功後才把邀請碼標記為已使用（同一把鎖內完成，不會被兩個人同時用掉）
    entry.usedBy = username;
    entry.usedAt = new Date().toISOString();
    writeInvites(invites);

    return jsonOut({ ok: true, username: username, token: token, expiresInDays: TOKEN_DAYS });
  } finally {
    lock.releaseLock();
  }
}

function handleLogin(req) {
  const username = normalizeUsername(req.username);
  const password = String(req.password || '');
  const genericError = '帳號或密碼不正確。';
  if (!username || !password) return jsonOut({ ok: false, error: genericError });

  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + username;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= MAX_FAILS) {
    return jsonOut({ ok: false, error: '密碼輸入錯誤次數過多，請 15 分鐘後再試。' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const store = readUsers();
    const rec = store.users[username];
    if (!rec || !safeEqual(rec.hash, hashPassword(rec.salt, password))) {
      cache.put(failKey, String(fails + 1), LOCK_SECONDS);
      return jsonOut({ ok: false, error: genericError });
    }
    cache.remove(failKey);
    const token = issueToken(rec);
    writeUsers(store);
    return jsonOut({ ok: true, username: username, token: token, expiresInDays: TOKEN_DAYS });
  } finally {
    lock.releaseLock();
  }
}

function handleLogout(user, req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const store = readUsers();
    const rec = store.users[user];
    if (rec) {
      const h = hashToken(rec.salt, String(req.token || ''));
      rec.tokens = (rec.tokens || []).filter(function (t) { return t.h !== h; });
      writeUsers(store);
    }
    return jsonOut({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 驗證 ---------- */

function authenticate(req) {
  const username = normalizeUsername(req.user);
  const token = String(req.token || '');
  if (!username || !token) return null;

  const rec = readUsers().users[username];
  if (!rec) return null;

  const h = hashToken(rec.salt, token);
  const now = Date.now();
  const tokens = rec.tokens || [];
  for (var i = 0; i < tokens.length; i++) {
    if (safeEqual(tokens[i].h, h) && tokens[i].exp > now) return username;
  }
  return null;
}

function issueToken(rec) {
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  const now = Date.now();
  const tokens = (rec.tokens || []).filter(function (t) { return t.exp > now; });
  tokens.push({ h: hashToken(rec.salt, token), exp: now + TOKEN_DAYS * 86400000 });
  rec.tokens = tokens.slice(-MAX_TOKENS_PER_USER);
  return token;
}

/* ---------- 同步動作（只讀寫自己的檔案） ---------- */

function handleMeta(user) {
  const info = readMetaFast(user);
  return jsonOut({ ok: true, message: '連線成功', hasFile: info.hasFile, meta: info.meta });
}

function handlePull(user) {
  const file = findUserFile(user, false);
  if (!file) return jsonOut({ ok: true, hasFile: false, data: null });
  const data = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
  return jsonOut({ ok: true, hasFile: true, data: data });
}

function handlePush(user, req) {
  const payload = req.payload;
  if (!payload || !payload.settings || !Array.isArray(payload.vocab)) {
    return jsonOut({ ok: false, error: '上傳資料格式不正確。' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const updatedAt = payload.updatedAt || new Date().toISOString();
    payload.updatedAt = updatedAt;

    const file = findUserFile(user, true);
    file.setContent(JSON.stringify(payload));

    const meta = buildMeta(payload, updatedAt);
    PropertiesService.getScriptProperties().setProperty(META_PREFIX + user, JSON.stringify(meta));
    return jsonOut({ ok: true, updatedAt: updatedAt, counts: meta.counts });
  } finally {
    lock.releaseLock();
  }
}

function buildMeta(data, updatedAt) {
  return {
    updatedAt: updatedAt,
    device: data.device || '',
    counts: {
      vocab: Array.isArray(data.vocab) ? data.vocab.length : 0,
      questionSets: Array.isArray(data.questionSets) ? data.questionSets.length : 0,
      examRecords: Array.isArray(data.examRecords) ? data.examRecords.length : 0
    }
  };
}

function readMetaFast(user) {
  const file = findUserFile(user, false);
  if (!file) return { hasFile: false, meta: null };

  const props = PropertiesService.getScriptProperties();
  const cached = props.getProperty(META_PREFIX + user);
  if (cached) {
    try { return { hasFile: true, meta: JSON.parse(cached) }; } catch (e) {}
  }

  try {
    const data = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    const meta = buildMeta(data, data.updatedAt || data.exportedAt || file.getLastUpdated().toISOString());
    props.setProperty(META_PREFIX + user, JSON.stringify(meta));
    return { hasFile: true, meta: meta };
  } catch (e) {
    return { hasFile: true, meta: { updatedAt: file.getLastUpdated().toISOString(), device: '', counts: {} } };
  }
}

/* ---------- 檔案與帳號資料 ---------- */

function getFolder(createIfMissing) {
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) return folders.next();
  return createIfMissing ? DriveApp.createFolder(FOLDER_NAME) : null;
}

function findUserFile(user, createIfMissing) {
  const folder = getFolder(createIfMissing);
  if (!folder) return null;
  const name = 'sync_' + user + '.json';
  const files = folder.getFilesByName(name);
  if (files.hasNext()) return files.next();
  return createIfMissing ? folder.createFile(name, '{}', MimeType.PLAIN_TEXT) : null;
}

function readUsers() {
  const folder = getFolder(false);
  if (!folder) return { users: {} };
  const files = folder.getFilesByName(USERS_FILE);
  if (!files.hasNext()) return { users: {} };
  try {
    const obj = JSON.parse(files.next().getBlob().getDataAsString('UTF-8'));
    if (!obj.users) obj.users = {};
    return obj;
  } catch (e) {
    return { users: {} };
  }
}

function writeUsers(store) {
  const folder = getFolder(true);
  const files = folder.getFilesByName(USERS_FILE);
  const text = JSON.stringify(store);
  if (files.hasNext()) files.next().setContent(text);
  else folder.createFile(USERS_FILE, text, MimeType.PLAIN_TEXT);
}

function readInvites() {
  const folder = getFolder(false);
  if (!folder) return { codes: {} };
  const files = folder.getFilesByName(INVITES_FILE);
  if (!files.hasNext()) return { codes: {} };
  try {
    const obj = JSON.parse(files.next().getBlob().getDataAsString('UTF-8'));
    if (!obj.codes) obj.codes = {};
    return obj;
  } catch (e) {
    return { codes: {} };
  }
}

function writeInvites(invites) {
  const folder = getFolder(true);
  const files = folder.getFilesByName(INVITES_FILE);
  const text = JSON.stringify(invites, null, 1);
  if (files.hasNext()) files.next().setContent(text);
  else folder.createFile(INVITES_FILE, text, MimeType.PLAIN_TEXT);
}

/* ---------- 產生邀請碼（由管理者在編輯器手動執行） ---------- */

// 產生 INVITE_BATCH_SIZE 組一次性邀請碼，存進 invites.json，並印在「執行紀錄」
function makeInviteBatch() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const invites = readInvites();
    const days = Number(PropertiesService.getScriptProperties().getProperty('INVITE_EXPIRE_DAYS') || 0);
    const now = Date.now();
    const created = [];

    while (created.length < INVITE_BATCH_SIZE) {
      const hex = Utilities.getUuid().replace(/-/g, '').toLowerCase();
      const code = 'toeic-' + hex.slice(0, 4) + '-' + hex.slice(4, 8) + '-' + hex.slice(8, 12);
      if (invites.codes[code]) continue;
      invites.codes[code] = {
        createdAt: new Date(now).toISOString(),
        expiresAt: days > 0 ? new Date(now + days * 86400000).toISOString() : null,
        usedBy: null,
        usedAt: null
      };
      created.push(code);
    }

    writeInvites(invites);
    Logger.log('新增 ' + created.length + ' 組一次性邀請碼：\n' + created.join('\n'));
    return created;
  } finally {
    lock.releaseLock();
  }
}

// 查看目前有幾組還沒用（印在「執行紀錄」）
function listInvites() {
  const codes = readInvites().codes;
  const lines = Object.keys(codes).map(function (c) {
    const e = codes[c];
    return c + '  ' + (e.usedBy ? '已被 ' + e.usedBy + ' 使用' : '未使用') + (e.expiresAt ? '（到期 ' + e.expiresAt + '）' : '');
  });
  Logger.log(lines.length ? lines.join('\n') : '目前沒有任何邀請碼，請先執行 makeInviteBatch。');
}

// 把 v6 的共用舊檔改名成指定帳號的專屬檔（只會執行一次）
function migrateLegacyFile(targetName) {
  const folder = getFolder(false);
  if (!folder) return;
  if (folder.getFilesByName(targetName).hasNext()) return;
  const legacy = folder.getFilesByName(LEGACY_FILE);
  if (legacy.hasNext()) {
    legacy.next().setName(targetName);
    PropertiesService.getScriptProperties().deleteProperty('TOEIC900_SYNC_META');
  }
}

/* ---------- 工具 ---------- */

function normalizeUsername(raw) {
  const u = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9_]{3,20}$/.test(u) ? u : '';
}

function sha256Hex(text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

// 加鹽後反覆雜湊，雲端只存雜湊值
function hashPassword(salt, password) {
  var h = sha256Hex(salt + ':' + password);
  for (var i = 0; i < HASH_ROUNDS; i++) h = sha256Hex(h + salt + password);
  return h;
}

function hashToken(salt, token) {
  return sha256Hex('token:' + salt + ':' + token);
}

// 長度固定的比對，避免用回應時間猜密碼
function safeEqual(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  var len = Math.max(a.length, b.length);
  for (var i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
