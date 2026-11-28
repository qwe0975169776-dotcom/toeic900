/* =========================================================
 * db.js — 資料庫管理、備份還原與 Edge Natural 多口音語音引擎
 * ---------------------------------------------------------
 * 用途說明：
 * 1. ToeicUtils：共用的日期計算（依台灣本機時區）、HTML 跳脫、
 *    右下角提示訊息（Toast）與檔案下載工具。
 * 2. ToeicDB：管理 localStorage（個人設定、每日學習日誌）與
 *    IndexedDB（Toeic900DB：單字、題庫、模考紀錄、MP3/圖片、略讀預留表），
 *    並提供 JSON 匯出／還原與「每週備份提醒」判斷。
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
        }, 100);
      });
    }
  };

  /* =========================================================
   * 二、資料庫層：localStorage ＋ IndexedDB（ToeicDB）
   * ========================================================= */
  const DB_NAME = 'Toeic900DB';
  const DB_VERSION = 1;
  const SETTINGS_KEY = 'toeic900_settings';
  const LOGS_KEY = 'toeic900_daily_logs';

  let dbInstance = null;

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

    async put(storeName, item) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(item);
        tx.oncomplete = () => resolve(item);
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
        tx.oncomplete = () => resolve(items.length);
        tx.onerror = () => reject(tx.error);
      });
    },

    async delete(storeName, key) {
      const db = await this.init();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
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

    saveSettings(partial) {
      const merged = Object.assign({}, this.getSettings(), partial);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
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
     * 匯出完整 JSON 備份檔（並更新最後備份日期）
     * 注意：不含大型本機 MP3/圖片二進位檔，避免 JSON 過大
     */
    async exportBackupJson() {
      const [vocab, questionSets, examRecords, skimmingItems] = await Promise.all([
        this.getAll(this.STORES.VOCAB),
        this.getAll(this.STORES.QUESTION_SETS),
        this.getAll(this.STORES.EXAM_RECORDS),
        this.getAll(this.STORES.SKIMMING)
      ]);

      const today = ToeicUtils.todayStr();
      const settings = this.saveSettings({ lastBackupDate: today, backupDismissedDate: '' });

      const payload = {
        app: '多益 900 衝刺',
        author: 'Alex Wang',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        settings,
        dailyLogs: this.getDailyLogs(),
        vocab,
        questionSets,
        examRecords,
        skimmingItems
      };

      const filename = `toeic900-backup-${today}.json`;
      ToeicUtils.downloadFile(filename, JSON.stringify(payload, null, 2));
      return { filename, counts: { vocab: vocab.length, questionSets: questionSets.length, examRecords: examRecords.length } };
    },

    /**
     * 從 JSON 備份檔還原全部資料
     */
    async importBackupJson(jsonText) {
      const data = JSON.parse(jsonText);
      if (!data || !data.settings || !Array.isArray(data.vocab)) {
        throw new Error('備份檔案格式不正確，請確認是由「多益 900 衝刺」匯出的 JSON 檔。');
      }

      // 還原 localStorage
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

      return {
        vocab: (data.vocab || []).length,
        questionSets: (data.questionSets || []).length,
        examRecords: (data.examRecords || []).length
      };
    },

    /**
     * 清除所有本機學習資料（包含媒體檔）
     */
    async resetAllData() {
      localStorage.removeItem(SETTINGS_KEY);
      localStorage.removeItem(LOGS_KEY);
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
   * 三、跨平台語音偵測與多說話者朗讀引擎（ToeicTTS）
   * 完整支援：Windows Edge Natural 連網語音、iOS Safari / PWA、Android Chrome / Edge
   * ========================================================= */

  // 偵測行動裝置環境（處理 iOS 與 Android 語音鎖定與非同步載入差異）
  const UA = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const IS_IOS = /iPad|iPhone|iPod/i.test(UA) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const IS_ANDROID = /Android/i.test(UA);
  const IS_MOBILE = IS_IOS || IS_ANDROID;

  // 常見英文女聲／男聲關鍵字（涵蓋 Edge Natural、Apple iOS、Google Android 語音）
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
  let activeUtterance = null; // 防止瀏覽器提前回收物件導致 onend 不觸發
  let speakSessionId = 0;
  let isAudioUnlocked = false;
  const statusListeners = [];

  const ToeicTTS = {
    supported: typeof window !== 'undefined' && 'speechSynthesis' in window,
    isIOS: IS_IOS,
    isAndroid: IS_ANDROID,
    isMobile: IS_MOBILE,

    /**
     * 初始化語音清單監聽、行動裝置輪詢補抓與首度觸控自動解鎖
     */
    init() {
      if (!this.supported) return;
      this.refreshVoices();

      if ('onvoiceschanged' in window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = () => {
          this.refreshVoices();
        };
      }

      // iOS Safari 與 Android Chrome 剛開啟頁面時 getVoices() 常為空陣列，定時補抓幾次
      [200, 600, 1500, 3000].forEach((delay) => {
        setTimeout(() => {
          if (cachedVoices.length === 0 || IS_MOBILE) {
            this.refreshVoices();
          }
        }, delay);
      });

      // 手機首次點擊／觸控畫面任何位置時，自動靜音解鎖 speechSynthesis（避免 iOS 阻擋非同步播音）
      const autoUnlock = () => {
        this.unlock();
        window.removeEventListener('touchstart', autoUnlock, true);
        window.removeEventListener('click', autoUnlock, true);
      };
      window.addEventListener('touchstart', autoUnlock, { capture: true, passive: true });
      window.addEventListener('click', autoUnlock, { capture: true, passive: true });

      // 監聽斷網／恢復連線事件，即時更新語音狀態
      window.addEventListener('online', () => this.refreshVoices());
      window.addEventListener('offline', () => this.refreshVoices());
    },

    /**
     * 行動裝置語音解鎖：必須在使用者點擊按鈕當下「同步」呼叫，
     * 確保後續 await IndexedDB 或模擬考連續播音時不會被 iOS/Android 靜音攔截
     */
    unlock() {
      if (!this.supported || isAudioUnlocked) return;
      try {
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          const silent = new SpeechSynthesisUtterance(' ');
          silent.volume = 0;
          silent.rate = 10;
          silent.lang = 'en-US';
          window.speechSynthesis.speak(silent);
        }
        isAudioUnlocked = true;
      } catch (e) {
        // 忽略瀏覽器限制錯誤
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

    /**
     * 判斷是否為 Microsoft Edge Natural 擬真連網語音
     */
    isNaturalVoice(voice) {
      return /natural/i.test(voice.name || '');
    },

    /**
     * 判斷是否為行動裝置高品質語音（Apple Enhanced / Premium / Siri 或 Google 語音）
     */
    isHighQualityMobileVoice(voice) {
      return /enhanced|premium|siri|google|network/i.test(voice.name || '');
    },

    /**
     * 取得目前「真正可用」的英文語音清單
     * 兼容 Android 常見底線格式（en_US）與簡寫（en）；
     * 斷網時優先取 localService，若手機瀏覽器未正確標示 localService 則保留原英文清單避免無聲
     */
    getUsableEnglishVoices() {
      if (!this.supported) return [];
      const live = window.speechSynthesis.getVoices() || [];
      const all = live.length ? live : cachedVoices;
      const english = all.filter((v) => /^en($|[-_])/i.test(v.lang || ''));
      const online = navigator.onLine !== false;

      if (!online) {
        // 斷網時排除明確需要連網的 Edge Natural / network 語音
        const localOnly = english.filter((v) => v.localService && !/online|network/i.test(v.name || ''));
        if (localOnly.length > 0) return localOnly;
        return english.filter((v) => !/online|network|natural/i.test(v.name || ''));
      }
      return english;
    },

    /**
     * 統計目前可用語音涵蓋幾種多益核心口音（US / GB / AU / CA）
     */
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

    /**
     * 取得語音系統目前狀態（自動區分桌面 Edge Natural 與手機 iOS / Android 語音）
     */
    getStatus() {
      if (!this.supported) {
        return {
          mode: 'unsupported',
          isOnlineNatural: false,
          isReady: false,
          badgeText: '瀏覽器不支援語音',
          noticeText: '目前瀏覽器不支援語音合成，建議改用 Safari（iOS）、Chrome（Android）或 Microsoft Edge（電腦）。',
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

      // 1. 桌面 Edge Natural 連網語音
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

      // 2. 手機環境（iOS Safari / Android Chrome，本身不提供 Edge Natural，改用系統語音包）
      if (IS_MOBILE) {
        const osLabel = IS_IOS ? 'iPhone/iPad' : 'Android';
        if (usable.length === 0) {
          return {
            mode: 'mobile-loading',
            isOnlineNatural: false,
            isReady: false,
            badgeText: `${osLabel} 語音載入中`,
            noticeText: `尚未偵測到 ${osLabel} 英文語音包。請先點擊畫面任意處或「測試四國口音」喚醒語音，並確認手機靜音鍵未開啟。`,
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
          isOnlineNatural: online && accents.length >= 2, // 讓頂部狀態列顯示正常綠燈
          isReady: true,
          badgeText: online
            ? `${osLabel} 語音（${usable.length} 組 · ${Math.max(1, accents.length)} 口音）`
            : `目前為離線語音（${osLabel} 本機）`,
          noticeText: online
            ? (missingAccentsHint || '')
            : `目前為離線語音（${osLabel} 本機已下載語音仍可離線朗讀；若某口音無聲請先至手機系統下載該國離線語音包）。`,
          naturalCount: 0,
          localCount: usable.length,
          voices: usable
        };
      }

      // 3. 桌面版離線或非 Edge 瀏覽器
      return {
        mode: 'offline',
        isOnlineNatural: false,
        isReady: usable.length > 0,
        badgeText: '目前為離線語音',
        noticeText: online
          ? '目前為離線語音（未偵測到 Edge Natural 擬真語音；電腦版建議使用最新版 Microsoft Edge 並保持連線以獲得考場級發音）。'
          : '目前為離線語音（偵測到網路中斷，Edge Natural 語音需連網才能使用；離線僅能以系統基本語音朗讀，聽力模擬考建議連網進行）。',
        naturalCount: 0,
        localCount: localVoices.length,
        voices: localVoices
      };
    },

    /**
     * 依考場比例隨機抽一個口音：美加 50%（en-US / en-CA）、英澳 50%（en-GB / en-AU）
     */
    pickExamAccent(preference = 'mix') {
      if (preference && preference !== 'mix') return preference;
      const r = Math.random();
      if (r < 0.35) return 'en-US';
      if (r < 0.50) return 'en-CA';
      if (r < 0.78) return 'en-GB';
      return 'en-AU';
    },

    /**
     * 判斷語音物件的推測性別
     */
    detectVoiceGender(voice) {
      const lower = (voice.name || '').toLowerCase();
      if (FEMALE_NAME_HINTS.some((k) => lower.includes(k))) return 'female';
      if (MALE_NAME_HINTS.some((k) => lower.includes(k))) return 'male';
      return 'any';
    },

    /**
     * 依指定口音、性別與排除名單挑選最適合的語音
     * 優先順序：Edge Natural（電腦連網）> iOS Enhanced/Premium/Siri & Google 語音 > 精準口音 > 性別
     */
    selectVoice({ accent = 'en-US', gender = 'any', excludeNames = [] } = {}) {
      const usable = this.getUsableEnglishVoices();
      if (usable.length === 0) return null;

      const normAccent = accent.toLowerCase().replace('_', '-');
      const online = navigator.onLine !== false;

      const scored = usable.map((v) => {
        const vLang = (v.lang || '').toLowerCase().replace('_', '-');
        const vName = (v.name || '').toLowerCase();
        let score = 0;

        // 1. 品質加權
        if (online && this.isNaturalVoice(v)) score += 100;
        if (IS_IOS && /premium|enhanced|siri/.test(vName)) score += 60;
        if (IS_ANDROID && /google/.test(vName)) score += 45;
        if (!online && v.localService) score += 40;

        // 2. 口音精準配對（若要加式 en-CA 但手機沒裝，退而求其次給 en-US）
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

    /**
     * 為 Part 3 的兩人或三人對話分配「互不重複」的聲音與口音
     */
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
          // 若手機僅有少數語音造成重複，用微調音高協助區分男女說話者
          pitch: alreadyUsed ? (desiredGender === 'female' ? 1.15 : 0.85) : 1.0
        };
      });

      return map;
    },

    /**
     * 立即停止所有朗讀
     */
    stop() {
      speakSessionId++;
      activeUtterance = null;
      if (this.supported) {
        try { window.speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
      }
    },

    /**
     * 朗讀一段文字並回傳 Promise（修正 iOS cancel/speak 競爭與 Android 15 秒中斷問題）
     */
    speak(text, options = {}) {
      if (!this.supported || !text) return Promise.resolve({ accent: 'N/A', voiceName: '' });

      const mySession = ++speakSessionId;
      const accent = options.accent === 'mix'
        ? this.pickExamAccent('mix')
        : (options.accent || 'en-US');

      const voice = options.voice || this.selectVoice({
        accent,
        gender: options.gender || 'any'
      });

      return new Promise((resolve) => {
        const startSpeaking = () => {
          if (mySession !== speakSessionId) {
            resolve({ cancelled: true, accent, voiceName: '' });
            return;
          }

          const utter = new SpeechSynthesisUtterance(String(text));
          activeUtterance = utter;

          if (voice) {
            utter.voice = voice;
            utter.lang = (voice.lang || accent).replace('_', '-');
          } else {
            utter.lang = accent;
          }

          utter.rate = Number(options.rate) || 1.0;
          utter.pitch = Number(options.pitch) || 1.0;

          let settled = false;
          let keepAliveTimer = null;

          const done = () => {
            if (settled) return;
            settled = true;
            if (keepAliveTimer) clearInterval(keepAliveTimer);
            if (activeUtterance === utter) activeUtterance = null;
            resolve({
              cancelled: mySession !== speakSessionId,
              accent: utter.lang,
              voiceName: voice ? voice.name : '系統預設'
            });
          };

          utter.onend = done;
          utter.onerror = done;

          // Android / 桌面 Chromium 超過 15 秒偶爾會自動暫停，定時 resume 保活（iOS 不可呼叫 resume）
          if (!IS_IOS) {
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
            }, 8000);
          }

          // 安全逾時保護：避免某些手機裝置漏發 onend 導致模擬考卡住
          const estMs = Math.max(8000, Math.round((String(text).length * 115) / utter.rate) + 5500);
          setTimeout(done, estMs);

          try {
            window.speechSynthesis.speak(utter);
          } catch (e) {
            done();
          }
        };

        // 關鍵修正：只有正在說話或排隊時才呼叫 cancel()，並稍等 60ms 避開 iOS Safari 吃掉新語音的 Bug
        const needsCancel = window.speechSynthesis.speaking || window.speechSynthesis.pending;
        if (needsCancel) {
          try { window.speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
          setTimeout(startSpeaking, IS_MOBILE ? 70 : 30);
        } else {
          // 沒在說話時直接同步呼叫 speak()，完整保留手機瀏覽器的使用者點擊手勢權限
          startSpeaking();
        }
      });
    },

    /**
     * 將語言代碼轉成簡短中文口音標籤
     */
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

  // 掛載到全域供後續 vocab.js / flashcard.js / exam.js / stats.js / app.js 呼叫
  window.ToeicUtils = ToeicUtils;
  window.ToeicDB = ToeicDB;
  window.ToeicTTS = ToeicTTS;
})();
