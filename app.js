/* =========================================================
 * app.js — 「多益 900 衝刺」主程式控制器
 * ---------------------------------------------------------
 * 用途說明：
 * 1. 依序啟動資料庫、Edge Natural 語音引擎、單字庫、閃卡、模擬考與統計模組，
 *    並在 HTTPS / localhost 環境註冊 PWA Service Worker（sw.js）。
 * 2. 管理 7 大分頁切換，以及首頁儀表板快速跳轉按鈕。
 * 3. 自動學習計時器：僅在瀏覽器分頁前景顯示時累計秒數，切換視窗自動暫停，
 *    定期寫入 localStorage 並即時更新頂部計時徽章。
 * 4. 管理「設定與備份頁」：個人衝刺目標、每日讀書分鐘反推新字上限試算卡、
 *    Edge 四國口音實測清單、每週備份提醒橫幅、JSON 完整匯出／還原／清除。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  let unsavedStudySeconds = 0; // 待寫入 localStorage 的暫存秒數

  /* =========================================================
   * 一、PWA Service Worker 註冊（支援 GitHub Pages 離線開啟）
   * ========================================================= */

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // 本機直接雙擊 file:// 開啟時跳過註冊，避免無害的主控台錯誤
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return;
    }
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service Worker 註冊失敗：', err);
      });
    });
  }

  /* =========================================================
   * 一之二、App 版本檢查與強制更新（加到主畫面的 App 沒有重新整理鈕時使用）
   * ========================================================= */

  async function getInstalledVersion() {
    if (!('caches' in window)) return null;
    try {
      const keys = await caches.keys();
      const nums = keys.map((k) => (k.match(/^toeic900-cache-v(\d+)$/) || [])[1]).filter(Boolean).map(Number);
      return nums.length ? Math.max(...nums) : null;
    } catch (e) {
      return null;
    }
  }

  async function getLatestVersion() {
    const res = await fetch('./sw.js?check=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const m = text.match(/toeic900-cache-v(\d+)/);
    return m ? Number(m[1]) : null;
  }

  async function checkForUpdate({ silent = false } = {}) {
    const info = $('app-version-info');
    if (!silent && info) info.textContent = '檢查中…';
    try {
      const [installed, latest] = await Promise.all([getInstalledVersion(), getLatestVersion()]);
      const hasUpdate = latest !== null && installed !== null && latest > installed;
      if (info) {
        info.textContent = installed === null
          ? `最新版本是 v${latest}。這台裝置還沒有離線版快取，重新整理一次就會是最新版。`
          : hasUpdate
            ? `目前是 v${installed}，最新是 v${latest}：有新版本，請按「重新整理到最新版」。`
            : `目前是 v${installed}，已經是最新版。`;
      }
      if (hasUpdate && silent) {
        window.ToeicUtils.toast(`有新版本 v${latest}！到「設定與備份」最上方按「重新整理到最新版」。`, 6000);
      }
      return { installed, latest, hasUpdate };
    } catch (err) {
      if (!silent && info) info.textContent = '檢查失敗：目前可能沒有網路，請連上網路後再試一次。';
      return null;
    }
  }

  async function forceUpdate() {
    if (!navigator.onLine) {
      window.ToeicUtils.toast('目前沒有網路，連上網路後再更新。', 3500);
      return;
    }
    const info = $('app-version-info');
    if (info) info.textContent = '正在更新，畫面會自動重新載入…';
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('toeic900-cache')).map((k) => caches.delete(k)));
      }
    } catch (err) {
      console.warn('清除舊版快取失敗：', err);
    }
    const url = new URL(window.location.href);
    url.searchParams.set('v', String(Date.now()));
    window.location.replace(url.toString());
  }
  window.ToeicAppUpdate = { checkForUpdate, forceUpdate, getInstalledVersion, getLatestVersion };

  /* =========================================================
   * 二、分頁導覽控制
   * ========================================================= */

  function navigateTo(pageName) {
    // 離開目前頁面時停止單字朗讀（模擬考中不強行中斷，除非使用者手動停止）
    const activePage = document.querySelector('.page.active')?.id || '';
    if ((activePage === 'page-flashcard' && pageName !== 'flashcard') ||
        (activePage === 'page-dictation' && pageName !== 'dictation')) {
      window.ToeicTTS.stop();
    }

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === pageName);
    });

    document.querySelectorAll('.page').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `page-${pageName}`);
    });

    // 切換到特定分頁時刷新最新數據
    if (pageName === 'dashboard' || pageName === 'stats') {
      window.ToeicStats?.renderAll();
    } else if (pageName === 'skimming') {
      window.ToeicStats?.renderAll();
      window.ToeicSkimming?.onShow();
    } else if (pageName === 'dictation') {
      window.ToeicDictation?.onShow();
    } else if (pageName === 'settings') {
      renderSettingsPage();
      checkForUpdate({ silent: false });
    } else if (pageName === 'flashcard') {
      window.ToeicFlashcard?.loadSession(false);
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* =========================================================
   * 三、自動學習時間計時器（前景累計、切換視窗自動暫停）
   * ========================================================= */

  function updateHeaderTimerBadge() {
    const log = window.ToeicDB.getTodayLog();
    const totalSec = (log.studySeconds || 0) + unsavedStudySeconds;
    const mins = Math.floor(totalSec / 60);
    const el = $('study-timer-display');
    if (el) el.textContent = `今日 ${mins} 分鐘`;
  }

  function flushStudySeconds() {
    if (unsavedStudySeconds <= 0) return;
    window.ToeicDB.incrementTodayLog({ studySeconds: unsavedStudySeconds });
    unsavedStudySeconds = 0;
    updateHeaderTimerBadge();
  }

  function startAutoStudyTimer() {
    updateHeaderTimerBadge();

    setInterval(() => {
      // 只有在頁面可見（沒有切換分頁或縮小視窗）時才累計學習時間
      if (document.hidden) return;
      unsavedStudySeconds += 1;

      // 每 15 秒寫入一次 localStorage，兼顧即時與效能
      if (unsavedStudySeconds >= 15) {
        flushStudySeconds();
        // 若正停留在首頁，同步更新今日分鐘進度條
        if ($('page-dashboard')?.classList.contains('active')) {
          window.ToeicStats?.renderAll();
        }
      } else {
        updateHeaderTimerBadge();
      }
    }, 1000);

    // 切換分頁或關閉瀏覽器前立刻存檔，不漏記任何秒數
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushStudySeconds();
    });
    window.addEventListener('beforeunload', flushStudySeconds);
  }

  /* =========================================================
   * 四、語音狀態徽章與設定頁語音列表
   * ========================================================= */

  function renderTtsStatusUI(status) {
    // 1. 頂部系統列語音狀態徽章
    const badge = $('tts-status-badge');
    if (badge) {
      badge.textContent = status.badgeText;
      badge.className = `status-pill ${status.isOnlineNatural ? 'status-online' : 'status-offline'}`;
    }

    // 2. 設定頁可用語音清單
    const listEl = $('set-voice-list');
    if (!listEl) return;

    const usable = window.ToeicTTS.getUsableEnglishVoices();
    if (usable.length === 0) {
      listEl.innerHTML = `<div class="alert alert-warn">目前偵測不到任何英文語音，請確認系統已安裝英文語音或改用最新版 Microsoft Edge。</div>`;
      return;
    }

    // 優先列出 Natural 語音，最多顯示前 16 個代表性英文語音
    const sorted = usable.slice().sort((a, b) => {
      const aNat = window.ToeicTTS.isNaturalVoice(a) ? 1 : 0;
      const bNat = window.ToeicTTS.isNaturalVoice(b) ? 1 : 0;
      if (aNat !== bNat) return bNat - aNat;
      return (a.lang || '').localeCompare(b.lang || '');
    }).slice(0, 16);

    listEl.innerHTML = sorted.map((v) => {
      const isNat = window.ToeicTTS.isNaturalVoice(v);
      const isMobileHQ = window.ToeicTTS.isHighQualityMobileVoice && window.ToeicTTS.isHighQualityMobileVoice(v);
      const badgeCls = (isNat || isMobileHQ) ? 'badge-green' : 'badge-neutral';
      const badgeLbl = isNat
        ? 'Edge Natural 連網'
        : (isMobileHQ ? (v.localService ? '系統加強語音（離線可用）' : '行動連網語音') : (v.localService ? '本機離線語音' : '系統語音'));
      return `
        <div class="voice-item">
          <div>
            <span class="badge ${badgeCls}">${badgeLbl}</span>
            <strong>${window.ToeicUtils.escapeHtml(window.ToeicTTS.accentLabel(v.lang))}</strong>
          </div>
          <div class="muted mt-sm">${window.ToeicUtils.escapeHtml(v.name)}</div>
        </div>
      `;
    }).join('');
  }

  /**
   * 設定頁「測試四國口音」按鈕：依序朗讀美／英／澳／加示範句
   */
  async function testFourAccents() {
    window.ToeicTTS.unlock();
    const btn = $('btn-test-voice');
    if (btn) btn.disabled = true;

    const samples = [
      { accent: 'en-US', label: '美式 US', text: 'American English. Please confirm the conference schedule.' },
      { accent: 'en-GB', label: '英式 UK', text: 'British English. The quarterly report is ready for review.' },
      { accent: 'en-AU', label: '澳式 AU', text: 'Australian English. Our flights have been moved to gate twelve.' },
      { accent: 'en-CA', label: '加式 CA', text: 'Canadian English. Thank you for calling customer support.' }
    ];

    const rate = Number($('set-tts-rate')?.value) || 1.0;

    for (const s of samples) {
      window.ToeicUtils.toast(`正在試聽：${s.label}`, 2200);
      const res = await window.ToeicTTS.speak(s.text, { accent: s.accent, rate });
      if (res && res.cancelled) break;
      await window.ToeicUtils.sleep(300);
    }

    if (btn) btn.disabled = false;
  }

  /* =========================================================
   * 五、每週備份提醒與設定頁渲染
   * ========================================================= */

  function updateBackupReminderBanner() {
    const banner = $('backup-reminder-banner');
    if (!banner) return;
    const show = window.ToeicDB.shouldShowBackupReminder();
    banner.classList.toggle('hidden', !show);
  }

  async function renderSettingsPage() {
    const s = window.ToeicDB.getSettings();
    if ($('set-exam-date')) $('set-exam-date').value = s.examDate || '';
    if ($('set-current-score')) $('set-current-score').value = s.currentScore || 450;
    if ($('set-target-score')) $('set-target-score').value = s.targetScore || 900;
    if ($('set-daily-minutes')) $('set-daily-minutes').value = s.dailyMinutes || 90;
    if ($('set-accent')) $('set-accent').value = s.preferredAccent || 'mix';
    if ($('set-tts-rate')) $('set-tts-rate').value = String(s.ttsRate || 1);

    // 顯示最後備份日期
    if ($('set-last-backup')) {
      $('set-last-backup').textContent = s.lastBackupDate
        ? `最後備份日期：${s.lastBackupDate}（距離今天 ${window.ToeicUtils.daysBetween(s.lastBackupDate, window.ToeicUtils.todayStr())} 天）`
        : '最後備份日期：尚未備份（建議每週至少匯出一次 JSON 備份）';
    }

    // 即時試算每日新字與複習量（從讀書分鐘數反推）
    const previewEl = $('set-quota-preview');
    if (previewEl) {
      const allVocab = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
      const plan = window.ToeicVocab.calculateDailyPlan(allVocab, s, window.ToeicDB.getTodayLog());

      previewEl.innerHTML = `
        <strong>每日新字量與複習量自動試算（新字約 1 分鐘／字、複習約 10 秒／字）</strong>
        <ul class="recommend-list mt-sm">
          <li>距離考試 <strong>${plan.daysLeft} 天</strong>，扣除考前總複習緩衝後有效衝刺天數：<strong>${plan.effectiveDays} 天</strong></li>
          <li>目前尚未學習詞頭數：<strong>${plan.unlearnedCount} 字</strong>（衍生字併入詞頭背面不另外計數）</li>
          <li>今日到期複習：<strong>${plan.dueReviewCount} 字</strong>（預估耗時約 ${plan.reviewMinutesNeeded} 分鐘）</li>
          <li>依每日 <strong>${plan.dailyMinutes} 分鐘</strong>扣除複習後，可用於新字的時間約 <strong>${plan.availableMinutesForNew} 分鐘</strong> → 每日新字安全上限為 <strong>${plan.maxNewByTime} 字</strong></li>
          <li>系統排定今日建議新字：<strong>${plan.recommendedNewToday} 字</strong>（核心層 NGSL／TSL 優先）</li>
        </ul>
        ${plan.warningText ? `<div class="alert alert-warn mt-sm">${window.ToeicUtils.escapeHtml(plan.warningText)}</div>` : ''}
      `;
    }

    renderTtsStatusUI(window.ToeicTTS.getStatus());
    renderCloudSyncUI();
  }

  async function handleExportBackup() {
    try {
      flushStudySeconds();
      const res = await window.ToeicDB.exportBackupJson();
      updateBackupReminderBanner();
      renderSettingsPage();
      window.ToeicUtils.toast(
        `備份匯出成功（${res.filename}）：含 ${res.counts.vocab} 單字、${res.counts.questionSets} 題庫、${res.counts.examRecords} 模考紀錄！`,
        4200
      );
    } catch (err) {
      alert('匯出備份失敗：' + err.message);
    }
  }

  /* =========================================================
   * 五之一、Google 雲端跨裝置同步控制（頂部快捷鍵 ＋ 設定頁）
   * ========================================================= */

  let isCloudSyncing = false;

  function setCloudButtonsBusy(busy, labelText = '☁️ 同步中…') {
    isCloudSyncing = busy;
    const headerBtn = $('btn-header-sync');
    const smartBtn = $('btn-cloud-smart-sync');
    const pushBtn = $('btn-cloud-push');
    const pullBtn = $('btn-cloud-pull');
    const testBtn = $('btn-cloud-test');

    [headerBtn, smartBtn, pushBtn, pullBtn, testBtn].forEach((b) => {
      if (b) b.disabled = busy;
    });

    if (headerBtn) {
      headerBtn.classList.toggle('status-sync-busy', busy);
      if (busy) headerBtn.textContent = labelText;
    }
    if (smartBtn) {
      smartBtn.textContent = busy ? labelText : '☁️ 智慧一鍵同步';
    }
  }

  function renderCloudSyncUI() {
    if (!window.ToeicCloud) return;
    const cfg = window.ToeicCloud.getConfig();
    const configured = window.ToeicCloud.isConfigured();
    const dirty = configured && window.ToeicCloud.hasUnsyncedChanges();
    renderAccountUI();

    // 1. 頂部系統列一鍵同步按鈕
    const headerBtn = $('btn-header-sync');
    if (headerBtn && !isCloudSyncing) {
      headerBtn.classList.toggle('status-sync-dirty', dirty);
      if (!configured) {
        headerBtn.textContent = '☁️ 設定雲端同步';
        headerBtn.title = '點擊前往設定 Google 雲端跨裝置同步';
      } else if (dirty) {
        headerBtn.textContent = '☁️ 同步新進度';
        headerBtn.title = `本機有尚未上傳的新進度（上次同步：${window.ToeicCloud.formatTime(cfg.lastSyncAt)}），點擊一鍵同步`;
      } else {
        headerBtn.textContent = '☁️ 雲端同步';
        headerBtn.title = `上次同步：${window.ToeicCloud.formatTime(cfg.lastSyncAt)}，點擊檢查最新進度`;
      }
    }

    // 2. 設定頁欄位與狀態框
    if ($('cloud-gas-url') && document.activeElement !== $('cloud-gas-url')) {
      $('cloud-gas-url').value = cfg.url || '';
    }
    if ($('cloud-device-name') && document.activeElement !== $('cloud-device-name')) {
      $('cloud-device-name').value = cfg.deviceName || '';
    }

    const statusBox = $('cloud-sync-status');
    if (statusBox) {
      if (!configured) {
        statusBox.innerHTML = '尚未設定同步網址：請貼上管理者給你的「專屬設定連結」，或在下方填入 Apps Script 網址（結尾 /exec）並儲存。';
      } else {
        const dirText = cfg.lastSyncDirection === 'push' ? '上次動作：上傳至雲端' : (cfg.lastSyncDirection === 'pull' ? '上次動作：從雲端下載' : '尚未執行同步');
        const dirtyHint = dirty ? ' · <strong style="color:var(--accent);">本機有新進度尚未上傳</strong>' : ' · <strong style="color:var(--green);">本機與上次同步一致</strong>';
        statusBox.innerHTML =
          `<strong>已登入帳號 ${window.ToeicUtils.escapeHtml(cfg.username)}</strong>（裝置：${window.ToeicUtils.escapeHtml(cfg.deviceName)}）<br>` +
          `最後同步時間：<strong>${window.ToeicUtils.escapeHtml(window.ToeicCloud.formatTime(cfg.lastSyncAt))}</strong>（${dirText}）${dirtyHint}`;
      }
    }
  }

  async function refreshAllModulesAfterPull() {
    await window.ToeicVocab.refresh();
    await window.ToeicExam.refreshBank();
    await window.ToeicFlashcard.loadSession(false);
    await window.ToeicStats.renderAll();
    try { await window.ToeicSkimming?.refresh(); } catch (e) { console.error(e); }
    await renderSettingsPage();
    updateBackupReminderBanner();
    renderCloudSyncUI();
  }

  function saveCloudInputsToStorage() {
    return window.ToeicCloud.saveConfig({
      url: $('cloud-gas-url')?.value || '',
      deviceName: $('cloud-device-name')?.value || ''
    });
  }

  /**
   * 智慧一鍵同步：自動比對雲端與本機時間戳，決定上傳、下載或跳出衝突確認
   */
  async function handleSmartCloudSync() {
    if (isCloudSyncing) return;

    if (!window.ToeicCloud.isConfigured()) {
      navigateTo('settings');
      $('cloud-sync-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.ToeicUtils.toast('請先設定 Google Apps Script 同步網址（並確認已登入）！', 3200);
      return;
    }

    flushStudySeconds();
    setCloudButtonsBusy(true, '☁️ 檢查中…');

    try {
      const [metaRes, local] = await Promise.all([
        window.ToeicCloud.fetchMeta(),
        window.ToeicCloud.getLocalSummary()
      ]);

      // 狀況 1：雲端還是空的 -> 直接上傳本機資料
      if (!metaRes.hasFile || !metaRes.meta || !metaRes.meta.updatedAt) {
        if (local.vocabCount === 0 && local.examCount === 0) {
          window.ToeicUtils.toast('本機與雲端目前都是空的，請先匯入單字後再同步！', 3500);
          return;
        }
        setCloudButtonsBusy(true, '☁️ 上傳中…');
        const pushed = await window.ToeicCloud.pushToCloud();
        updateBackupReminderBanner();
        window.ToeicUtils.toast(`☁️ 首次上傳雲端成功（${pushed.counts.vocab} 詞頭、${pushed.counts.examRecords} 筆模考）！`, 4000);
        return;
      }

      const remoteMeta = metaRes.meta;
      const remoteTime = new Date(remoteMeta.updatedAt).getTime();
      const lastSyncTime = local.lastSyncAt ? new Date(local.lastSyncAt).getTime() : 0;
      const remoteWordCount = (remoteMeta.counts && remoteMeta.counts.vocab) || 0;
      const remoteTimeText = window.ToeicCloud.formatTime(remoteMeta.updatedAt);
      const remoteDevice = remoteMeta.device || '其他裝置';

      // 狀況 2：這是一台剛開啟的空裝置（例如剛打開手機），雲端已經有資料 -> 直接下載
      if (local.vocabCount === 0 && remoteWordCount > 0) {
        const ok = confirm(
          `偵測到本機尚無單字，雲端已有最新資料：
` +
          `・來源裝置：${remoteDevice}
` +
          `・更新時間：${remoteTimeText}
` +
          `・單字詞頭：${remoteWordCount} 字

` +
          `要立即從雲端下載並還原到這台裝置嗎？`
        );
        if (!ok) return;
        setCloudButtonsBusy(true, '☁️ 下載中…');
        const pulled = await window.ToeicCloud.pullFromCloud();
        await refreshAllModulesAfterPull();
        window.ToeicUtils.toast(`☁️ 雲端下載完成：共 ${pulled.counts.vocab} 詞頭、${pulled.counts.examRecords} 筆模考！`, 4200);
        return;
      }

      const cloudChangedSinceLastSync = !lastSyncTime || remoteTime > lastSyncTime + 1000;
      const localChangedSinceLastSync = local.hasUnsyncedChanges;

      // 狀況 3：兩邊都沒變動
      if (!cloudChangedSinceLastSync && !localChangedSinceLastSync) {
        window.ToeicUtils.toast(`☁️ 本機與雲端已經是最新狀態（最後更新：${remoteTimeText}）`, 3200);
        return;
      }

      // 狀況 4：只有本機有新進度 -> 直接自動上傳
      if (localChangedSinceLastSync && !cloudChangedSinceLastSync) {
        setCloudButtonsBusy(true, '☁️ 上傳中…');
        const pushed = await window.ToeicCloud.pushToCloud();
        updateBackupReminderBanner();
        window.ToeicUtils.toast(`☁️ 已上傳最新進度至雲端（${pushed.counts.vocab} 詞頭、${pushed.counts.examRecords} 筆模考）！`, 4000);
        return;
      }

      // 狀況 5：只有雲端有較新進度 -> 確認後下載
      if (cloudChangedSinceLastSync && !localChangedSinceLastSync) {
        const ok = confirm(
          `發現雲端有較新的學習進度：
` +
          `・來源裝置：${remoteDevice}
` +
          `・雲端時間：${remoteTimeText}（${remoteWordCount} 詞頭）

` +
          `要立即從雲端下載更新這台裝置嗎？`
        );
        if (!ok) return;
        setCloudButtonsBusy(true, '☁️ 下載中…');
        const pulled = await window.ToeicCloud.pullFromCloud();
        await refreshAllModulesAfterPull();
        window.ToeicUtils.toast(`☁️ 已同步雲端最新進度（${pulled.counts.vocab} 詞頭）！`, 4000);
        return;
      }

      // 狀況 6：兩邊各自都有改動（衝突） -> 讓使用者明確選擇方向
      const localTimeText = window.ToeicCloud.formatTime(local.localModifiedAt);
      const choosePush = confirm(
        `本機與雲端兩邊都有新進度，請選擇要保留哪一邊：

` +
        `【本機】${localTimeText}（${local.vocabCount} 詞頭）
` +
        `【雲端】${remoteTimeText}（來自 ${remoteDevice}，${remoteWordCount} 詞頭）

` +
        `・按「確定」→ 用【本機】覆蓋雲端
` +
        `・按「取消」→ 下一步可選擇改用【雲端】覆蓋本機`
      );
      if (choosePush) {
        setCloudButtonsBusy(true, '☁️ 上傳中…');
        const pushed = await window.ToeicCloud.pushToCloud();
        updateBackupReminderBanner();
        window.ToeicUtils.toast(`☁️ 已用本機資料更新雲端（${pushed.counts.vocab} 詞頭）！`, 4000);
      } else {
        const choosePull = confirm(`改為從【雲端】下載（${remoteTimeText}，${remoteWordCount} 詞頭）覆蓋本機嗎？`);
        if (choosePull) {
          setCloudButtonsBusy(true, '☁️ 下載中…');
          const pulled = await window.ToeicCloud.pullFromCloud();
          await refreshAllModulesAfterPull();
          window.ToeicUtils.toast(`☁️ 已從雲端下載更新本機（${pulled.counts.vocab} 詞頭）！`, 4000);
        }
      }
    } catch (err) {
      alert('雲端同步失敗：' + err.message);
    } finally {
      setCloudButtonsBusy(false);
      renderCloudSyncUI();
      if ($('page-settings')?.classList.contains('active')) {
        renderSettingsPage();
      }
    }
  }

  async function handleForceCloudPush() {
    if (isCloudSyncing) return;
    if ($('page-settings')?.classList.contains('active')) saveCloudInputsToStorage();
    if (!window.ToeicCloud.isConfigured()) {
      alert('請先設定 Google Apps Script 同步網址（並確認已登入）。');
      return;
    }
    if (!confirm('確定要將目前這台裝置的資料「上傳並覆蓋雲端」嗎？')) return;

    flushStudySeconds();
    setCloudButtonsBusy(true, '☁️ 上傳中…');
    try {
      const pushed = await window.ToeicCloud.pushToCloud();
      updateBackupReminderBanner();
      window.ToeicUtils.toast(`⬆️ 上傳雲端成功（${pushed.counts.vocab} 詞頭、${pushed.counts.questionSets} 題庫、${pushed.counts.examRecords} 模考）！`, 4200);
    } catch (err) {
      alert('上傳雲端失敗：' + err.message);
    } finally {
      setCloudButtonsBusy(false);
      renderCloudSyncUI();
      if ($('page-settings')?.classList.contains('active')) renderSettingsPage();
    }
  }

  async function handleForceCloudPull() {
    if (isCloudSyncing) return;
    if ($('page-settings')?.classList.contains('active')) saveCloudInputsToStorage();
    if (!window.ToeicCloud.isConfigured()) {
      alert('請先設定 Google Apps Script 同步網址（並確認已登入）。');
      return;
    }
    if (!confirm('確定要「從雲端下載並覆蓋本機」的單字進度、題庫與模考紀錄嗎？')) return;

    setCloudButtonsBusy(true, '☁️ 下載中…');
    try {
      const pulled = await window.ToeicCloud.pullFromCloud();
      await refreshAllModulesAfterPull();
      window.ToeicUtils.toast(`⬇️ 從雲端下載完成（來自 ${pulled.device}：${pulled.counts.vocab} 詞頭、${pulled.counts.examRecords} 模考）！`, 4200);
    } catch (err) {
      alert('從雲端下載失敗：' + err.message);
    } finally {
      setCloudButtonsBusy(false);
      renderCloudSyncUI();
    }
  }

  /* =========================================================
   * 六、全域事件綁定
   * ========================================================= */

  function bindGlobalEvents() {
    // 頂部 7 大頁籤點擊
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.dataset.page));
    });

    // 供其他模組發送跳頁指令
    window.addEventListener('toeic:navigate', (e) => {
      if (e.detail && e.detail.page) navigateTo(e.detail.page);
    });

    // 首頁三大快速入口按鈕
    $('btn-check-update')?.addEventListener('click', () => checkForUpdate());
    $('btn-force-update')?.addEventListener('click', forceUpdate);
    $('btn-dash-go-flashcard')?.addEventListener('click', () => navigateTo('flashcard'));
    $('btn-dash-go-exam')?.addEventListener('click', () => navigateTo('exam'));
    $('btn-dash-go-placement')?.addEventListener('click', () => {
      navigateTo('vocab');
      window.ToeicVocab?.openPlacementPanel();
    });

    // 單字或模考資料異動時，同步更新儀表板、統計頁與設定試算
    const syncAnalytics = () => {
      window.ToeicStats?.renderAll();
      if ($('page-settings')?.classList.contains('active')) {
        renderSettingsPage();
      }
    };
    window.addEventListener('toeic:vocab-updated', () => {
      syncAnalytics();
      renderCloudSyncUI();
    });
    window.addEventListener('toeic:exam-updated', () => {
      syncAnalytics();
      renderCloudSyncUI();
    });
    window.addEventListener('toeic:local-modified', renderCloudSyncUI);

    // 雲端同步按鈕綁定（頂部快捷按鈕 ＋ 設定頁按鈕）
    $('btn-header-sync')?.addEventListener('click', handleSmartCloudSync);
    $('btn-cloud-smart-sync')?.addEventListener('click', () => {
      if ($('page-settings')?.classList.contains('active')) saveCloudInputsToStorage();
      handleSmartCloudSync();
    });
    $('btn-cloud-push')?.addEventListener('click', handleForceCloudPush);
    $('btn-cloud-pull')?.addEventListener('click', handleForceCloudPull);

    $('btn-cloud-save')?.addEventListener('click', () => {
      const cfg = saveCloudInputsToStorage();
      renderCloudSyncUI();
      if (!cfg.url) {
        window.ToeicUtils.toast('已儲存，請確認「同步網址」已填寫。');
      } else {
        window.ToeicUtils.toast('已儲存雲端同步設定！建議點「測試連線」確認。');
      }
    });

    $('btn-cloud-test')?.addEventListener('click', async () => {
      if (isCloudSyncing) return;
      saveCloudInputsToStorage();
      setCloudButtonsBusy(true, '測試中…');
      try {
        const res = await window.ToeicCloud.testConnection();
        const extra = res.hasFile && res.meta
          ? `（雲端已有備份：${window.ToeicCloud.formatTime(res.meta.updatedAt)}，${(res.meta.counts && res.meta.counts.vocab) || 0} 詞頭）`
          : '（雲端目前尚無備份檔，可點「上傳到雲端」建立第一份）';
        window.ToeicUtils.toast(`✅ 連線成功！${extra}`, 4800);
      } catch (err) {
        alert('測試連線失敗：' + err.message);
      } finally {
        setCloudButtonsBusy(false);
        renderCloudSyncUI();
      }
    });

    $('btn-cloud-copy-code')?.addEventListener('click', async () => {
      saveCloudInputsToStorage();
      try {
        const link = window.ToeicCloud.buildSetupLink();
        try {
          await navigator.clipboard.writeText(link);
          window.ToeicUtils.toast('已複製專屬設定連結！傳給使用者，對方點開確認一次就會自動存好同步網址（連結不含密碼與邀請碼）。', 5200);
        } catch (e) {
          prompt('請全選複製以下專屬設定連結：', link);
        }
      } catch (err) {
        alert(err.message);
      }
    });

    $('btn-cloud-paste-code')?.addEventListener('click', () => {
      const input = prompt('請貼上專屬設定連結，或結尾為 /exec 的 Apps Script 網址：');
      if (!input) return;
      try {
        window.ToeicCloud.importSetupText(input);
        renderCloudSyncUI();
        window.ToeicUtils.toast('✅ 已存好同步網址！現在可以點「☁️ 智慧一鍵同步」。', 4500);
      } catch (err) {
        alert('套用設定失敗：' + err.message);
      }
    });

    $('btn-cloud-logout')?.addEventListener('click', handleLogout);
    $('btn-cloud-switch')?.addEventListener('click', handleLogout);

    // 頂部備份提醒橫幅按鈕
    $('btn-banner-backup')?.addEventListener('click', handleExportBackup);
    $('btn-banner-dismiss')?.addEventListener('click', () => {
      window.ToeicDB.dismissBackupReminderToday();
      updateBackupReminderBanner();
    });

    // 設定頁：儲存設定
    $('btn-save-settings')?.addEventListener('click', async () => {
      const updated = window.ToeicDB.saveSettings({
        examDate: $('set-exam-date')?.value || window.ToeicUtils.addDays(window.ToeicUtils.todayStr(), 90),
        currentScore: Number($('set-current-score')?.value) || 450,
        targetScore: Number($('set-target-score')?.value) || 900,
        dailyMinutes: Math.max(15, Number($('set-daily-minutes')?.value) || 90),
        preferredAccent: $('set-accent')?.value || 'mix',
        ttsRate: Number($('set-tts-rate')?.value) || 1.0
      });

      // 同步閃卡頁的口音與語速下拉選單
      if ($('fc-accent-select')) $('fc-accent-select').value = updated.preferredAccent;
      if ($('fc-rate-select')) $('fc-rate-select').value = String(updated.ttsRate);

      await renderSettingsPage();
      await window.ToeicStats?.renderAll();
      window.ToeicUtils.toast('設定已儲存並重新計算每日新字與複習配額！');
    });

    // 設定頁：四國口音測試
    $('btn-test-voice')?.addEventListener('click', testFourAccents);

    // 設定頁：匯出／匯入／清除全部資料
    $('btn-export-backup')?.addEventListener('click', handleExportBackup);

    $('backup-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (!confirm('匯入備份將會覆蓋目前的單字進度、題庫與模考紀錄，確定要還原嗎？')) {
        e.target.value = '';
        return;
      }
      try {
        const text = await file.text();
        const res = await window.ToeicDB.importBackupJson(text);
        await window.ToeicVocab.refresh();
        await window.ToeicExam.refreshBank();
        await window.ToeicFlashcard.loadSession(false);
        await window.ToeicStats.renderAll();
        try { await window.ToeicSkimming?.refresh(); } catch (e) { console.error(e); }
        await renderSettingsPage();
        updateBackupReminderBanner();
        window.ToeicUtils.toast(
          `還原成功：${res.vocab} 詞頭、${res.questionSets} 題庫、${res.examRecords} 筆模考紀錄！`,
          4200
        );
      } catch (err) {
        alert('還原備份失敗：' + err.message);
      } finally {
        e.target.value = '';
      }
    });

    $('btn-reset-all')?.addEventListener('click', async () => {
      if (!confirm('警告：這會清除所有單字、題庫、模考紀錄與本機 MP3／圖片，且無法復原！確定要清除嗎？')) {
        return;
      }
      await window.ToeicDB.resetAllData();
      window.ToeicUtils.toast('已清除全部本機資料，正在重新載入…', 2000);
      setTimeout(() => window.location.reload(), 800);
    });
  }

  /* =========================================================
   * 六之二、帳號登入／註冊／登出（v7）
   * ========================================================= */

  let authMode = 'login';   // login | register
  let authRelogin = false;  // true＝登入過期，只能重新登入原帳號（不重新載入頁面）
  let authBusy = false;

  function showAuthError(message) {
    const box = $('auth-error');
    if (!box) return;
    box.textContent = message || '';
    box.classList.toggle('hidden', !message);
  }

  function setAuthMode(mode) {
    authMode = mode;
    const isReg = mode === 'register';
    $('auth-tab-login')?.classList.toggle('active', !isReg);
    $('auth-tab-register')?.classList.toggle('active', isReg);
    $('auth-password2-field')?.classList.toggle('hidden', !isReg);
    $('auth-invite-field')?.classList.toggle('hidden', !isReg);
    $('auth-password')?.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    if ($('auth-title')) $('auth-title').textContent = isReg ? '註冊新帳號' : '登入帳號';
    if ($('auth-submit')) $('auth-submit').textContent = isReg ? '註冊並登入' : '登入';
    showAuthError('');
    renderKnownUsers();
  }

  /** 登入畫面上方：這台裝置用過的帳號，點一下就帶入帳號欄（密碼仍需自己輸入） */
  function renderKnownUsers() {
    const box = $('auth-known-users');
    const list = $('auth-known-list');
    if (!box || !list) return;
    const users = window.ToeicAccount.getKnownUsers();
    const show = users.length > 0 && authMode === 'login' && !authRelogin;
    box.classList.toggle('hidden', !show);
    list.innerHTML = '';
    if (!show) return;

    users.forEach((name) => {
      const chip = document.createElement('span');
      chip.className = 'auth-chip';

      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'auth-chip-name';
      pick.textContent = name;
      pick.addEventListener('click', () => {
        if ($('auth-username')) $('auth-username').value = name;
        $('auth-password')?.focus();
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'auth-chip-del';
      del.textContent = '×';
      del.title = '從這台裝置的清單移除「' + name + '」（不會刪除帳號或進度）';
      del.setAttribute('aria-label', '移除 ' + name);
      del.addEventListener('click', () => {
        window.ToeicAccount.forgetUser(name);
        renderKnownUsers();
      });

      chip.appendChild(pick);
      chip.appendChild(del);
      list.appendChild(chip);
    });
  }

  function openAuthOverlay({ relogin = false } = {}) {
    authRelogin = relogin;
    $('auth-overlay')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    $('auth-tabs')?.classList.toggle('hidden', relogin);
    $('auth-expired-note')?.classList.toggle('hidden', !relogin);
    setAuthMode('login');

    const username = $('auth-username');
    if (username) {
      username.value = relogin ? window.ToeicAccount.getUsername() : '';
      username.readOnly = relogin;
    }
    if ($('auth-password')) $('auth-password').value = '';
    if ($('auth-password2')) $('auth-password2').value = '';
    if ($('auth-invite')) $('auth-invite').value = '';

    const url = window.ToeicAccount.getGasUrl();
    if ($('auth-gas-url')) $('auth-gas-url').value = url;
    if ($('auth-url-details')) $('auth-url-details').open = !url;

    setTimeout(() => (relogin ? $('auth-password') : $('auth-username'))?.focus(), 50);
  }

  function closeAuthOverlay() {
    $('auth-overlay')?.classList.add('hidden');
    document.body.style.overflow = '';
  }

  /** 舊版（沒有帳號時期）留在這台裝置的進度：詢問要不要歸給剛登入的帳號 */
  function offerLegacyClaim(username) {
    if (!window.ToeicAccount.hasUnclaimedLegacyData()) return;
    const ok = confirm(
      `這台裝置留有升級帳號功能之前的舊學習進度。\n\n` +
      `要把這些進度歸給帳號「${username}」嗎？\n\n` +
      `按「確定」＝歸給 ${username}\n` +
      `按「取消」＝${username} 從空白開始，舊進度原封不動保留，之後其他帳號登入時會再詢問。`
    );
    if (ok) window.ToeicAccount.claimLegacyData(username);
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    if (authBusy) return;

    const isReg = authMode === 'register' && !authRelogin;
    const username = ($('auth-username')?.value || '').trim().toLowerCase();
    const password = $('auth-password')?.value || '';

    // 同步網址：有填就先驗證並儲存
    const urlInput = ($('auth-gas-url')?.value || '').trim();
    if (urlInput) {
      if (!window.ToeicAccount.isValidGasUrl(urlInput)) {
        if ($('auth-url-details')) $('auth-url-details').open = true;
        showAuthError('同步網址格式不正確：必須是結尾為 /exec 的 Apps Script 網頁應用程式網址。');
        return;
      }
      window.ToeicAccount.setGasUrl(urlInput);
    }
    if (!window.ToeicAccount.getGasUrl()) {
      if ($('auth-url-details')) $('auth-url-details').open = true;
      showAuthError('請先填入同步網址（或點管理者給你的專屬設定連結）。');
      return;
    }

    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      showAuthError('帳號只能用 3–20 個英文小寫、數字或底線。');
      return;
    }
    if (password.length < 8) {
      showAuthError('密碼至少需要 8 個字元。');
      return;
    }

    let invite = '';
    if (isReg) {
      if (password !== ($('auth-password2')?.value || '')) {
        showAuthError('兩次輸入的密碼不一致。');
        return;
      }
      invite = ($('auth-invite')?.value || '').trim();
      if (!invite) {
        showAuthError('請輸入邀請碼。');
        return;
      }
    }

    authBusy = true;
    const submitBtn = $('auth-submit');
    const originalLabel = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = isReg ? '註冊中…' : '登入中…';
    }
    showAuthError('');

    try {
      const res = isReg
        ? await window.ToeicCloud.register(username, password, invite)
        : await window.ToeicCloud.login(username, password);

      window.ToeicAccount.setSession(res.username, res.token);
      window.ToeicAccount.rememberUser(res.username);

      if (authRelogin) {
        // 登入過期的情況：同一個帳號，本機資料不變，不必重新載入
        closeAuthOverlay();
        renderAccountUI();
        renderCloudSyncUI();
        window.ToeicUtils.toast('已重新登入，可以繼續同步。', 3000);
        return;
      }

      offerLegacyClaim(res.username);
      window.location.reload();
    } catch (err) {
      showAuthError(err.message || '登入失敗，請稍後再試。');
    } finally {
      authBusy = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
      }
    }
  }

  function renderAccountUI() {
    const user = window.ToeicAccount.getUsername();
    const pill = $('btn-header-account');
    if (pill) {
      pill.classList.toggle('hidden', !user);
      pill.textContent = '👤 ' + user;
    }
    const nameEl = $('cloud-account-name');
    if (nameEl) nameEl.textContent = user || '（未登入）';
  }

  async function handleLogout() {
    const user = window.ToeicAccount.getUsername();
    if (!user) return;

    const dirty = window.ToeicCloud.isConfigured() && window.ToeicCloud.hasUnsyncedChanges();
    const message =
      `要登出帳號「${user}」嗎？\n\n本機的學習進度會保留，下次登入同一個帳號就能繼續。` +
      (dirty ? '\n\n⚠️ 目前有尚未上傳到雲端的新進度，建議先取消，按「智慧一鍵同步」再登出。' : '');
    if (!confirm(message)) return;

    flushStudySeconds();
    await window.ToeicCloud.logoutRemote();
    window.ToeicAccount.clearSession();
    window.location.reload();
  }

  function bindAuthEvents() {
    $('auth-form')?.addEventListener('submit', handleAuthSubmit);
    $('auth-tab-login')?.addEventListener('click', () => setAuthMode('login'));
    $('auth-tab-register')?.addEventListener('click', () => setAuthMode('register'));
    $('btn-header-account')?.addEventListener('click', handleLogout);

    // 雲端回報登入憑證過期：跳出重新登入視窗（本機資料不動）
    window.addEventListener('toeic:auth-expired', () => {
      if (window.ToeicAccount.getSession() && $('auth-overlay')?.classList.contains('hidden')) {
        openAuthOverlay({ relogin: true });
      }
    });
  }

  /* =========================================================
   * 七、應用程式主啟動流程
   * ========================================================= */

  async function bootstrap() {
    registerServiceWorker();
    bindAuthEvents();

    // 點「專屬設定連結」進來時：先問過使用者才套用同步網址
    // （避免有人用惡意連結把你的密碼導向別人的伺服器）
    const pendingUrl = window.ToeicAccount.takePendingSetupUrl();
    if (pendingUrl && pendingUrl !== window.ToeicAccount.getGasUrl()) {
      const shown = pendingUrl.length > 70
        ? pendingUrl.slice(0, 42) + ' … ' + pendingUrl.slice(-22)
        : pendingUrl;
      const accept = confirm(
        `這個連結想把「雲端同步網址」設定為：\n\n${shown}\n\n` +
        `登入時你的密碼會送到這個網址，請只接受你信任的人傳給你的連結。\n\n要套用嗎？`
      );
      if (accept) window.ToeicAccount.setGasUrl(pendingUrl);
    }

    // 尚未登入：只顯示登入／註冊視窗，登入成功後會重新載入並進入自己的資料
    if (!window.ToeicAccount.getSession()) {
      openAuthOverlay();
      return;
    }
    renderAccountUI();
    window.ToeicAccount.rememberUser(window.ToeicAccount.getUsername());

    try {
      await window.ToeicDB.init();
      window.ToeicTTS.init();
      window.ToeicTTS.onStatusChange(renderTtsStatusUI);

      // 依序啟動各功能模組
      await window.ToeicVocab.init();
      await window.ToeicFlashcard.init();
      await window.ToeicExam.init();
      await window.ToeicStats.init();
      try { await window.ToeicSkimming?.init(); } catch (e) { console.error('略讀模組啟動失敗：', e); }
      try { await window.ToeicDictation?.init(); } catch (e) { console.error('聽寫模組啟動失敗：', e); }
      try { await window.ToeicPlacement?.init(); } catch (e) { console.error('程度定位模組啟動失敗：', e); }

      bindGlobalEvents();
      await renderSettingsPage();
      updateBackupReminderBanner();
      startAutoStudyTimer();
      // 開啟 App 幾秒後在背景檢查一次是否有新版本，有的話跳出提醒
      setTimeout(() => { if (navigator.onLine) checkForUpdate({ silent: true }); }, 4000);
    } catch (err) {
      console.error('應用程式初始化失敗：', err);
      alert('程式初始化失敗，請確認所有檔案（db.js, vocab.js, flashcard.js, exam.js, stats.js, app.js）都已正確存入同一個資料夾。錯誤訊息：' + err.message);
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
