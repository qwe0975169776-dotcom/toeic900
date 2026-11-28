/* =========================================================
 * db.js — 資料庫管理、備份還原與 Edge Natural 多口音語音引擎
 * ---------------------------------------------------------
 * 用途說明：
 * 1. ToeicUtils：共用的日期計算（依台灣本機時區）、HTML 跳脫、
 *    右下角提示訊息（Toast）與檔案下載工具。
 * 2. ToeicDB：管理 localStorage（個人設定、每日學習日誌）與
 *    IndexedDB（Toeic900DB：單字、題庫、模考紀錄、MP3/圖片、略讀預留表），
 *    並提供 JSON 匯出／還原與「每週備份提醒」判斷。
 * 2b. ToeicAccount / ToeicCloud：帳號登入、依帳號隔離本機資料庫，
 *    以及與 Google Apps Script（v7，每人獨立同步檔）的同步。
 * 3. ToeicTTS：偵測 Microsoft Edge Natural 連網語音與離線語音狀態，
 *    支援美／英／澳／加口音切換、美加50%／英澳50%隨機配置，
 *    以及 Part 3 兩人／三人對話的多說話者獨立配音。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  /* =========================================================
   * 一、共用小工具（ToeicUtils）
   * ========================================================= */
  const ToeicUtils = {
    /**
     * 取得本機時區的 YYYY-MM-DD 日期字串（避免用 UTC 造成早上八點前算成昨天）
     */
    formatDate(date = new Date()) {
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, '0');
      const d = String(date.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    },

    todayStr() {
      return this.formatDate(new Date());
    },

    /**
     * 日期加減天數，回傳新的 YYYY-MM-DD 字串
     */
    addDays(dateStr, days) {
      const [y, m, d] = dateStr.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      dt.setDate(dt.getDate() + days);
      return this.formatDate(dt);
    },

    /**
     * 計算兩個 YYYY-MM-DD 日期之間相差幾天（dateB - dateA）
     */
    daysBetween(dateStrA, dateStrB) {
      if (!dateStrA || !dateStrB) return 0;
      const [y1, m1, d1] = dateStrA.split('-').map(Number);
      const [y2, m2, d2] = dateStrB.split('-').map(Number);
      const t1 = new Date(y1, m1 - 1, d1).getTime();
      const t2 = new Date(y2, m2 - 1, d2).getTime();
      return Math.round((t2 - t1) / 86400000);
    },

    /**
     * 產生不重複的短 ID
     */
    uid(prefix = 'id') {
      return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    },

    /**
     * 安全跳脫 HTML 特殊字元，避免匯入資料造成版面跑掉
     */
    escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    /**
     * 在右下角顯示短暫提示訊息
     */
    toast(message, durationMs = 2800) {
      const container = document.getElementById('toast-container');
      if (!container) return;
      const el = document.createElement('div');
      el.className = 'toast';
      el.textContent = message;
      container.appendChild(el);
      setTimeout(() => {
        el.remove();
      }, durationMs);
    },

    /**
     * 觸發瀏覽器下載文字檔案（CSV 或 JSON）
     */
    downloadFile(filename, content, mimeType = 'application/json;charset=utf-8') {
      // CSV 加上 UTF-8 BOM，避免 Excel 打開中文變亂碼
      const payload = mimeType.includes('csv') ? '\uFEFF' + content : content;
      const blob = new Blob([payload], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    /**
     * 延遲指定毫秒（供模擬考題間作答空檔使用，支援外部中斷）
     */
    sleep(ms, isCancelledFn) {
      return new Promise((resolve) => {
        const start = Date.now();
        const timer = setInterval(() => {
          if ((isCancelledFn && isCancelledFn()) || Date.now() - start >= ms) {
            clearInterval(timer);
            resolve();
          }
        }, 40);
      });
    }
  };

  /* =========================================================
   * 二之一、帳號與本機資料隔離（ToeicAccount）
   * ---------------------------------------------------------
   * - 登入憑證（帳號＋token）與「雲端同步網址」是整台瀏覽器共用的兩筆設定
   * - 每個帳號的學習資料各自存在獨立的資料庫與 localStorage 前綴，
   *   同一台電腦換帳號登入也不會互相汙染，離線切換也各自保留進度
   * - 舊版（v6）沒有帳號時留下的本機資料，會在第一次登入時詢問要歸給哪個帳號
   *   （歸屬帳號沿用原本的名稱，不需要搬移資料）
   * ========================================================= */
  const ToeicAccount = (function () {
    const SESSION_KEY = 'toeic900_session';
    const GAS_URL_KEY = 'toeic900_gas_url';
    const LEGACY_OWNER_KEY = 'toeic900_legacy_owner';
    const KNOWN_USERS_KEY = 'toeic900_known_users';
    const OLD_SETTINGS_KEY = 'toeic900_settings';
    const OLD_CLOUD_KEY = 'toeic900_cloud_config';
    const GAS_URL_PATTERN = /^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[A-Za-z0-9_-]+\/exec(\?.*)?$/i;

    // 網址帶有 ?gas=（專屬設定連結）時，先暫存並立刻清掉網址列參數，交給 app.js 詢問使用者
    let pendingSetupUrl = '';
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.has('gas')) {
        const candidate = (params.get('gas') || '').trim();
        if (GAS_URL_PATTERN.test(candidate)) pendingSetupUrl = candidate;
        params.delete('gas');
        const qs = params.toString();
        window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
      }
    } catch (e) { /* 舊瀏覽器沒有 URLSearchParams 時略過 */ }

    function readJson(key) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    }

    const api = {
      isValidGasUrl(url) {
        return GAS_URL_PATTERN.test(String(url || '').trim());
      },

      takePendingSetupUrl() {
        const url = pendingSetupUrl;
        pendingSetupUrl = '';
        return url;
      },

      getGasUrl() {
        return String(localStorage.getItem(GAS_URL_KEY) || '').trim();
      },

      setGasUrl(url) {
        const clean = String(url || '').trim();
        if (clean) localStorage.setItem(GAS_URL_KEY, clean);
        else localStorage.removeItem(GAS_URL_KEY);
      },

      getSession() {
        const s = readJson(SESSION_KEY);
        return s && s.username && s.token ? s : null;
      },

      getUsername() {
        const s = this.getSession();
        return s ? s.username : '';
      },

      setSession(username, token) {
        localStorage.setItem(SESSION_KEY, JSON.stringify({
          username: String(username),
          token: String(token),
          loginAt: new Date().toISOString()
        }));
      },

      clearSession() {
        localStorage.removeItem(SESSION_KEY);
      },

      /** 這台裝置登入過的帳號名稱（只存名稱，不存密碼或憑證），讓登入畫面可以一鍵帶入 */
      getKnownUsers() {
        const list = readJson(KNOWN_USERS_KEY);
        return Array.isArray(list)
          ? list.filter((u) => typeof u === 'string' && /^[a-z0-9_]{3,20}$/.test(u))
          : [];
      },

      rememberUser(username) {
        const name = String(username || '').trim().toLowerCase();
        if (!/^[a-z0-9_]{3,20}$/.test(name)) return;
        const list = this.getKnownUsers().filter((u) => u !== name);
        list.unshift(name);
        try { localStorage.setItem(KNOWN_USERS_KEY, JSON.stringify(list.slice(0, 6))); } catch (e) { /* 忽略 */ }
      },

      forgetUser(username) {
        const name = String(username || '').trim().toLowerCase();
        const list = this.getKnownUsers().filter((u) => u !== name);
        try { localStorage.setItem(KNOWN_USERS_KEY, JSON.stringify(list)); } catch (e) { /* 忽略 */ }
      },

      getLegacyOwner() {
        return localStorage.getItem(LEGACY_OWNER_KEY) || '';
      },

      /** 這台裝置是否留有 v6 時代、尚未歸屬任何帳號的本機資料 */
      hasUnclaimedLegacyData() {
        return !this.getLegacyOwner() && localStorage.getItem(OLD_SETTINGS_KEY) !== null;
      },

      claimLegacyData(username) {
        localStorage.setItem(LEGACY_OWNER_KEY, String(username));
      },

      /**
       * 本機儲存名稱的後綴：
       * - 舊資料的歸屬帳號 → 空字串（沿用原本名稱）
       * - 其他帳號 → '__帳號'
       * - 尚未登入 → '__nouser'（不會碰到任何人的資料）
       */
      suffix() {
        const user = this.getUsername();
        if (!user) return '__nouser';
        return user === this.getLegacyOwner() ? '' : '__' + user;
      },

      /** v6 把同步網址與密鑰存在同一包設定裡：搬出網址、並刪掉舊的明碼密鑰 */
      migrateOldCloudConfig() {
        const old = readJson(OLD_CLOUD_KEY);
        if (!old) return;
        if (old.url && !this.getGasUrl() && GAS_URL_PATTERN.test(String(old.url).trim())) {
          this.setGasUrl(old.url);
        }
        if (Object.prototype.hasOwnProperty.call(old, 'secret') || Object.prototype.hasOwnProperty.call(old, 'url')) {
          delete old.secret;
          delete old.url;
          try { localStorage.setItem(OLD_CLOUD_KEY, JSON.stringify(old)); } catch (e) { /* 忽略 */ }
        }
      }
    };

    api.migrateOldCloudConfig();
    return api;
  })();

  /* =========================================================
   * 二、資料庫層：localStorage ＋ IndexedDB（ToeicDB）
   * ========================================================= */
  const ACCOUNT_SUFFIX = ToeicAccount.suffix();
  const DB_NAME = 'Toeic900DB' + ACCOUNT_SUFFIX;
  const DB_VERSION = 1;
  const SETTINGS_KEY = 'toeic900_settings' + ACCOUNT_SUFFIX;
  const LOGS_KEY = 'toeic900_daily_logs' + ACCOUNT_SUFFIX;
  const CLOUD_CONFIG_KEY = 'toeic900_cloud_config' + ACCOUNT_SUFFIX;
  const LOCAL_MODIFIED_KEY = 'toeic900_local_modified_at' + ACCOUNT_SUFFIX;

  let dbInstance = null;
  let suppressModifiedTracking = false;

  /**
   * 取得預設個人設定（考試日期預設為今天起算 90 天後）
   */
  function getDefaultSettings() {
    const today = ToeicUtils.todayStr();
    return {
      examDate: ToeicUtils.addDays(today, 90),
      currentScore: 450,
      targetScore: 900,
      dailyMinutes: 90,
      preferredAccent: 'mix', // mix | en-US | en-GB | en-AU | en-CA
      ttsRate: 1.0,
      reviewBufferDays: 14,   // 考前 14 天保留給總複習與模考
      firstUseDate: today,
      lastBackupDate: '',     // 最後一次匯出 JSON 備份的日期
      backupDismissedDate: '' // 使用者點「稍後提醒」的日期
    };
  }

  const ToeicDB = {
    STORES: {
      VOCAB: 'vocab',
      QUESTION_SETS: 'questionSets',
      EXAM_RECORDS: 'examRecords',
      MEDIA_FILES: 'mediaFiles',
      SKIMMING: 'skimmingItems'
    },

    /**
     * 開啟或初始化 IndexedDB
     */
    init() {
      if (dbInstance) return Promise.resolve(dbInstance);

      return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
          const db = event.target.result;

          // 1. 單字資料表（以詞頭為單位；衍生字儲存在詞頭的 derivedWords 陣列中）
          if (!db.objectStoreNames.contains('vocab')) {
            const vocabStore = db.createObjectStore('vocab', { keyPath: 'id' });
            vocabStore.createIndex('word', 'word', { unique: false });
            vocabStore.createIndex('layer', 'layer', { unique: false });
            vocabStore.createIndex('status', 'status', { unique: false });
            vocabStore.createIndex('nextReviewDate', 'nextReviewDate', { unique: false });
            vocabStore.createIndex('errorCount', 'errorCount', { unique: false });
          }

          // 2. 獨立模擬考題庫 JSON
          if (!db.objectStoreNames.contains('questionSets')) {
            const qStore = db.createObjectStore('questionSets', { keyPath: 'setId' });
            qStore.createIndex('type', 'type', { unique: false });
            qStore.createIndex('createdAt', 'createdAt', { unique: false });
          }

          // 3. 測驗成績與錯因分析紀錄
          if (!db.objectStoreNames.contains('examRecords')) {
            const rStore = db.createObjectStore('examRecords', { keyPath: 'recordId' });
            rStore.createIndex('date', 'date', { unique: false });
            rStore.createIndex('mode', 'mode', { unique: false });
          }

          // 4. 本機媒體檔（官方題本 MP3 與 Part 1／圖表圖片 Blob，純本機不上傳）
          if (!db.objectStoreNames.contains('mediaFiles')) {
            const mStore = db.createObjectStore('mediaFiles', { keyPath: 'mediaId' });
            mStore.createIndex('type', 'type', { unique: false });
          }

          // 5. 快速略讀預留資料表（第二階段啟用）
          if (!db.objectStoreNames.contains('skimmingItems')) {
            const sStore = db.createObjectStore('skimmingItems', { keyPath: 'id' });
            sStore.createIndex('category', 'category', { unique: false });
          }
        };

        request.onsuccess = (event) => {
          dbInstance = event.target.result;
          // 確保首次開啟即寫入預設設定（記錄 firstUseDate 供備份提醒用）
          this.getSettings();
          resolve(dbInstance);
        };

        request.onerror = (event) => {
          console.error('IndexedDB 開啟失敗：', event.target.error);
          reject(event.target.error);
        };
      });
    },

    /* ---------- IndexedDB 通用 CRUD 方法 ---------- */

    async getAll(storeName) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },

    async get(storeName, key) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },

    markLocalModified(isoTime = '') {
      if (suppressModifiedTracking) return;
      const ts = isoTime || new Date().toISOString();
      localStorage.setItem(LOCAL_MODIFIED_KEY, ts);
      window.dispatchEvent(new CustomEvent('toeic:local-modified', { detail: { updatedAt: ts } }));
    },

    setLocalModifiedExact(isoTime) {
      if (isoTime) {
        localStorage.setItem(LOCAL_MODIFIED_KEY, isoTime);
      } else {
        localStorage.removeItem(LOCAL_MODIFIED_KEY);
      }
      window.dispatchEvent(new CustomEvent('toeic:local-modified', { detail: { updatedAt: isoTime || '' } }));
    },

    getLocalModifiedAt() {
      return localStorage.getItem(LOCAL_MODIFIED_KEY) || '';
    },

    async put(storeName, item) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(item);
        tx.oncomplete = () => {
          if (storeName !== this.STORES.MEDIA_FILES) this.markLocalModified();
          resolve(item);
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    async bulkPut(storeName, items) {
      if (!items || items.length === 0) return 0;
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        for (const item of items) {
          store.put(item);
        }
        tx.oncomplete = () => {
          if (storeName !== this.STORES.MEDIA_FILES) this.markLocalModified();
          resolve(items.length);
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    async delete(storeName, key) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => {
          if (storeName !== this.STORES.MEDIA_FILES) this.markLocalModified();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    async clear(storeName) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    async count(storeName) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => reject(req.error);
      });
    },

    /* ---------- localStorage：個人設定管理 ---------- */

    getSettings() {
      const defaults = getDefaultSettings();
      try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (!raw) {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(defaults));
          return defaults;
        }
        return Object.assign({}, defaults, JSON.parse(raw));
      } catch (e) {
        return defaults;
      }
    },

    saveSettings(partial, { silent = false } = {}) {
      const merged = Object.assign({}, this.getSettings(), partial);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
      const meaningfulKeys = Object.keys(partial || {}).filter(
        (k) => k !== 'lastBackupDate' && k !== 'backupDismissedDate'
      );
      if (!silent && meaningfulKeys.length > 0) {
        this.markLocalModified();
      }
      return merged;
    },

    /* ---------- localStorage：每日學習日誌 ---------- */

    getDailyLogs() {
      try {
        return JSON.parse(localStorage.getItem(LOGS_KEY) || '{}');
      } catch (e) {
        return {};
      }
    },

    getTodayLog() {
      const logs = this.getDailyLogs();
      const today = ToeicUtils.todayStr();
      if (!logs[today]) {
        logs[today] = {
          studySeconds: 0,
          newLearned: 0,
          reviewed: 0,
          masteredCount: 0
        };
      }
      return logs[today];
    },

    /**
     * 累加今日學習紀錄（可傳入 studySeconds / newLearned / reviewed / masteredCount 增量）
     */
    incrementTodayLog(deltas) {
      const logs = this.getDailyLogs();
      const today = ToeicUtils.todayStr();
      const current = logs[today] || {
        studySeconds: 0,
        newLearned: 0,
        reviewed: 0,
        masteredCount: 0
      };
      current.studySeconds += deltas.studySeconds || 0;
      current.newLearned += deltas.newLearned || 0;
      current.reviewed += deltas.reviewed || 0;
      current.masteredCount += deltas.masteredCount || 0;
      logs[today] = current;
      localStorage.setItem(LOGS_KEY, JSON.stringify(logs));
      // 僅在實際背了新字、複習或熟記時標記本機有新進度，避免純計時秒數造成跨裝置衝突誤判
      if ((deltas.newLearned || 0) > 0 || (deltas.reviewed || 0) > 0 || (deltas.masteredCount || 0) > 0) {
        this.markLocalModified();
      }
      return current;
    },

    /* ---------- 本機媒體檔管理（MP3 / Part 1 圖片） ---------- */

    async saveMediaFile(mediaId, name, type, blob) {
      const record = {
        mediaId: mediaId || ToeicUtils.uid(type),
        name,
        type, // 'mp3' | 'image'
        blob,
        size: blob.size || 0,
        createdAt: new Date().toISOString()
      };
      await this.put(this.STORES.MEDIA_FILES, record);
      return record;
    },

    async getMediaByType(type) {
      const all = await this.getAll(this.STORES.MEDIA_FILES);
      return all.filter((m) => m.type === type);
    },

    /* ---------- 備份提醒與完整 JSON 匯出／還原 ---------- */

    /**
     * 檢查是否應該顯示「每週備份提醒橫幅」
     * 規則：距離上次備份（或首次使用）超過 7 天，且今天尚未按「稍後提醒」
     */
    shouldShowBackupReminder() {
      const settings = this.getSettings();
      const today = ToeicUtils.todayStr();
      if (settings.backupDismissedDate === today) return false;

      const baselineDate = settings.lastBackupDate || settings.firstUseDate || today;
      const elapsed = ToeicUtils.daysBetween(baselineDate, today);
      return elapsed >= 7;
    },

    dismissBackupReminderToday() {
      this.saveSettings({ backupDismissedDate: ToeicUtils.todayStr() });
    },

    /**
     * 打包完整學習資料物件（供本機 JSON 備份與 Google 雲端同步共用）
     */
    async buildBackupPayload({ deviceName = '', updateBackupDate = true } = {}) {
      const [vocab, questionSets, examRecords, skimmingItems] = await Promise.all([
        this.getAll(this.STORES.VOCAB),
        this.getAll(this.STORES.QUESTION_SETS),
        this.getAll(this.STORES.EXAM_RECORDS),
        this.getAll(this.STORES.SKIMMING)
      ]);

      const today = ToeicUtils.todayStr();
      const nowIso = new Date().toISOString();
      const settings = updateBackupDate
        ? this.saveSettings({ lastBackupDate: today, backupDismissedDate: '' }, { silent: true })
        : this.getSettings();

      const payload = {
        app: '多益 900 衝刺',
        author: 'Alex Wang',
        schemaVersion: 1,
        exportedAt: nowIso,
        updatedAt: nowIso,
        device: deviceName || '',
        settings,
        dailyLogs: this.getDailyLogs(),
        vocab,
        questionSets,
        examRecords,
        skimmingItems
      };

      return {
        payload,
        counts: {
          vocab: vocab.length,
          questionSets: questionSets.length,
          examRecords: examRecords.length
        }
      };
    },

    /**
     * 匯出完整 JSON 備份檔（並更新最後備份日期）
     * 注意：不含大型本機 MP3/圖片二進位檔，避免 JSON 過大
     */
    async exportBackupJson() {
      const today = ToeicUtils.todayStr();
      const { payload, counts } = await this.buildBackupPayload({ updateBackupDate: true });
      const filename = `toeic900-backup-${today}.json`;
      ToeicUtils.downloadFile(filename, JSON.stringify(payload, null, 2));
      return { filename, counts };
    },

    /**
     * 將備份物件寫入本機（供手動 JSON 還原與雲端下載共用）
     */
    async importBackupObject(data, { syncTimestamp = '' } = {}) {
      if (!data || !data.settings || !Array.isArray(data.vocab)) {
        throw new Error('備份檔案格式不正確，請確認是由「多益 900 衝刺」產生的資料。');
      }

      suppressModifiedTracking = true;
      try {
        // 還原 localStorage（保留本機雲端連線設定不受影響）
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.assign(getDefaultSettings(), data.settings)));
        if (data.dailyLogs && typeof data.dailyLogs === 'object') {
          localStorage.setItem(LOGS_KEY, JSON.stringify(data.dailyLogs));
        }

        // 還原 IndexedDB 各資料表
        await Promise.all([
          this.clear(this.STORES.VOCAB),
          this.clear(this.STORES.QUESTION_SETS),
          this.clear(this.STORES.EXAM_RECORDS),
          this.clear(this.STORES.SKIMMING)
        ]);

        await Promise.all([
          this.bulkPut(this.STORES.VOCAB, data.vocab || []),
          this.bulkPut(this.STORES.QUESTION_SETS, data.questionSets || []),
          this.bulkPut(this.STORES.EXAM_RECORDS, data.examRecords || []),
          this.bulkPut(this.STORES.SKIMMING, data.skimmingItems || [])
        ]);
      } finally {
        suppressModifiedTracking = false;
      }

      if (syncTimestamp) {
        this.setLocalModifiedExact(syncTimestamp);
      } else {
        this.markLocalModified();
      }

      return {
        vocab: (data.vocab || []).length,
        questionSets: (data.questionSets || []).length,
        examRecords: (data.examRecords || []).length
      };
    },

    /**
     * 從 JSON 備份檔還原全部資料
     */
    async importBackupJson(jsonText) {
      const data = JSON.parse(jsonText);
      return this.importBackupObject(data);
    },

    /**
     * 清除所有本機學習資料（包含媒體檔；保留雲端連線網址方便重新拉取）
     */
    async resetAllData() {
      localStorage.removeItem(SETTINGS_KEY);
      localStorage.removeItem(LOGS_KEY);
      localStorage.removeItem(LOCAL_MODIFIED_KEY);
      await Promise.all([
        this.clear(this.STORES.VOCAB),
        this.clear(this.STORES.QUESTION_SETS),
        this.clear(this.STORES.EXAM_RECORDS),
        this.clear(this.STORES.MEDIA_FILES),
        this.clear(this.STORES.SKIMMING)
      ]);
    }
  };

  /* =========================================================
   * 三、跨平台語音偵測與多說話者朗讀引擎（ToeicTTS v4）
   * 完整相容：Windows Edge Natural、Chrome（桌面/Android/iOS）、Safari（iOS/macOS）
   * 修正重點：
   * 1. 移除會與按鈕點擊衝突的 capture autoUnlock 與無效 rate=10，改採同步播放保留手勢權限。
   * 2. 若指定語音包在 Chrome/Safari 觸發 onerror，自動降級改用系統預設語音重試，不靜音卡死。
   * ========================================================= */

  const UA = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const IS_IOS = /iPad|iPhone|iPod/i.test(UA) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const IS_ANDROID = /Android/i.test(UA);
  const IS_MOBILE = IS_IOS || IS_ANDROID;
  const IS_SAFARI = /^((?!chrome|android|edg).)*safari/i.test(UA) || IS_IOS;
  const IS_CHROME = /chrome|crios/i.test(UA) && !/edg/i.test(UA);

  const FEMALE_NAME_HINTS = [
    'jenny', 'aria', 'michelle', 'ana', 'sonia', 'libby', 'maisie',
    'natasha', 'clara', 'zira', 'hazel', 'catherine', 'linda', 'susan',
    'samantha', 'karen', 'moira', 'martha', 'nicky', 'tessa', 'serena',
    'kate', 'stephanie', 'allison', 'zoe', 'fiona', 'victoria', 'emma', 'ava', 'female'
  ];
  const MALE_NAME_HINTS = [
    'guy', 'christopher', 'eric', 'roger', 'steffan', 'ryan', 'thomas',
    'william', 'liam', 'david', 'george', 'mark', 'richard', 'daniel',
    'arthur', 'aaron', 'gordon', 'oliver', 'malcolm', 'rishi', 'lee', 'tom',
    'alex', 'andrew', 'brian', 'male'
  ];

  let cachedVoices = [];
  let activeUtterance = null;
  let activeCancelFn = null; // 供 stop() 立即結束等待中的 Promise，防止舊迴圈殘留
  let lastCancelAt = 0;      // 記錄最近一次強制 cancel 的時間，避免剛中斷又立刻播音時被瀏覽器吃音
  let speakSessionId = 0;
  let isAudioUnlocked = false;
  const statusListeners = [];

  const ToeicTTS = {
    supported: typeof window !== 'undefined' && 'speechSynthesis' in window,
    isIOS: IS_IOS,
    isAndroid: IS_ANDROID,
    isMobile: IS_MOBILE,

    init() {
      if (!this.supported) return;
      this.refreshVoices();

      if ('onvoiceschanged' in window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = () => {
          this.refreshVoices();
        };
      }

      // Chrome 與 Safari 初次載入頁面時 getVoices() 常為空陣列，定時補抓
      [250, 800, 1800, 3500].forEach((delay) => {
        setTimeout(() => {
          if (cachedVoices.length === 0 || IS_MOBILE) {
            this.refreshVoices();
          }
        }, delay);
      });

      window.addEventListener('online', () => this.refreshVoices());
      window.addEventListener('offline', () => this.refreshVoices());
    },

    /**
     * 行動裝置與 Safari 安全語音解鎖（僅在即將執行非同步 await 播音前手動呼叫）
     * 使用安全的 rate=1、volume=0、空字串，避免 Chrome/Safari 佇列當機
     */
    unlock() {
      if (!this.supported || isAudioUnlocked) return;
      try {
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          const silent = new SpeechSynthesisUtterance('');
          silent.volume = 0;
          silent.rate = 1;
          silent.lang = 'en-US';
          window.speechSynthesis.speak(silent);
        }
        isAudioUnlocked = true;
      } catch (e) {
        // 忽略瀏覽器限制
      }
    },

    onStatusChange(callback) {
      statusListeners.push(callback);
      callback(this.getStatus());
    },

    refreshVoices() {
      if (!this.supported) return [];
      const latest = window.speechSynthesis.getVoices() || [];
      if (latest.length > 0 || cachedVoices.length === 0) {
        cachedVoices = latest;
      }
      const status = this.getStatus();
      statusListeners.forEach((fn) => {
        try { fn(status); } catch (e) { /* 忽略單一監聽錯誤 */ }
      });
      return cachedVoices;
    },

    isNaturalVoice(voice) {
      return /natural/i.test(voice.name || '');
    },

    isHighQualityMobileVoice(voice) {
      return /enhanced|premium|siri|google|network/i.test(voice.name || '');
    },

    getUsableEnglishVoices() {
      if (!this.supported) return [];
      const live = window.speechSynthesis.getVoices() || [];
      const all = live.length ? live : cachedVoices;
      const english = all.filter((v) => /^en($|[-_])/i.test(v.lang || ''));
      const online = navigator.onLine !== false;

      if (!online) {
        const localOnly = english.filter((v) => v.localService && !/online|network/i.test(v.name || ''));
        if (localOnly.length > 0) return localOnly;
        return english.filter((v) => !/online|network|natural/i.test(v.name || ''));
      }
      return english;
    },

    getAvailableAccentCodes(voices) {
      const set = new Set();
      (voices || []).forEach((v) => {
        const l = (v.lang || '').toLowerCase().replace('_', '-');
        if (l.includes('us')) set.add('en-US');
        else if (l.includes('gb') || l.includes('uk')) set.add('en-GB');
        else if (l.includes('au')) set.add('en-AU');
        else if (l.includes('ca')) set.add('en-CA');
      });
      return Array.from(set);
    },

    getStatus() {
      if (!this.supported) {
        return {
          mode: 'unsupported',
          isOnlineNatural: false,
          isReady: false,
          badgeText: '瀏覽器不支援語音',
          noticeText: '目前瀏覽器不支援語音合成，建議改用 Safari（iOS）、Chrome 或 Microsoft Edge。',
          naturalCount: 0,
          localCount: 0,
          voices: []
        };
      }

      const online = navigator.onLine !== false;
      const usable = this.getUsableEnglishVoices();
      const naturalVoices = online ? usable.filter((v) => this.isNaturalVoice(v)) : [];
      const localVoices = usable.filter((v) => v.localService);
      const accents = this.getAvailableAccentCodes(usable);

      if (online && naturalVoices.length > 0) {
        return {
          mode: 'natural',
          isOnlineNatural: true,
          isReady: true,
          badgeText: `Edge Natural 連網語音（${naturalVoices.length} 組）`,
          noticeText: '',
          naturalCount: naturalVoices.length,
          localCount: localVoices.length,
          voices: naturalVoices
        };
      }

      if (IS_MOBILE) {
        const osLabel = IS_IOS ? 'iPhone/iPad' : 'Android';
        if (usable.length === 0) {
          return {
            mode: 'mobile-loading',
            isOnlineNatural: false,
            isReady: false,
            badgeText: `${osLabel} 語音就緒中`,
            noticeText: `尚未偵測到 ${osLabel} 英文語音列表，直接點朗讀按鈕仍會嘗試使用系統預設英文語音（請確認手機側邊靜音鍵已關閉）。`,
            naturalCount: 0,
            localCount: 0,
            voices: []
          };
        }

        const missingAccentsHint = accents.length < 3
          ? `目前偵測到 ${accents.length} 種多益口音（${accents.map((a) => this.accentLabel(a)).join('、') || '預設英文'}）。若要完整四國口音，可至手機設定下載英／澳語音包。`
          : '';

        return {
          mode: online ? 'mobile' : 'offline',
          isOnlineNatural: online && accents.length >= 1,
          isReady: true,
          badgeText: online
            ? `${osLabel} 語音（${usable.length} 組 · ${Math.max(1, accents.length)} 口音）`
            : `目前為離線語音（${osLabel} 本機）`,
          noticeText: online
            ? (missingAccentsHint || '')
            : `目前為離線語音（${osLabel} 本機已下載語音仍可離線朗讀）。`,
          naturalCount: 0,
          localCount: usable.length,
          voices: usable
        };
      }

      // 桌面 Chrome / Safari
      if (usable.length > 0 && (IS_CHROME || IS_SAFARI)) {
        const browserName = IS_CHROME ? 'Chrome' : 'Safari';
        return {
          mode: 'desktop-alt',
          isOnlineNatural: false,
          isReady: true,
          badgeText: `${browserName} 語音（${usable.length} 組）`,
          noticeText: `目前使用 ${browserName} 系統語音（共 ${usable.length} 組英文語音）；若想使用微軟 Natural 擬真四國口音，電腦版可改用 Microsoft Edge。`,
          naturalCount: 0,
          localCount: localVoices.length,
          voices: usable
        };
      }

      return {
        mode: 'offline',
        isOnlineNatural: false,
        isReady: usable.length > 0,
        badgeText: '目前為離線語音',
        noticeText: online
          ? '目前為離線語音（未偵測到 Edge Natural 擬真語音；電腦版建議使用 Microsoft Edge 並保持連線）。'
          : '目前為離線語音（偵測到網路中斷，僅能以系統基本語音朗讀）。',
        naturalCount: 0,
        localCount: localVoices.length,
        voices: localVoices
      };
    },

    pickExamAccent(preference = 'mix') {
      if (preference && preference !== 'mix') return preference;
      const r = Math.random();
      if (r < 0.35) return 'en-US';
      if (r < 0.50) return 'en-CA';
      if (r < 0.78) return 'en-GB';
      return 'en-AU';
    },

    detectVoiceGender(voice) {
      const lower = (voice.name || '').toLowerCase();
      if (FEMALE_NAME_HINTS.some((k) => lower.includes(k))) return 'female';
      if (MALE_NAME_HINTS.some((k) => lower.includes(k))) return 'male';
      return 'any';
    },

    selectVoice({ accent = 'en-US', gender = 'any', excludeNames = [] } = {}) {
      const usable = this.getUsableEnglishVoices();
      if (usable.length === 0) return null;

      const normAccent = accent.toLowerCase().replace('_', '-');
      const online = navigator.onLine !== false;

      const scored = usable.map((v) => {
        const vLang = (v.lang || '').toLowerCase().replace('_', '-');
        const vName = (v.name || '').toLowerCase();
        let score = 0;

        // 1. 品質與穩定度加權
        if (online && this.isNaturalVoice(v)) score += 100;
        if (IS_IOS && /premium|enhanced|siri/.test(vName)) score += 60;
        if (IS_ANDROID && /google/.test(vName)) score += 45;
        // 桌面 Chrome 的 Google 遠端語音偶爾無回應，優先挑選本機穩定語音（或預設語音）
        if (IS_CHROME && !IS_MOBILE && v.localService) score += 35;
        if (v.default) score += 8;
        if (!online && v.localService) score += 40;

        // 2. 口音精準配對
        if (vLang === normAccent) score += 55;
        else if (normAccent === 'en-ca' && vLang === 'en-us') score += 35;
        else if (normAccent === 'en-au' && vLang === 'en-gb') score += 20;
        else if (vLang.startsWith('en')) score += 10;

        // 3. 性別配對
        if (gender !== 'any' && this.detectVoiceGender(v) === gender) score += 25;

        // 4. 避免與同組其他說話者重複聲音
        if (excludeNames.includes(v.name)) score -= 80;

        return { voice: v, score };
      });

      scored.sort((a, b) => b.score - a.score);
      return scored[0].voice;
    },

    assignSpeakerVoices(speakers = []) {
      const usedNames = [];
      const fallbackAccents = ['en-US', 'en-GB', 'en-AU', 'en-CA'];
      const map = {};

      speakers.forEach((sp, idx) => {
        const key = typeof sp === 'string' ? sp : (sp.id || sp.name || `S${idx + 1}`);
        const desiredAccent = (typeof sp === 'object' && sp.accent)
          ? sp.accent
          : fallbackAccents[idx % fallbackAccents.length];
        const desiredGender = (typeof sp === 'object' && sp.gender)
          ? sp.gender
          : (idx % 2 === 0 ? 'female' : 'male');

        const voice = this.selectVoice({
          accent: desiredAccent,
          gender: desiredGender,
          excludeNames: usedNames
        });

        const alreadyUsed = voice && usedNames.includes(voice.name);
        if (voice) usedNames.push(voice.name);

        map[key] = {
          voice,
          accent: voice ? voice.lang.replace('_', '-') : desiredAccent,
          gender: desiredGender,
          pitch: alreadyUsed ? (desiredGender === 'female' ? 1.15 : 0.85) : 1.0
        };
      });

      return map;
    },

    /**
     * 強制停止所有朗讀與排隊語音，並立即解除正在等待中的 Promise
     */
    stop() {
      speakSessionId++;
      if (activeCancelFn) {
        const cancelCurrent = activeCancelFn;
        activeCancelFn = null;
        try { cancelCurrent(); } catch (e) { /* 忽略 */ }
      }
      activeUtterance = null;
      if (this.supported) {
        try {
          const wasBusy = window.speechSynthesis.speaking || window.speechSynthesis.pending || window.speechSynthesis.paused;
          window.speechSynthesis.cancel();
          if (wasBusy) lastCancelAt = Date.now();
        } catch (e) { /* 忽略 */ }
      }
    },

    /**
     * 朗讀文字（強制中斷舊語音、同步啟動保留點擊手勢、失敗自動退回系統預設語音）
     */
    speak(text, options = {}) {
      if (!this.supported || !text) return Promise.resolve({ accent: 'N/A', voiceName: '' });

      const mySession = ++speakSessionId;

      // 先強制終止上一句尚未結束的 Promise
      if (activeCancelFn) {
        const cancelPrev = activeCancelFn;
        activeCancelFn = null;
        try { cancelPrev(); } catch (e) { /* 忽略 */ }
      }

      const accent = options.accent === 'mix'
        ? this.pickExamAccent('mix')
        : (options.accent || 'en-US');

      const chosenVoice = options.voice || this.selectVoice({
        accent,
        gender: options.gender || 'any'
      });

      return new Promise((resolve) => {
        const runUtterance = (voiceToUse, allowFallback) => {
          if (mySession !== speakSessionId) {
            resolve({ cancelled: true, accent, voiceName: '' });
            return;
          }

          const utter = new SpeechSynthesisUtterance(String(text));
          activeUtterance = utter;

          if (voiceToUse) {
            utter.voice = voiceToUse;
            utter.lang = (voiceToUse.lang || accent).replace('_', '-');
          } else {
            utter.lang = accent;
          }

          // 安全限制語速與音高在各瀏覽器保證支援的範圍內
          utter.rate = Math.min(2.0, Math.max(0.5, Number(options.rate) || 1.0));
          utter.pitch = Math.min(2.0, Math.max(0.5, Number(options.pitch) || 1.0));
          utter.volume = 1.0;

          let settled = false;
          let keepAliveTimer = null;
          let safetyTimer = null;

          const done = (forceCancelled = false) => {
            if (settled) return;
            settled = true;
            utter.onend = null;
            utter.onerror = null;
            if (keepAliveTimer) clearInterval(keepAliveTimer);
            if (safetyTimer) clearTimeout(safetyTimer);
            if (activeUtterance === utter) activeUtterance = null;
            if (activeCancelFn === cancelSelf) activeCancelFn = null;
            resolve({
              cancelled: forceCancelled || mySession !== speakSessionId,
              accent: utter.lang,
              voiceName: voiceToUse ? voiceToUse.name : '系統預設'
            });
          };

          const cancelSelf = () => done(true);
          activeCancelFn = cancelSelf;

          utter.onend = () => done(false);
          utter.onerror = (ev) => {
            if (settled) return;
            const errType = ev && ev.error ? ev.error : '';
            // 若因為特定語音包在 Chrome/Safari 失效，自動退回系統預設語音重試一次
            if (allowFallback && voiceToUse && errType !== 'canceled' && errType !== 'interrupted' && mySession === speakSessionId) {
              settled = true;
              utter.onend = null;
              utter.onerror = null;
              if (keepAliveTimer) clearInterval(keepAliveTimer);
              if (safetyTimer) clearTimeout(safetyTimer);
              if (activeCancelFn === cancelSelf) activeCancelFn = null;
              runUtterance(null, false);
              return;
            }
            done(errType === 'canceled' || errType === 'interrupted');
          };

          // Chrome 長句超過 15 秒偶爾自動暫停，定時 resume 保活（Safari 不呼叫 resume）
          if (!IS_SAFARI) {
            keepAliveTimer = setInterval(() => {
              if (settled) {
                clearInterval(keepAliveTimer);
                return;
              }
              try {
                if (window.speechSynthesis.paused) {
                  window.speechSynthesis.resume();
                }
              } catch (e) { /* 忽略 */ }
            }, 7000);
          }

          const estMs = Math.max(8000, Math.round((String(text).length * 115) / utter.rate) + 5500);
          safetyTimer = setTimeout(() => done(false), estMs);

          try {
            if (!IS_SAFARI && window.speechSynthesis.paused) {
              window.speechSynthesis.resume();
            }
            window.speechSynthesis.speak(utter);
            isAudioUnlocked = true;
          } catch (e) {
            done(false);
          }
        };

        // 若目前正在播放或排隊中，強制清空瀏覽器語音佇列
        const isBusy = window.speechSynthesis.speaking || window.speechSynthesis.pending || window.speechSynthesis.paused;
        if (isBusy) {
          try { window.speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
          lastCancelAt = Date.now();
        }

        // 若剛執行過強制中斷（< 60ms），給系統底層極短緩衝避免新語音被瀏覽器誤吃；否則同步啟動
        const sinceCancel = Date.now() - lastCancelAt;
        if (sinceCancel < 60) {
          const waitMs = Math.max(25, 65 - sinceCancel);
          setTimeout(() => runUtterance(chosenVoice, true), waitMs);
        } else {
          runUtterance(chosenVoice, true);
        }
      });
    },

    accentLabel(langCode) {
      const code = String(langCode || '').toLowerCase();
      if (code.includes('gb') || code.includes('uk')) return '英式 UK';
      if (code.includes('au')) return '澳式 AU';
      if (code.includes('ca')) return '加式 CA';
      if (code.includes('us')) return '美式 US';
      if (code.includes('ie')) return '愛爾蘭 IE';
      if (code.includes('nz')) return '紐式 NZ';
      return langCode || 'EN';
    }
  };

  /* =========================================================
   * 四、Google Apps Script 雲端跨裝置同步引擎（ToeicCloud）
   * 採 POST + text/plain 簡單請求（免 CORS preflight），相容 GitHub Pages 與手機瀏覽器
   * ========================================================= */

  function detectDefaultDeviceName() {
    if (IS_IOS) return /iPad/i.test(UA) ? 'iPad' : 'iPhone';
    if (IS_ANDROID) return 'Android 裝置';
    if (/Macintosh|Mac OS/i.test(UA)) return 'Mac 電腦';
    return 'Windows 電腦';
  }

  function formatLocalDateTime(isoStr) {
    if (!isoStr) return '尚未同步';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
  }

  function base64ToUtf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  const ToeicCloud = {
    formatTime: formatLocalDateTime,

    /**
     * 同步設定：網址是整台瀏覽器共用；裝置名稱與上次同步時間則依帳號各自保存
     */
    getConfig() {
      const defaults = {
        url: ToeicAccount.getGasUrl(),
        username: ToeicAccount.getUsername(),
        deviceName: detectDefaultDeviceName(),
        lastSyncAt: '',
        lastSyncDirection: ''
      };
      try {
        const raw = localStorage.getItem(CLOUD_CONFIG_KEY);
        if (!raw) return defaults;
        const saved = JSON.parse(raw);
        return Object.assign({}, defaults, {
          deviceName: saved.deviceName || defaults.deviceName,
          lastSyncAt: saved.lastSyncAt || '',
          lastSyncDirection: saved.lastSyncDirection || ''
        });
      } catch (e) {
        return defaults;
      }
    },

    saveConfig(partial = {}) {
      if (Object.prototype.hasOwnProperty.call(partial, 'url')) {
        ToeicAccount.setGasUrl(partial.url);
      }
      const cur = this.getConfig();
      const merged = {
        deviceName: String(partial.deviceName !== undefined ? partial.deviceName : cur.deviceName).trim() || detectDefaultDeviceName(),
        lastSyncAt: partial.lastSyncAt !== undefined ? partial.lastSyncAt : cur.lastSyncAt,
        lastSyncDirection: partial.lastSyncDirection !== undefined ? partial.lastSyncDirection : cur.lastSyncDirection
      };
      localStorage.setItem(CLOUD_CONFIG_KEY, JSON.stringify(merged));
      return this.getConfig();
    },

    /** 已有同步網址，且目前已登入，才算可以同步 */
    isConfigured() {
      return Boolean(ToeicAccount.getGasUrl() && ToeicAccount.getSession());
    },

    hasUnsyncedChanges() {
      const cfg = this.getConfig();
      const localMod = ToeicDB.getLocalModifiedAt();
      if (!localMod) return false;
      if (!cfg.lastSyncAt) return true;
      return new Date(localMod).getTime() > new Date(cfg.lastSyncAt).getTime() + 1000;
    },

    /**
     * 產生「專屬設定連結」：只帶同步網址（不含任何密碼或邀請碼），
     * 對方點開後會詢問一次，確認後自動存進自己裝置並清掉網址列參數
     */
    buildSetupLink() {
      const url = ToeicAccount.getGasUrl();
      if (!url) throw new Error('請先填入並儲存 Google Apps Script 網址。');
      return window.location.origin + window.location.pathname + '?gas=' + encodeURIComponent(url);
    },

    /**
     * 解析並套用貼上的設定：支援專屬設定連結、純 /exec 網址，
     * 以及 v6 的 TOEIC900SYNC: 快速設定碼（只取網址，舊密鑰不再使用）
     */
    importSetupText(inputText) {
      const cleaned = String(inputText || '').trim();
      if (!cleaned) throw new Error('內容為空。');

      let url = '';
      if (cleaned.startsWith('TOEIC900SYNC:')) {
        const obj = JSON.parse(base64ToUtf8(cleaned.slice('TOEIC900SYNC:'.length).trim()));
        url = String(obj.u || obj.url || '').trim();
      } else if (/^https?:\/\//i.test(cleaned)) {
        try {
          const parsed = new URL(cleaned);
          url = parsed.searchParams.has('gas') ? String(parsed.searchParams.get('gas')).trim() : cleaned;
        } catch (e) {
          url = cleaned;
        }
      } else if (cleaned.startsWith('{')) {
        const obj = JSON.parse(cleaned);
        url = String(obj.u || obj.url || '').trim();
      }

      if (!ToeicAccount.isValidGasUrl(url)) {
        throw new Error('找不到正確的同步網址：請貼上專屬設定連結，或結尾為 /exec 的 Apps Script 網址。');
      }
      ToeicAccount.setGasUrl(url);
      return url;
    },

    /**
     * 呼叫 Google Apps Script Web App（使用 text/plain 避開 CORS OPTIONS 預檢）
     * 這一層不帶登入憑證，註冊與登入直接使用
     */
    async rawCall(action, body = {}) {
      if (navigator.onLine === false) {
        throw new Error('目前處於離線狀態，請連線網路後再登入或進行雲端同步。');
      }

      const url = ToeicAccount.getGasUrl();
      if (!url) {
        throw new Error('尚未設定 Google Apps Script 同步網址。');
      }
      if (!ToeicAccount.isValidGasUrl(url)) {
        throw new Error('網址格式不正確：請貼上「部署 → 網頁應用程式」產生的網址，結尾必須是 /exec（不是編輯頁網址）。');
      }

      let response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ action }, body)),
          redirect: 'follow'
        });
      } catch (networkErr) {
        throw new Error('無法連線到 Google Apps Script（請確認網址正確，且部署權限的「誰可以存取」已設為「所有人」）。');
      }

      const text = await response.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        throw new Error('Google 回傳的不是同步資料（通常是部署時「誰可以存取」未設為「所有人」，或尚未重新部署新版本）。');
      }

      if (data && data.code === 'AUTH') {
        // 登入憑證過期或被撤銷：通知畫面重新登入（本機資料不受影響）
        window.dispatchEvent(new CustomEvent('toeic:auth-expired'));
        const authErr = new Error(data.error || '登入已過期，請重新登入。');
        authErr.code = 'AUTH';
        throw authErr;
      }

      if (!data || data.ok === false) {
        throw new Error((data && data.error) || '雲端請求失敗，請稍後再試。');
      }

      return data;
    },

    /** 需要登入的同步請求：自動帶上帳號與 token */
    async callGas(action, extraBody = {}) {
      const session = ToeicAccount.getSession();
      if (!session) {
        const err = new Error('尚未登入，請先登入帳號。');
        err.code = 'AUTH';
        throw err;
      }
      return this.rawCall(action, Object.assign({ user: session.username, token: session.token }, extraBody));
    },

    register(username, password, invite) {
      return this.rawCall('register', { username, password, invite });
    },

    login(username, password) {
      return this.rawCall('login', { username, password });
    },

    /** 通知雲端作廢這台裝置的憑證（盡力而為，網路不通也不阻擋登出） */
    async logoutRemote() {
      try {
        await Promise.race([
          this.callGas('logout'),
          new Promise((resolve) => setTimeout(resolve, 4000))
        ]);
      } catch (e) { /* 忽略：本機登出照常進行 */ }
    },

    async testConnection() {
      return this.callGas('meta');
    },

    async fetchMeta() {
      return this.callGas('meta');
    },

    async getLocalSummary() {
      const [vocabCount, questionSetCount, examCount] = await Promise.all([
        ToeicDB.count(ToeicDB.STORES.VOCAB),
        ToeicDB.count(ToeicDB.STORES.QUESTION_SETS),
        ToeicDB.count(ToeicDB.STORES.EXAM_RECORDS)
      ]);
      const cfg = this.getConfig();
      return {
        vocabCount,
        questionSetCount,
        examCount,
        localModifiedAt: ToeicDB.getLocalModifiedAt(),
        lastSyncAt: cfg.lastSyncAt,
        hasUnsyncedChanges: this.hasUnsyncedChanges()
      };
    },

    /**
     * 上傳本機全部資料覆蓋雲端（只會寫入自己帳號的那一份）
     */
    async pushToCloud() {
      const cfg = this.getConfig();
      const { payload, counts } = await ToeicDB.buildBackupPayload({
        deviceName: cfg.deviceName,
        updateBackupDate: true
      });

      const res = await this.callGas('push', { payload });
      const syncedAt = res.updatedAt || payload.updatedAt;

      this.saveConfig({
        lastSyncAt: syncedAt,
        lastSyncDirection: 'push'
      });
      ToeicDB.setLocalModifiedExact(syncedAt);

      return {
        updatedAt: syncedAt,
        device: cfg.deviceName,
        counts
      };
    },

    /**
     * 從雲端下載最新資料覆蓋本機（只會讀取自己帳號的那一份）
     */
    async pullFromCloud() {
      const res = await this.callGas('pull');
      if (!res.hasFile || !res.data) {
        throw new Error('雲端目前還沒有同步檔案，請先在已有資料的裝置點「⬆️ 上傳到雲端」。');
      }

      const remoteUpdatedAt = res.data.updatedAt || res.data.exportedAt || new Date().toISOString();
      const counts = await ToeicDB.importBackupObject(res.data, { syncTimestamp: remoteUpdatedAt });

      this.saveConfig({
        lastSyncAt: remoteUpdatedAt,
        lastSyncDirection: 'pull'
      });

      return {
        updatedAt: remoteUpdatedAt,
        device: res.data.device || '其他裝置',
        counts
      };
    }
  };

  window.ToeicUtils = ToeicUtils;
  window.ToeicDB = ToeicDB;
  window.ToeicTTS = ToeicTTS;
  window.ToeicCloud = ToeicCloud;
  window.ToeicAccount = ToeicAccount;
})();
