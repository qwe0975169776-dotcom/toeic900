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
   * 二、分頁導覽控制
   * ========================================================= */

  function navigateTo(pageName) {
    // 離開目前頁面時停止單字朗讀（模擬考中不強行中斷，除非使用者手動停止）
    const activePage = document.querySelector('.page.active')?.id || '';
    if (activePage === 'page-flashcard' && pageName !== 'flashcard') {
      window.ToeicTTS.stop();
    }

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === pageName);
    });

    document.querySelectorAll('.page').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `page-${pageName}`);
    });

    // 切換到特定分頁時刷新最新數據
    if (pageName === 'dashboard' || pageName === 'stats' || pageName === 'skimming') {
      window.ToeicStats?.renderAll();
    } else if (pageName === 'settings') {
      renderSettingsPage();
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
    window.addEventListener('toeic:vocab-updated', syncAnalytics);
    window.addEventListener('toeic:exam-updated', syncAnalytics);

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
   * 七、應用程式主啟動流程
   * ========================================================= */

  async function bootstrap() {
    registerServiceWorker();

    try {
      await window.ToeicDB.init();
      window.ToeicTTS.init();
      window.ToeicTTS.onStatusChange(renderTtsStatusUI);

      // 依序啟動各功能模組
      await window.ToeicVocab.init();
      await window.ToeicFlashcard.init();
      await window.ToeicExam.init();
      await window.ToeicStats.init();

      bindGlobalEvents();
      await renderSettingsPage();
      updateBackupReminderBanner();
      startAutoStudyTimer();
    } catch (err) {
      console.error('應用程式初始化失敗：', err);
      alert('程式初始化失敗，請確認所有檔案（db.js, vocab.js, flashcard.js, exam.js, stats.js, app.js）都已正確存入同一個資料夾。錯誤訊息：' + err.message);
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
