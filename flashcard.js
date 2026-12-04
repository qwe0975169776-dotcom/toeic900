/* =========================================================
 * flashcard.js — SM-2 間隔重複閃卡記憶與四國口音朗讀模組
 * ---------------------------------------------------------
 * 用途說明：
 * 1. 實作 SM-2 間隔重複演算法（1 忘記 / 2 模糊 / 3 記得 / 4 很熟），
 *    自動計算下次複習日（nextReviewDate）、易度係數（easeFactor）、
 *    首次學習日（firstStudiedAt）、複習次數、錯誤次數與熟記所需天數。
 * 2. 支援五種練習模式：今日排程（到期複習＋不超量核心新字）、只看複習、
 *    只背新字、最常忘記 Top 20 特訓、只看多益特殊義單字。
 * 3. 翻面顯示多益核心義、多益特殊義醒目標記、雙語例句、搭配詞，以及
 *    歸併於同詞頭背面的常考衍生字（不另外佔卡片數）。
 * 4. 整合 ToeicTTS：優先使用 Edge Natural 連網語音，可切換美／英／澳／加
 *    或考場 50/50 隨機口音；偵測到離線時顯示「目前為離線語音」提示。
 * 5. 提供鍵盤快捷鍵：空白鍵翻面、數字 1~4 評分、R 朗讀單字、E 朗讀例句。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  /* =========================================================
   * 一、模組內部狀態
   * ========================================================= */
  let queue = [];            // 本次閃卡待練清單
  let currentIndex = 0;      // 目前顯示到第幾張
  let completedCount = 0;    // 本次已評分張數（進度顯示用）
  let initialTotal = 0;      // 本次初始總張數
  let isFlipped = false;     // 目前卡片是否已翻面
  let currentCardAccent = 'en-US'; // 本張卡片實際抽到的口音（確保唸單字與唸例句同口音）
  const sessionSeenNewIds = new Set(); // 避免同一張新字因「忘記」重排而重複計算今日新字數

  /* =========================================================
   * 二、DOM 快速存取與工具
   * ========================================================= */
  const $ = (id) => document.getElementById(id);

  function isFlashcardPageActive() {
    const page = $('page-flashcard');
    return !!(page && page.classList.contains('active'));
  }

  /**
   * 更新閃卡頁面的語音離線／連線提示框
   */
  function updateTtsNotice(status) {
    const notice = $('fc-tts-notice');
    if (!notice) return;
    if (!status.isOnlineNatural && status.noticeText) {
      notice.textContent = status.noticeText;
      notice.classList.remove('hidden');
    } else {
      notice.classList.add('hidden');
      notice.textContent = '';
    }
  }

  /* =========================================================
   * 三、SM-2 間隔重複演算法核心
   * ========================================================= */

  /**
   * 依使用者評分更新單字記憶參數（回傳更新後的單字物件與狀態變化）
   * quality：1=忘記、2=模糊、3=記得、4=很熟
   */
  function applySm2Rating(wordObj, quality) {
    const today = window.ToeicUtils.todayStr();
    const wasNew = wordObj.status === 'new';
    const wasMastered = wordObj.status === 'mastered';

    // 記錄首次學習日期
    if (!wordObj.firstStudiedAt) {
      wordObj.firstStudiedAt = today;
    }

    wordObj.reviewCount = (wordObj.reviewCount || 0) + 1;

    // 讀取舊的 SM-2 數值
    let ef = Number(wordObj.easeFactor) || 2.5;
    let reps = Number(wordObj.repetitions) || 0;
    let interval = Number(wordObj.interval) || 0;

    if (quality === 1) {
      // 【1 忘記】：重置連續答對次數、累加錯誤數、明天再複習（且本次會重排再練一次）
      wordObj.errorCount = (wordObj.errorCount || 0) + 1;
      reps = 0;
      interval = 1;
      ef = Math.max(1.3, ef - 0.2);
      wordObj.status = 'learning';
    } else if (quality === 2) {
      // 【2 模糊】：短間隔複習、微幅調降易度係數
      reps = Math.max(1, reps);
      interval = interval <= 1 ? 1 : Math.max(2, Math.round(interval * 1.2));
      ef = Math.max(1.3, ef - 0.14);
      wordObj.status = 'learning';
    } else if (quality === 3) {
      // 【3 記得】：標準 SM-2 成長曲線（1 天 -> 6 天 -> 乘以 EF）
      reps += 1;
      if (reps === 1) interval = 1;
      else if (reps === 2) interval = 6;
      else interval = Math.round(interval * ef);
      ef = Math.max(1.3, ef + 0.02);
      // 間隔達到 21 天以上自動晉升為「已熟記」
      wordObj.status = interval >= 21 ? 'mastered' : 'learning';
    } else if (quality === 4) {
      // 【4 很熟】：直接標記熟記並大幅拉長間隔
      reps += 1;
      interval = Math.max(21, interval > 0 ? Math.round(interval * ef * 1.3) : 21);
      ef = Math.min(3.0, ef + 0.15);
      wordObj.status = 'mastered';
    }

    wordObj.easeFactor = Number(ef.toFixed(2));
    wordObj.repetitions = reps;
    wordObj.interval = interval;
    wordObj.nextReviewDate = window.ToeicUtils.addDays(today, interval);

    // 若本次首度晉升為「已熟記」，計算「熟記所需天數」
    let newlyMastered = false;
    if (!wasMastered && wordObj.status === 'mastered') {
      wordObj.masteredAt = today;
      wordObj.daysToMaster = Math.max(0, window.ToeicUtils.daysBetween(wordObj.firstStudiedAt, today));
      newlyMastered = true;
    }

    return {
      wordObj,
      wasNew,
      newlyMastered
    };
  }

  /* =========================================================
   * 四、建立各練習模式的卡片排程
   * ========================================================= */

  async function buildQueueForMode(mode) {
    const allVocab = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
    const settings = window.ToeicDB.getSettings();
    const todayLog = window.ToeicDB.getTodayLog();
    const today = window.ToeicUtils.todayStr();

    const headwords = allVocab.filter((w) => w.layer !== 'derived');
    const dueReviews = headwords
      .filter((w) => w.status !== 'new' && w.nextReviewDate && w.nextReviewDate <= today)
      .sort((a, b) => (a.nextReviewDate || '').localeCompare(b.nextReviewDate || ''));

    const priorityNew = window.ToeicVocab.getPriorityNewWords(headwords);

    if (mode === 'review') {
      return dueReviews;
    }

    if (mode === 'new') {
      // 主動選「只背新字」時，依每日時間上限或每輪最多 25 字切批
      const plan = window.ToeicVocab.calculateDailyPlan(headwords, settings, todayLog);
      const batchLimit = Math.max(10, Math.min(25, plan.maxNewByTime || 20));
      return priorityNew.slice(0, batchLimit);
    }

    if (mode === 'weak') {
      // 最常忘記 Top 20 單字特訓
      return headwords
        .filter((w) => (w.errorCount || 0) > 0)
        .sort((a, b) => (b.errorCount || 0) - (a.errorCount || 0))
        .slice(0, 20);
    }

    if (mode === 'special') {
      // 多益特殊義單字（未熟記優先）
      return headwords
        .filter((w) => !!w.toeicFlag)
        .sort((a, b) => {
          const order = { new: 0, learning: 1, mastered: 2 };
          return (order[a.status] ?? 1) - (order[b.status] ?? 1);
        });
    }

    // 預設 mode === 'today'：到期複習優先 ＋ 剩餘今日新字配額（嚴格不超過時間上限）
    const plan = window.ToeicVocab.calculateDailyPlan(headwords, settings, todayLog);
    const remainingNewQuota = Math.max(0, plan.recommendedNewToday - (todayLog.newLearned || 0));
    const todayNewSlice = priorityNew.slice(0, remainingNewQuota);

    return [...dueReviews, ...todayNewSlice];
  }

  /* =========================================================
   * 五、渲染目前閃卡與互動操作
   * ========================================================= */

  async function loadSession(autoSpeak = false) {
    window.ToeicTTS.stop();
    const mode = $('fc-mode-select')?.value || 'today';
    queue = await buildQueueForMode(mode);
    currentIndex = 0;
    completedCount = 0;
    initialTotal = queue.length;
    sessionSeenNewIds.clear();
    isFlipped = false;

    renderCurrentCard(autoSpeak);
  }

  function renderCurrentCard(autoSpeak = false) {
    const stage = $('fc-stage');
    const emptyState = $('fc-empty-state');
    const emptyMsg = $('fc-empty-msg');
    const progressEl = $('fc-session-progress');

    if (progressEl) {
      progressEl.textContent = initialTotal > 0
        ? `${Math.min(completedCount, initialTotal)} / ${initialTotal}`
        : '0 / 0';
    }

    // 全部背完或無單字
    if (!queue.length || currentIndex >= queue.length) {
      stage?.classList.add('hidden');
      emptyState?.classList.remove('hidden');

      const allCached = window.ToeicVocab.getAllCached();
      if (emptyMsg) {
        if (allCached.length === 0) {
          emptyMsg.textContent = '單字庫還在載入中。第一次開啟需要連上網路，請稍候或重新整理頁面。';
        } else if (initialTotal > 0) {
          emptyMsg.textContent = `太棒了！你已經完成本輪全部 ${initialTotal} 張閃卡。可以切換其他練習範圍，或前往模擬考練習聽力。`;
        } else {
          emptyMsg.textContent = '目前這個範圍沒有待練卡片（今日排程已完成，或此條件下無符合單字）。可從上方下拉選單切換練習範圍。';
        }
      }
      return;
    }

    stage?.classList.remove('hidden');
    emptyState?.classList.add('hidden');

    const card = queue[currentIndex];
    isFlipped = false;

    // 決定這張卡本次使用的口音（若選四國隨機，抽定後本卡單字與例句統一使用該口音）
    const prefAccent = $('fc-accent-select')?.value || 'mix';
    currentCardAccent = window.ToeicTTS.pickExamAccent(prefAccent);

    // 卡片正面資料
    const layerBadge = $('fc-layer-badge');
    if (layerBadge) {
      layerBadge.textContent = card.layer === 'core' ? '核心層' : '補充層';
      layerBadge.className = `badge ${card.layer === 'core' ? 'badge-core' : 'badge-extra'}`;
    }

    const rankBadge = $('fc-rank-badge');
    if (rankBadge) {
      rankBadge.textContent = card.rank ? `Rank #${card.rank}` : '自訂字彙';
    }

    const accentBadge = $('fc-accent-badge');
    if (accentBadge) {
      accentBadge.textContent = window.ToeicTTS.accentLabel(currentCardAccent);
    }

    $('fc-word').textContent = card.word;
    $('fc-pos').textContent = [card.pos, (Number(card.rank) > 1000 || card.layer !== 'core') ? card.category : ''].filter(Boolean).join(' · ');

    // 卡片背面資料（翻面前先隱藏）
    $('fc-back')?.classList.add('hidden');
    $('fc-btn-flip')?.classList.remove('hidden');
    $('fc-rating-group')?.classList.add('hidden');

    // 多益特殊義提示條
    const flagBanner = $('fc-toeic-flag-banner');
    if (flagBanner) {
      flagBanner.classList.toggle('hidden', !card.toeicFlag);
    }

    $('fc-toeic-meaning').textContent = card.toeicMeaning || card.zh || '（尚未填寫多益中文意思，可用 AI 提示詞補齊）';
    const zhEl = $('fc-zh');
    if (zhEl) {
      if (card.zh && card.zh !== card.toeicMeaning) {
        zhEl.textContent = `日常意思：${card.zh}`;
        zhEl.classList.remove('hidden');
      } else {
        zhEl.textContent = '';
        zhEl.classList.add('hidden');
      }
    }

    $('fc-example').textContent = card.example || '（尚未補充例句）';
    $('fc-example-zh').textContent = card.exampleZh || '';
    $('fc-collocation').textContent = card.collocation || '（尚無搭配詞）';

    // 附屬衍生字清單（併入詞頭背面，不重複計算卡片數）
    const derivedBox = $('fc-derived-box');
    const derivedList = $('fc-derived-list');
    const derivedWords = Array.isArray(card.derivedWords) ? card.derivedWords : [];

    if (derivedBox && derivedList) {
      if (derivedWords.length > 0) {
        derivedBox.classList.remove('hidden');
        derivedList.innerHTML = derivedWords.map((d) => `
          <li>
            <strong>${window.ToeicUtils.escapeHtml(d.word)}</strong>
            <span class="muted">${window.ToeicUtils.escapeHtml(d.pos || '')}</span>
            — ${window.ToeicUtils.escapeHtml(d.toeicMeaning || d.zh || '')}
            ${d.collocation ? `<span class="muted">（${window.ToeicUtils.escapeHtml(d.collocation)}）</span>` : ''}
            <button type="button" class="btn btn-sm btn-ghost btn-speak-derived" data-word="${window.ToeicUtils.escapeHtml(d.word)}" title="朗讀衍生字">🔊</button>
          </li>
        `).join('');
      } else {
        derivedBox.classList.add('hidden');
        derivedList.innerHTML = '';
      }
    }

    // 來源與個人記憶歷程資訊
    $('fc-source').textContent = `來源：${card.source || 'NGSL 1.2 / TSL 1.2'}`;
    const daysText = card.daysToMaster !== null && card.daysToMaster !== undefined
      ? ` · 熟記耗時 ${card.daysToMaster} 天`
      : '';
    $('fc-meta-stats').textContent =
      `複習 ${card.reviewCount || 0} 次 · 錯誤 ${card.errorCount || 0} 次 · 首學日 ${card.firstStudiedAt || '今天'}${daysText}`;

    // 若使用者正停留在閃卡頁，切到新卡時自動朗讀單字強化聽覺連結
    if (autoSpeak && isFlashcardPageActive()) {
      speakCurrentWord();
    }
  }

  /**
   * 翻面顯示答案與 SM-2 四段按鈕
   */
  function flipCard() {
    if (!queue.length || currentIndex >= queue.length || isFlipped) return;
    isFlipped = true;
    $('fc-back')?.classList.remove('hidden');
    $('fc-btn-flip')?.classList.add('hidden');
    $('fc-rating-group')?.classList.remove('hidden');
  }

  /**
   * 朗讀目前單字或例句
   */
  function speakCurrentWord() {
    const card = queue[currentIndex];
    if (!card) return;
    const rate = Number($('fc-rate-select')?.value) || 1.0;
    window.ToeicTTS.speak(card.word, { accent: currentCardAccent, rate });
  }

  function speakCurrentExample() {
    const card = queue[currentIndex];
    if (!card || !card.example) return;
    const rate = Number($('fc-rate-select')?.value) || 1.0;
    window.ToeicTTS.speak(card.example, { accent: currentCardAccent, rate });
  }

  /**
   * 處理 SM-2 四段評分並寫入 IndexedDB
   */
  async function handleRating(quality) {
    if (!queue.length || currentIndex >= queue.length) return;
    window.ToeicTTS.unlock();
    window.ToeicTTS.stop();

    const card = queue[currentIndex];
    const isRequeuedCard = !!card._requeued;
    delete card._requeued;

    const { wordObj, wasNew, newlyMastered } = applySm2Rating(card, quality);

    // 寫入 IndexedDB
    await window.ToeicDB.put(window.ToeicDB.STORES.VOCAB, wordObj);

    // 累加今日學習日誌（同一輪重考的新字只計一次新字數）
    const logDelta = { reviewed: 0, newLearned: 0, masteredCount: 0 };
    if (wasNew && !sessionSeenNewIds.has(wordObj.id)) {
      sessionSeenNewIds.add(wordObj.id);
      logDelta.newLearned = 1;
    } else if (!wasNew) {
      logDelta.reviewed = 1;
    }
    if (newlyMastered) {
      logDelta.masteredCount = 1;
    }
    window.ToeicDB.incrementTodayLog(logDelta);

    // 若評為「1 忘記」，在同一輪 3 張卡後重新插入再練一次
    if (quality === 1) {
      const insertPos = Math.min(queue.length, currentIndex + 4);
      queue.splice(insertPos, 0, Object.assign({}, wordObj, { _requeued: true }));
      window.ToeicUtils.toast(`「${wordObj.word}」已加入稍後重考，加深記憶！`, 1800);
    } else if (!isRequeuedCard) {
      completedCount++;
    }

    currentIndex++;

    // 通知單字庫、首頁與統計頁同步更新
    await window.ToeicVocab.refresh();
    window.dispatchEvent(new CustomEvent('toeic:vocab-updated'));

    renderCurrentCard(true);
  }

  /* =========================================================
   * 六、公開給外部頁面的快速切換入口（例如從統計頁練 Top 20）
   * ========================================================= */

  async function openWithMode(mode = 'today') {
    const sel = $('fc-mode-select');
    if (sel) sel.value = mode;
    await loadSession(true);
  }

  /* =========================================================
   * 七、事件綁定與鍵盤快捷鍵
   * ========================================================= */

  function bindEvents() {
    // 同步使用者預設口音與語速
    const settings = window.ToeicDB.getSettings();
    if ($('fc-accent-select')) $('fc-accent-select').value = settings.preferredAccent || 'mix';
    if ($('fc-rate-select')) $('fc-rate-select').value = String(settings.ttsRate || 1);

    // 監聽語音連網／離線狀態
    window.ToeicTTS.onStatusChange(updateTtsNotice);

    // 切換練習範圍時重新排程
    $('fc-mode-select')?.addEventListener('change', () => loadSession(true));

    // 切換口音時同步更新本張卡口音並試聽
    $('fc-accent-select')?.addEventListener('change', () => {
      const val = $('fc-accent-select').value;
      window.ToeicDB.saveSettings({ preferredAccent: val });
      currentCardAccent = window.ToeicTTS.pickExamAccent(val);
      const accentBadge = $('fc-accent-badge');
      if (accentBadge) accentBadge.textContent = window.ToeicTTS.accentLabel(currentCardAccent);
      speakCurrentWord();
    });

    // 切換語速時儲存設定
    $('fc-rate-select')?.addEventListener('change', () => {
      window.ToeicDB.saveSettings({ ttsRate: Number($('fc-rate-select').value) || 1 });
    });

    // 朗讀單字／例句／衍生字按鈕
    $('fc-play-word-btn')?.addEventListener('click', speakCurrentWord);
    $('fc-play-example-btn')?.addEventListener('click', speakCurrentExample);

    $('fc-derived-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-speak-derived');
      if (!btn) return;
      const rate = Number($('fc-rate-select')?.value) || 1.0;
      window.ToeicTTS.speak(btn.dataset.word, { accent: currentCardAccent, rate });
    });

    // 翻面按鈕與四段 SM-2 評分按鈕
    $('fc-btn-flip')?.addEventListener('click', flipCard);

    document.querySelectorAll('#fc-rating-group .rating-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const quality = Number(btn.dataset.quality);
        if (quality >= 1 && quality <= 4) {
          handleRating(quality);
        }
      });
    });

    // 空狀態按鈕：跳轉單字庫
    $('fc-btn-goto-vocab')?.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('toeic:navigate', { detail: { page: 'vocab' } }));
    });

    // 鍵盤快捷鍵（僅在閃卡頁且未聚焦輸入框時生效）
    document.addEventListener('keydown', (e) => {
      if (!isFlashcardPageActive()) return;
      const tag = (e.target && e.target.tagName) || '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;

      if (e.code === 'Space') {
        if (!isFlipped && queue.length && currentIndex < queue.length) {
          e.preventDefault();
          flipCard();
        }
      } else if (isFlipped && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        handleRating(Number(e.key));
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        speakCurrentWord();
      } else if ((e.key === 'e' || e.key === 'E') && isFlipped) {
        e.preventDefault();
        speakCurrentExample();
      }
    });
  }

  async function init() {
    bindEvents();
    await loadSession(false);
  }

  // 掛載全域模組
  window.ToeicFlashcard = {
    init,
    loadSession,
    openWithMode
  };
})();