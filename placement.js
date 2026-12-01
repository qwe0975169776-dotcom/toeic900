/* =========================================================
 * placement.js — 程度定位測驗＋新手引導
 * ---------------------------------------------------------
 * 1. 新帳號第一次進來：依序設定「考試日期」「目標分數」，再選擇做程度定位或先略過。
 * 2. 程度定位：28 題（4 個難度級各 7 題）、限時 15 分鐘，只測閱讀與文法（沒有聽力）。
 * 3. 計分：各難度級答對率先扣掉猜對的部分，再換算成估計分數，誤差約 ±100 分。
 * 4. 結果可以：把「目前分數」寫入設定；依程度把前面的基礎單字標成「已略過」
 *    （沿用單字庫既有的 skippedByPlacement 機制，不刪除，可隨時還原）。
 * 5. 題庫為 questionsets/placement.json（內建，不存進 IndexedDB）；
 *    結果與「已完成引導」旗標存在 settings，跟著雲端同步。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const DATA_URL = './questionsets/placement.json';
  const TIME_LIMIT_SEC = 15 * 60;
  const LEVELS = [400, 600, 750, 850];

  const st = {
    groups: null,
    loadError: '',
    run: null,
    timerId: null,
    el: null
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => window.ToeicUtils.escapeHtml(String(s == null ? '' : s));

  /* ---------- 資料 ---------- */
  function validGroup(g) {
    return (
      g &&
      LEVELS.includes(Number(g.level)) &&
      Array.isArray(g.questions) &&
      g.questions.length > 0 &&
      g.questions.every((q) => Array.isArray(q.options) && q.options.length === 4 && 'ABCD'.includes(q.answer))
    );
  }

  async function loadData() {
    if (st.groups) return true;
    try {
      const res = await fetch(DATA_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const list = (Array.isArray(data) ? data : data.groups || []).filter(validGroup);
      if (!list.length) throw new Error('題庫檔裡沒有可用的題目');
      st.groups = list;
      st.loadError = '';
      return true;
    } catch (err) {
      st.loadError = err && err.message ? err.message : String(err);
      return false;
    }
  }

  /* ---------- 計分（可單獨測試） ---------- */
  function scoreRun(groups, answers) {
    // answers: Map "gi-qi" → 'A'..'D'
    const per = {};
    LEVELS.forEach((l) => (per[l] = { right: 0, total: 0 }));
    groups.forEach((g, gi) => {
      g.questions.forEach((q, qi) => {
        const p = per[Number(g.level)];
        p.total += 1;
        if (answers.get(gi + '-' + qi) === q.answer) p.right += 1;
      });
    });
    let sum = 0;
    LEVELS.forEach((l) => {
      const p = per[l];
      p.acc = p.total ? p.right / p.total : 0;
      p.corr = Math.max(0, (p.acc - 0.25) / 0.75); // 扣掉亂猜會猜對的 25%
      sum += p.corr;
    });
    const estimate = Math.round((300 + 150 * sum) / 5) * 5;
    return { per, estimate, low: Math.max(250, estimate - 100), high: Math.min(990, estimate + 100) };
  }

  /** 依估計分數建議略過的單字範圍（rank 以內） */
  function suggestSkipRank(estimate) {
    if (estimate < 500) return 0;
    if (estimate < 650) return 1000;
    if (estimate < 800) return 1800;
    return 2400;
  }

  /* ---------- 單字略過 ---------- */
  async function applySkip(maxRank) {
    if (!maxRank) return 0;
    const today = window.ToeicUtils.todayStr();
    const all = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
    const batch = [];
    all.forEach((w) => {
      if (w.layer === 'core' && (Number(w.rank) || 9999) <= maxRank && w.status === 'new') {
        w.status = 'mastered';
        w.skippedByPlacement = true;
        w.firstStudiedAt = w.firstStudiedAt || today;
        w.masteredAt = today;
        w.daysToMaster = 0;
        w.interval = 60;
        w.nextReviewDate = window.ToeicUtils.addDays(today, 60);
        batch.push(w);
      }
    });
    if (batch.length) {
      await window.ToeicDB.bulkPut(window.ToeicDB.STORES.VOCAB, batch);
      try {
        await window.ToeicVocab.refresh();
      } catch (e) {
        console.error(e);
      }
    }
    return batch.length;
  }

  /* ---------- 畫面骨架 ---------- */
  function ensureOverlay() {
    if (st.el) return st.el;
    const d = document.createElement('div');
    d.id = 'pl-overlay';
    d.className = 'auth-overlay pl-overlay';
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.addEventListener('click', onClick);
    d.addEventListener('change', onChange);
    document.body.appendChild(d);
    st.el = d;
    return d;
  }

  function show(html) {
    const o = ensureOverlay();
    o.innerHTML = `<div class="auth-card pl-card">${html}</div>`;
    o.classList.remove('hidden');
    o.scrollTop = 0;
  }

  function close() {
    stopTimer();
    if (st.el) st.el.classList.add('hidden');
    st.run = null;
    refreshOutside();
  }

  function refreshOutside() {
    try {
      window.ToeicStats?.renderAll();
    } catch (e) {
      console.error(e);
    }
    const s = window.ToeicDB.getSettings();
    if ($('set-exam-date')) $('set-exam-date').value = s.examDate || '';
    if ($('set-current-score')) $('set-current-score').value = s.currentScore || 450;
    if ($('set-target-score')) $('set-target-score').value = s.targetScore || 900;
    renderLastResult();
  }

  function renderLastResult() {
    const el = $('pl-last-result');
    if (!el) return;
    const r = window.ToeicDB.getSettings().placementResult;
    el.textContent = r ? `上次定位：約 ${r.estimate} 分（${r.date}）` : '還沒做過程度定位';
  }

  /* ---------- 步驟 1：設定日期與目標 ---------- */
  function renderSetup(withTest) {
    const s = window.ToeicDB.getSettings();
    st.afterSetup = withTest;
    const opts = [600, 700, 750, 800, 850, 900, 950]
      .map((v) => `<option value="${v}" ${Number(s.targetScore) === v ? 'selected' : ''}>${v} 分</option>`)
      .join('');
    show(`
      <h2>歡迎！先設定你的衝刺計畫</h2>
      <p class="muted">這兩個設定會用來計算倒數天數和每天要背幾個新字，之後都能在「設定與備份」修改。</p>
      <label class="field">考試日期
        <input id="pl-date" type="date" class="input" value="${esc(s.examDate || '')}">
      </label>
      <label class="field">目標多益分數
        <select id="pl-target" class="input">${opts}</select>
      </label>
      <div id="pl-setup-err" class="alert alert-warn hidden"></div>
      <div class="btn-group mt-sm">
        <button class="btn btn-primary" data-act="setup-next">${withTest ? '下一步：測一下目前程度' : '儲存'}</button>
        ${withTest ? '<button class="btn btn-ghost" data-act="setup-skip">先存設定，之後再測</button>' : '<button class="btn btn-ghost" data-act="close">取消</button>'}
      </div>`);
  }

  function saveSetup() {
    const date = $('pl-date').value;
    const target = Number($('pl-target').value) || 900;
    const err = $('pl-setup-err');
    const today = window.ToeicUtils.todayStr();
    if (!date || date <= today) {
      err.textContent = '請選一個今天之後的考試日期。';
      err.classList.remove('hidden');
      return false;
    }
    window.ToeicDB.saveSettings({ examDate: date, targetScore: target });
    return true;
  }

  /* ---------- 步驟 2：說明 ---------- */
  async function renderIntro() {
    const ok = await loadData();
    if (!ok) {
      show(`
        <h2>程度定位測驗</h2>
        <div class="alert alert-warn">讀不到測驗題庫（${esc(st.loadError)}）。請確認網路後再試。</div>
        <div class="btn-group mt-sm">
          <button class="btn btn-primary" data-act="intro">重新載入</button>
          <button class="btn btn-ghost" data-act="finish-later">關閉</button>
        </div>`);
      return;
    }
    const n = st.groups.reduce((a, g) => a + g.questions.length, 0);
    show(`
      <h2>程度定位測驗</h2>
      <ul class="pl-list">
        <li>共 ${n} 題，限時 <strong>15 分鐘</strong>，由易到難。</li>
        <li>只測文法和閱讀，<strong>沒有聽力</strong>，所以只是估計你的程度（誤差約 ±100 分）。</li>
        <li>不確定的題目不要硬猜太久，先跳過；後面的題目比較難是正常的。</li>
        <li>做完會告訴你大概分數，並建議你可以略過哪些太簡單的基礎單字。</li>
      </ul>
      <div class="btn-group mt-sm">
        <button class="btn btn-primary btn-lg" data-act="start-test">開始測驗</button>
        <button class="btn btn-ghost" data-act="finish-later">之後再做</button>
      </div>`);
  }

  /* ---------- 步驟 3：測驗 ---------- */
  function startTest() {
    st.run = { gi: 0, answers: new Map(), startedAt: Date.now(), left: TIME_LIMIT_SEC, done: false };
    stopTimer();
    st.timerId = setInterval(tick, 500);
    renderQuestion();
  }

  function stopTimer() {
    if (st.timerId) clearInterval(st.timerId);
    st.timerId = null;
  }

  function fmt(sec) {
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }

  function tick() {
    const r = st.run;
    if (!r || r.done) return stopTimer();
    r.left = Math.max(0, TIME_LIMIT_SEC - Math.floor((Date.now() - r.startedAt) / 1000));
    const el = $('pl-timer');
    if (el) {
      el.textContent = fmt(r.left);
      el.classList.toggle('over', r.left <= 60);
    }
    if (r.left <= 0) finishTest(true);
  }

  function renderQuestion() {
    const r = st.run;
    const g = st.groups[r.gi];
    const total = st.groups.length;
    let qn = 0;
    for (let i = 0; i < r.gi; i++) qn += st.groups[i].questions.length;
    const qs = g.questions
      .map((q, qi) => {
        const key = r.gi + '-' + qi;
        const opts = q.options
          .map(
            (o, oi) => `
          <label class="sk-opt">
            <input type="radio" name="plq${qi}" value="${'ABCD'[oi]}" ${r.answers.get(key) === 'ABCD'[oi] ? 'checked' : ''}>
            <span><strong>${'ABCD'[oi]}.</strong> ${esc(o)}</span>
          </label>`
          )
          .join('');
        return `<div class="sk-q"><div class="sk-q-text"><strong>${qn + qi + 1}.</strong> ${esc(q.question)}</div>${opts}</div>`;
      })
      .join('');
    const last = r.gi === total - 1;
    show(`
      <div class="pl-head">
        <span class="muted">第 ${r.gi + 1} / ${total} 組</span>
        <span id="pl-timer" class="pl-timer">${fmt(r.left)}</span>
      </div>
      ${g.passage ? `<div class="sk-passage">${esc(g.passage)}</div>` : ''}
      ${qs}
      <div class="btn-group mt-sm">
        <button class="btn btn-primary" data-act="${last ? 'finish' : 'next'}">${last ? '交卷' : '下一題'}</button>
      </div>`);
  }

  function onChange(ev) {
    const t = ev.target;
    const r = st.run;
    if (!r || !t || t.type !== 'radio' || !/^plq\d+$/.test(t.name)) return;
    r.answers.set(r.gi + '-' + t.name.slice(3), t.value);
  }

  /* ---------- 步驟 4：結果 ---------- */
  async function finishTest(timeUp) {
    const r = st.run;
    if (!r || r.done) return;
    r.done = true;
    stopTimer();
    const res = scoreRun(st.groups, r.answers);
    r.result = res;
    const target = Number(window.ToeicDB.getSettings().targetScore) || 900;
    const gap = Math.max(0, target - res.estimate);
    const skip = suggestSkipRank(res.estimate);
    const bars = LEVELS.map((l) => {
      const p = res.per[l];
      return `<div class="pl-bar-row"><span>${l} 級</span>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.round(p.acc * 100)}%"></div></div>
        <span class="muted">${p.right}/${p.total}</span></div>`;
    }).join('');
    const skipOpts = [
      [0, '不略過，從頭學'],
      [1000, '略過前 1000 個基礎字'],
      [1800, '略過前 1800 個基礎字'],
      [2400, '略過前 2400 個基礎字']
    ]
      .map(([v, t]) => `<option value="${v}" ${v === skip ? 'selected' : ''}>${t}${v === skip && v ? '（建議）' : ''}</option>`)
      .join('');
    show(`
      <h2>你的程度估計</h2>
      ${timeUp ? '<p class="muted">時間到，未作答的題目以答錯計。</p>' : ''}
      <div class="sk-summary">
        <div><span class="sk-sum-num">約 ${res.estimate}</span><span class="muted">估計分數（${res.low}～${res.high}）</span></div>
        <div><span class="sk-sum-num">${target}</span><span class="muted">你的目標</span></div>
        <div><span class="sk-sum-num">${gap}</span><span class="muted">還差分數</span></div>
      </div>
      <div class="pl-bars">${bars}</div>
      <p class="muted">這只測了文法和閱讀，沒有聽力，誤差約 ±100 分，請當作起點，不是正式成績。</p>
      <label class="field">基礎單字要怎麼處理？
        <select id="pl-skip" class="input">${skipOpts}</select>
      </label>
      <p class="muted">被略過的字不會刪除，只是標成「已熟記」，60 天後會出現在複習裡；單字庫裡可以隨時改回來。</p>
      <div class="btn-group mt-sm">
        <button class="btn btn-primary" data-act="apply">套用結果</button>
        <button class="btn btn-ghost" data-act="finish-later">不套用，直接關閉</button>
      </div>`);
  }

  async function applyResult() {
    const r = st.run;
    if (!r || !r.result) return;
    const res = r.result;
    const maxRank = Number($('pl-skip')?.value) || 0;
    let n = 0;
    try {
      n = await applySkip(maxRank);
    } catch (err) {
      console.error(err);
      window.ToeicUtils.toast('標記略過單字時失敗，請稍後再試', 3500);
    }
    window.ToeicDB.saveSettings({
      currentScore: res.estimate,
      onboardingDone: true,
      placementResult: {
        date: window.ToeicUtils.todayStr(),
        estimate: res.estimate,
        low: res.low,
        high: res.high,
        acc: LEVELS.map((l) => Math.round(res.per[l].acc * 100)),
        skippedRank: maxRank
      }
    });
    window.ToeicUtils.toast(n ? `已略過 ${n} 個基礎字，目前分數設為 ${res.estimate}` : `目前分數已設為 ${res.estimate}`, 3500);
    close();
  }

  /* ---------- 事件 ---------- */
  async function onClick(ev) {
    const t = ev.target.closest('[data-act]');
    if (!t) return;
    const r = st.run;
    switch (t.dataset.act) {
      case 'setup-next':
        if (saveSetup()) await renderIntro();
        break;
      case 'setup-skip':
        if (saveSetup()) {
          window.ToeicDB.saveSettings({ onboardingDone: true });
          close();
        }
        break;
      case 'intro':
        await renderIntro();
        break;
      case 'start-test':
        startTest();
        break;
      case 'next':
        if (r && r.gi < st.groups.length - 1) {
          r.gi += 1;
          renderQuestion();
          st.el.scrollTop = 0;
        }
        break;
      case 'finish':
        await finishTest(false);
        break;
      case 'apply':
        await applyResult();
        break;
      case 'finish-later':
        window.ToeicDB.saveSettings({ onboardingDone: true });
        close();
        break;
      case 'close':
        close();
        break;
      default:
        break;
    }
  }

  /* ---------- 對外 ---------- */
  function open(mode) {
    // mode: 'test' 直接說明＋測驗；'full' 設定＋測驗
    if (mode === 'full') renderSetup(true);
    else renderIntro();
  }

  async function init() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pl-open]');
      if (b) open('test');
    });
    renderLastResult();
    const s = window.ToeicDB.getSettings();
    if (s.onboardingDone) return;
    // 已經有學習紀錄的舊帳號不打擾
    let hasProgress = false;
    try {
      const all = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
      hasProgress = all.some((w) => w.status && w.status !== 'new');
    } catch (e) {
      console.error(e);
    }
    if (hasProgress) return;
    open('full');
  }

  window.ToeicPlacement = { init, open, _scoreRun: scoreRun, _suggestSkipRank: suggestSkipRank };
})();
