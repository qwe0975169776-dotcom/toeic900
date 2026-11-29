/* =========================================================
 * skimming.js — 快速略讀訓練（商務郵件／公告限時掃讀、依據句定位、WPM 追蹤）
 * ---------------------------------------------------------
 * 用途說明：
 * 1. 文章來自內建題庫 questionsets/skimming-data.json（啟動時讀取，不存進
 *    IndexedDB，所以不會讓雲端同步檔變大）。
 * 2. 每篇的練習紀錄（次數、最佳／上次 WPM、答對題數、不熟的單字）存在
 *    IndexedDB 的 skimmingItems 資料表，id 與文章 id 相同；它會跟著
 *    既有的備份與雲端同步一起上傳／下載。
 * 3. 流程：清單 → 限時閱讀（只顯示英文原文）→ 蓋住原文作答 3 題
 *    → 交卷檢討（依據句高亮、目標單字可點擊看字義、一鍵標記不熟）。
 * 4. WPM 只在該次答對 2 題以上時才計入「最佳 WPM」，避免亂掃就刷紀錄。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const DATA_URL = './questionsets/skimming-data.json';
  const TARGET_WPM = 150; // 目標閱讀速度（每篇 targetSeconds 即依此估算）
  const MIN_VALID_CORRECT = 2; // 答對幾題以上，WPM 才算有效
  const EV_COLORS = 3; // 依據句最多 3 種顏色（對應 3 題）

  const state = {
    items: [],
    progress: {}, // id → 練習紀錄
    vocabMap: null, // 單字庫索引（用到時才載入）
    loaded: false,
    loadError: '',
    filter: 'all',
    view: 'list', // 'list' | 'run'
    run: null,
    timerId: null
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => window.ToeicUtils.escapeHtml(String(s == null ? '' : s));

  /* =========================================================
   * 一、資料載入
   * ========================================================= */

  function isValidItem(it) {
    return (
      it &&
      typeof it.id === 'string' &&
      typeof it.passage === 'string' &&
      Array.isArray(it.questions) &&
      it.questions.length > 0 &&
      it.questions.every((q) => Array.isArray(q.options) && q.options.length === 4 && 'ABCD'.includes(q.answer))
    );
  }

  async function loadItems() {
    state.loadError = '';
    try {
      const res = await fetch(DATA_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.items;
      state.items = (Array.isArray(list) ? list : []).filter(isValidItem);
      if (!state.items.length) throw new Error('題庫檔裡沒有可用的文章');
      state.loaded = true;
    } catch (err) {
      state.items = [];
      state.loaded = false;
      state.loadError = err && err.message ? err.message : String(err);
    }
  }

  async function loadProgress() {
    try {
      const all = await window.ToeicDB.getAll(window.ToeicDB.STORES.SKIMMING);
      state.progress = {};
      all.forEach((r) => {
        if (r && r.id) state.progress[r.id] = r;
      });
    } catch (err) {
      console.error('讀取略讀紀錄失敗：', err);
      state.progress = {};
    }
  }

  async function saveProgress(rec) {
    state.progress[rec.id] = rec;
    await window.ToeicDB.put(window.ToeicDB.STORES.SKIMMING, rec);
  }

  /* =========================================================
   * 二、單字庫連動
   * ========================================================= */

  function wordId(w) {
    return 'w_' + w.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  }

  async function ensureVocabMap() {
    if (state.vocabMap) return state.vocabMap;
    const map = new Map();
    try {
      const all = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
      all.forEach((r) => {
        map.set(r.id, r);
        if (r.word) map.set('word:' + r.word.toLowerCase(), r);
      });
    } catch (err) {
      console.error('讀取單字庫失敗：', err);
    }
    state.vocabMap = map;
    return map;
  }

  function findVocab(word) {
    if (!state.vocabMap) return null;
    return state.vocabMap.get(wordId(word)) || state.vocabMap.get('word:' + word.toLowerCase()) || null;
  }

  const STATUS_LABEL = { new: '新字', learning: '學習中', mastered: '已精熟' };

  /* =========================================================
   * 三、文字處理：字數、依據句定位、目標單字高亮
   * ========================================================= */

  function countWords(text) {
    return text.trim().split(/\s+/).filter(Boolean).length;
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 在原文中找依據句的位置（容忍空白與換行不同），回傳 [start, end] 或 null */
  function findQuote(text, quote) {
    if (!quote) return null;
    const direct = text.indexOf(quote);
    if (direct >= 0) return [direct, direct + quote.length];
    const tokens = quote.trim().split(/\s+/).map(escapeRe);
    if (!tokens.length) return null;
    const m = new RegExp(tokens.join('\\s+')).exec(text);
    return m ? [m.index, m.index + m[0].length] : null;
  }

  /** 目標單字 → 能同時抓到 reserve / reserved / reservation 這類變化型的比對式 */
  function wordRegex(w) {
    const parts = w
      .toLowerCase()
      .split(/\s+/)
      .map((p) => (p.length > 4 && p.endsWith('e') ? p.slice(0, -1) : p));
    return new RegExp('\\b' + parts.map((p) => escapeRe(p) + '[a-z]*').join('\\s+') + '\\b', 'gi');
  }

  /** 產生交卷後的原文 HTML：依據句用底色標示，目標單字可點擊 */
  function buildPassageHtml(item, showEvidence) {
    const text = item.passage;
    const n = text.length;
    const ev = new Array(n).fill(0);
    const wd = new Array(n).fill(-1);

    if (showEvidence) {
      item.questions.forEach((q, qi) => {
        const r = findQuote(text, q.evidenceQuote);
        if (!r) return;
        for (let i = r[0]; i < r[1]; i++) ev[i] |= 1 << qi;
      });
    }
    (item.targetWords || []).forEach((w, wi) => {
      const re = wordRegex(w);
      let m;
      while ((m = re.exec(text))) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        for (let i = m.index; i < m.index + m[0].length; i++) if (wd[i] < 0) wd[i] = wi;
      }
    });

    let out = '';
    let i = 0;
    while (i < n) {
      let j = i + 1;
      while (j < n && ev[j] === ev[i] && wd[j] === wd[i]) j++;
      let seg = esc(text.slice(i, j));
      if (wd[i] >= 0) seg = `<span class="sk-word" data-act="word" data-wi="${wd[i]}">${seg}</span>`;
      if (ev[i]) {
        let first = 0;
        while (!(ev[i] & (1 << first))) first++;
        seg = `<mark class="sk-ev sk-ev${(first % EV_COLORS) + 1}">${seg}</mark>`;
      }
      out += seg;
      i = j;
    }
    return out;
  }

  /* =========================================================
   * 四、畫面：清單
   * ========================================================= */

  function renderList() {
    const root = $('sk-root');
    if (!root) return;

    if (!state.loaded) {
      root.innerHTML = `
        <div class="card">
          <h2>快速略讀訓練</h2>
          <div class="alert alert-warn">
            讀不到略讀題庫（${esc(state.loadError || '尚未載入')}）。請確認網路連線後按「重新載入」。
          </div>
          <button class="btn btn-primary mt-sm" data-act="reload">重新載入</button>
        </div>`;
      return;
    }

    const items = state.items;
    const recs = items.map((it) => state.progress[it.id]).filter(Boolean);
    const doneCount = recs.length;
    const lastWpms = recs.map((r) => r.lastWpm).filter((v) => v > 0);
    const avgWpm = lastWpms.length ? Math.round(lastWpms.reduce((a, b) => a + b, 0) / lastWpms.length) : 0;
    const bestWpm = recs.reduce((m, r) => Math.max(m, r.bestWpm || 0), 0);

    const cats = ['all'].concat([...new Set(items.map((it) => it.category))]);
    const chips = cats
      .map((c) => {
        const label = c === 'all' ? '全部' : c;
        return `<button class="sk-chip${state.filter === c ? ' active' : ''}" data-act="filter" data-cat="${esc(c)}">${esc(label)}</button>`;
      })
      .join('');

    const shown = items.filter((it) => state.filter === 'all' || it.category === state.filter);
    const cards = shown
      .map((it) => {
        const r = state.progress[it.id];
        const words = countWords(it.passage);
        const stat = r
          ? `<div class="sk-item-stat">已練 ${r.attempts || 1} 次 · 上次 ${r.lastWpm || 0} WPM（答對 ${r.lastCorrect}/${it.questions.length}）· 最佳 ${r.bestWpm || 0} WPM</div>`
          : '<div class="sk-item-stat muted">還沒練過</div>';
        return `
          <div class="sk-item${r ? ' done' : ''}">
            <div class="sk-item-main">
              <div class="sk-item-title">${r ? '✓ ' : ''}${esc(it.title)}</div>
              <div class="sk-meta">
                <span class="badge badge-core">${esc(it.category)}</span>
                <span class="badge badge-neutral">${esc(it.genre)}</span>
                <span class="muted">難度 ${esc(it.difficulty)} · 約 ${words} 字 · 目標 ${esc(it.targetSeconds)} 秒</span>
              </div>
              ${stat}
            </div>
            <button class="btn btn-primary btn-sm" data-act="start" data-id="${esc(it.id)}">開始</button>
          </div>`;
      })
      .join('');

    root.innerHTML = `
      <div class="card">
        <h2>快速略讀訓練</h2>
        <p class="muted">
          練習 Part 7 的掃讀速度：只看英文原文並計時，讀完後蓋住原文回答 3 題，交卷後會標出每題的依據句，
          並把文章裡的單字連到你的單字庫。目標速度約 ${TARGET_WPM} WPM；答對 ${MIN_VALID_CORRECT} 題以上，這次的 WPM 才會計入最佳紀錄。
        </p>
        <div class="sk-summary">
          <div><span class="sk-sum-num">${doneCount}/${items.length}</span><span class="muted">已練篇數</span></div>
          <div><span class="sk-sum-num">${avgWpm || '–'}</span><span class="muted">平均上次 WPM</span></div>
          <div><span class="sk-sum-num">${bestWpm || '–'}</span><span class="muted">最佳 WPM</span></div>
        </div>
      </div>
      <div class="card">
        <div class="sk-chips">${chips}</div>
        <div class="sk-list">${cards || '<p class="muted">這個情境還沒有文章。</p>'}</div>
      </div>`;
  }

  /* =========================================================
   * 五、畫面：閱讀、作答、結果
   * ========================================================= */

  function startRun(id) {
    const item = state.items.find((it) => it.id === id);
    if (!item) return;
    stopTimer();
    state.run = {
      item,
      phase: 'read',
      elapsedMs: 0,
      lastTick: performance.now(),
      readSec: 0,
      peeks: 0,
      showPassage: false,
      warned: false,
      answers: new Array(item.questions.length).fill(null),
      result: null,
      unfamiliar: new Set((state.progress[id] && state.progress[id].unfamiliar) || [])
    };
    state.view = 'run';
    state.timerId = setInterval(tick, 250);
    renderRun();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function stopTimer() {
    if (state.timerId) clearInterval(state.timerId);
    state.timerId = null;
  }

  function tick() {
    const r = state.run;
    if (!r || r.phase !== 'read') return;
    const now = performance.now();
    const dt = now - r.lastTick;
    r.lastTick = now;
    const visible = !document.hidden && $('page-skimming') && $('page-skimming').classList.contains('active');
    if (visible) r.elapsedMs += Math.min(dt, 1000);
    updateTimerUI();
  }

  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function updateTimerUI() {
    const r = state.run;
    const el = $('sk-timer');
    if (!r || !el) return;
    el.textContent = fmtTime(r.elapsedMs);
    const sec = r.elapsedMs / 1000;
    const target = r.item.targetSeconds || 60;
    el.classList.toggle('ok', sec <= target);
    el.classList.toggle('slow', sec > target && sec <= target * 1.3);
    el.classList.toggle('over', sec > target * 1.3);
  }

  function renderRun() {
    const root = $('sk-root');
    const r = state.run;
    if (!root || !r) return;
    const it = r.item;

    if (r.phase === 'read') {
      root.innerHTML = `
        <div class="card">
          <div class="card-head">
            <h2>${esc(it.genre)}</h2>
            <span class="badge badge-neutral">${esc(it.category)}</span>
          </div>
          <p class="muted">
            用掃讀的方式抓：誰寫的、目的、日期／金額／地點、要做什麼。目標 ${esc(it.targetSeconds)} 秒內讀完。
            計時只在這個畫面可見時才累計。
          </p>
          <div id="sk-timer" class="sk-timer ok">0:00</div>
          <div class="sk-passage">${esc(it.passage)}</div>
          <div class="btn-group mt-sm">
            <button class="btn btn-primary btn-lg" data-act="finish-read">讀完了，開始作答</button>
            <button class="btn btn-ghost" data-act="back">放棄，回清單</button>
          </div>
        </div>`;
      updateTimerUI();
      return;
    }

    if (r.phase === 'answer') {
      const qs = it.questions
        .map((q, qi) => {
          const opts = q.options
            .map(
              (o, oi) => `
              <label class="sk-opt">
                <input type="radio" name="skq${qi}" value="${'ABCD'[oi]}" ${r.answers[qi] === 'ABCD'[oi] ? 'checked' : ''}>
                <span><strong>${'ABCD'[oi]}.</strong> ${esc(o)}</span>
              </label>`
            )
            .join('');
          return `
            <div class="sk-q">
              <div class="sk-q-text"><strong>${qi + 1}.</strong> ${esc(q.question)}</div>
              ${opts}
            </div>`;
        })
        .join('');
      const answered = r.answers.every(Boolean);
      root.innerHTML = `
        <div class="card">
          <div class="card-head"><h2>作答（原文已蓋住）</h2></div>
          <p class="muted">這次閱讀用了 <strong>${r.readSec}</strong> 秒。憑印象作答；真的需要時可以看一眼原文，系統會記錄回看次數。</p>
          <div class="btn-group mb-sm">
            <button class="btn btn-outline btn-sm" data-act="toggle-passage">${r.showPassage ? '蓋住原文' : '看一眼原文'}</button>
            <span class="muted">已回看 ${r.peeks} 次</span>
          </div>
          <div class="sk-passage${r.showPassage ? '' : ' hidden'}">${esc(it.passage)}</div>
          ${qs}
          <div class="btn-group mt-sm">
            <button id="sk-submit" class="btn btn-primary btn-lg" data-act="submit" ${answered ? '' : 'disabled'}>交卷</button>
            <button class="btn btn-ghost" data-act="back">放棄，回清單</button>
          </div>
        </div>`;
      return;
    }

    renderResult();
  }

  function renderResult() {
    const root = $('sk-root');
    const r = state.run;
    const it = r.item;
    const res = r.result;
    const target = it.targetSeconds || 60;
    const speedNote =
      r.readSec <= target
        ? '在目標時間內讀完。'
        : `比目標慢 ${r.readSec - target} 秒，下次試著只抓重點句。`;
    const validNote =
      res.correct >= MIN_VALID_CORRECT
        ? '這次的 WPM 已計入最佳紀錄的比較。'
        : `答對不到 ${MIN_VALID_CORRECT} 題，這次的 WPM 不計入最佳紀錄。`;

    const qHtml = it.questions
      .map((q, qi) => {
        const mine = r.answers[qi];
        const ok = mine === q.answer;
        const opts = q.options
          .map((o, oi) => {
            const L = 'ABCD'[oi];
            const cls = L === q.answer ? ' correct' : L === mine ? ' wrong' : '';
            const tag = L === q.answer ? '（正解）' : L === mine ? '（你選的）' : '';
            return `<div class="sk-opt result${cls}"><span><strong>${L}.</strong> ${esc(o)} <em>${tag}</em></span></div>`;
          })
          .join('');
        return `
          <div class="sk-q">
            <div class="sk-q-text">
              <strong>${qi + 1}.</strong> ${esc(q.question)}
              <span class="badge ${ok ? 'badge-green' : 'badge-special'}">${ok ? '答對' : '答錯'}</span>
              <span class="sk-evtag sk-ev${(qi % EV_COLORS) + 1}">依據句 ${qi + 1}</span>
            </div>
            ${opts}
            <div class="sk-explain">${esc(q.explanation || '')}</div>
          </div>`;
      })
      .join('');

    const chips = (it.targetWords || [])
      .map((w, wi) => {
        const rec = findVocab(w);
        const flagged = r.unfamiliar.has(w);
        return `<button class="sk-wordchip${rec ? '' : ' missing'}${flagged ? ' flagged' : ''}" data-act="word" data-wi="${wi}">${esc(w)}</button>`;
      })
      .join('');

    root.innerHTML = `
      <div class="card">
        <h2>結果</h2>
        <div class="sk-summary">
          <div><span class="sk-sum-num">${res.correct}/${it.questions.length}</span><span class="muted">答對題數</span></div>
          <div><span class="sk-sum-num">${r.readSec} 秒</span><span class="muted">閱讀時間（目標 ${esc(target)}）</span></div>
          <div><span class="sk-sum-num">${res.wpm}</span><span class="muted">WPM（${res.words} 字）</span></div>
        </div>
        <p class="muted">${esc(speedNote)}${esc(validNote)}回看原文 ${r.peeks} 次。</p>
      </div>
      <div class="card">
        <h3>題目檢討</h3>
        ${qHtml}
      </div>
      <div class="card">
        <h3>原文與依據句</h3>
        <p class="muted">底色是各題的依據句；有底線的是這篇的目標單字，點一下看你單字庫裡的字義。</p>
        <div class="sk-passage">${buildPassageHtml(it, true)}</div>
        <div class="sk-chips mt-sm">${chips}</div>
        <div id="sk-wordcard"></div>
        <details class="mt-sm">
          <summary>顯示中文翻譯</summary>
          <div class="sk-passage sk-zh">${esc(it.passageZh || '（這篇沒有附翻譯）')}</div>
        </details>
      </div>
      <div class="btn-group">
        <button class="btn btn-primary" data-act="retry">再讀一次這篇</button>
        <button class="btn btn-outline" data-act="next">下一篇</button>
        <button class="btn btn-ghost" data-act="back">回清單</button>
      </div>`;
  }

  /* =========================================================
   * 六、動作：交卷、單字卡、標記不熟
   * ========================================================= */

  function finishReading() {
    const r = state.run;
    if (!r || r.phase !== 'read') return;
    if (r.elapsedMs < 8000 && !r.warned) {
      r.warned = true;
      window.ToeicUtils.toast('才過了不到 8 秒，真的讀完了嗎？再按一次就進入作答', 3200);
      return;
    }
    r.readSec = Math.max(1, Math.round(r.elapsedMs / 1000));
    r.phase = 'answer';
    stopTimer();
    renderRun();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submitRun() {
    const r = state.run;
    if (!r || r.phase !== 'answer' || !r.answers.every(Boolean)) return;
    const it = r.item;
    const correct = it.questions.reduce((n, q, qi) => n + (r.answers[qi] === q.answer ? 1 : 0), 0);
    const words = countWords(it.passage);
    const wpm = Math.round(words / (r.readSec / 60));
    r.result = { correct, words, wpm };
    r.phase = 'result';

    await ensureVocabMap();

    const prev = state.progress[it.id] || {};
    const valid = correct >= MIN_VALID_CORRECT;
    const now = new Date().toISOString();
    const history = (prev.history || []).concat([{ at: now, wpm, correct, seconds: r.readSec, peeks: r.peeks }]).slice(-10);
    const rec = {
      id: it.id,
      category: it.category,
      attempts: (prev.attempts || 0) + 1,
      lastWpm: wpm,
      lastCorrect: correct,
      lastSeconds: r.readSec,
      lastAt: now,
      bestWpm: valid ? Math.max(prev.bestWpm || 0, wpm) : prev.bestWpm || 0,
      bestCorrect: Math.max(prev.bestCorrect || 0, correct),
      unfamiliar: prev.unfamiliar || [],
      history
    };
    try {
      await saveProgress(rec);
    } catch (err) {
      console.error('儲存略讀紀錄失敗：', err);
      window.ToeicUtils.toast('這次的成績沒能存下來，請稍後再試', 3500);
    }
    renderRun();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showWordCard(wi) {
    const r = state.run;
    const box = $('sk-wordcard');
    if (!r || !box) return;
    const w = (r.item.targetWords || [])[wi];
    if (!w) return;
    const rec = findVocab(w);
    if (!rec) {
      box.innerHTML = `
        <div class="sk-wordcard">
          <strong>${esc(w)}</strong>
          <p class="muted">這個字不在你的單字庫裡，所以沒有字義可以顯示。</p>
          <button class="btn btn-ghost btn-sm" data-act="close-word">關閉</button>
        </div>`;
      return;
    }
    const status = STATUS_LABEL[rec.status] || rec.status || '';
    const flagged = r.unfamiliar.has(w);
    box.innerHTML = `
      <div class="sk-wordcard">
        <div class="sk-wordcard-head">
          <strong>${esc(rec.word)}</strong>
          <span class="muted">${esc(rec.pos || '')}</span>
          <span class="badge badge-neutral">${esc(status)}</span>
        </div>
        <div>${esc(rec.zh || '')}</div>
        ${rec.toeicMeaning && rec.toeicMeaning !== rec.zh ? `<div class="muted">多益字義：${esc(rec.toeicMeaning)}</div>` : ''}
        ${rec.collocation ? `<div class="muted">搭配：${esc(rec.collocation)}</div>` : ''}
        ${rec.example ? `<div class="muted">例句：${esc(rec.example)}</div>` : ''}
        <div class="btn-group mt-sm">
          <button class="btn btn-accent btn-sm" data-act="unfamiliar" data-wi="${wi}" ${flagged ? 'disabled' : ''}>${flagged ? '已標記不熟' : '不熟，排進今天複習'}</button>
          <button class="btn btn-ghost btn-sm" data-act="close-word">關閉</button>
        </div>
      </div>`;
  }

  async function markUnfamiliar(wi) {
    const r = state.run;
    if (!r) return;
    const w = (r.item.targetWords || [])[wi];
    const rec = w ? findVocab(w) : null;
    if (!w || !rec) return;

    r.unfamiliar.add(w);
    const prog = state.progress[r.item.id];
    if (prog) {
      prog.unfamiliar = [...r.unfamiliar];
      try {
        await saveProgress(prog);
      } catch (err) {
        console.error(err);
      }
    }

    if (rec.status === 'new') {
      window.ToeicUtils.toast(`「${rec.word}」還沒學過，輪到學新字時會看到；已記在這篇的不熟清單`, 3600);
    } else {
      rec.nextReviewDate = window.ToeicUtils.todayStr();
      try {
        await window.ToeicDB.put(window.ToeicDB.STORES.VOCAB, rec);
        window.ToeicUtils.toast(`已把「${rec.word}」排進今天的複習`, 2600);
      } catch (err) {
        console.error(err);
        window.ToeicUtils.toast('更新單字失敗，請稍後再試', 3000);
      }
    }
    showWordCard(wi);
    // 更新下方單字鈕的標記顏色
    document.querySelectorAll('.sk-wordchip').forEach((b) => {
      if (Number(b.dataset.wi) === wi) b.classList.add('flagged');
    });
  }

  function leaveRun() {
    stopTimer();
    state.run = null;
    state.view = 'list';
    renderList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function nextItemId() {
    const r = state.run;
    const shown = state.items.filter((it) => state.filter === 'all' || it.category === state.filter);
    const list = shown.length ? shown : state.items;
    if (!r) return list[0] && list[0].id;
    const idx = list.findIndex((it) => it.id === r.item.id);
    return list[(idx + 1) % list.length].id;
  }

  /* =========================================================
   * 七、事件與對外介面
   * ========================================================= */

  async function onClick(ev) {
    const t = ev.target.closest('[data-act]');
    if (!t || !$('sk-root') || !$('sk-root').contains(t)) return;
    const act = t.dataset.act;
    switch (act) {
      case 'filter':
        state.filter = t.dataset.cat || 'all';
        renderList();
        break;
      case 'reload':
        await loadItems();
        renderList();
        break;
      case 'start':
        await ensureVocabMap();
        startRun(t.dataset.id);
        break;
      case 'finish-read':
        finishReading();
        break;
      case 'toggle-passage': {
        const r = state.run;
        if (!r) break;
        r.showPassage = !r.showPassage;
        if (r.showPassage) r.peeks += 1;
        renderRun();
        break;
      }
      case 'submit':
        await submitRun();
        break;
      case 'word':
        showWordCard(Number(t.dataset.wi));
        break;
      case 'close-word': {
        const box = $('sk-wordcard');
        if (box) box.innerHTML = '';
        break;
      }
      case 'unfamiliar':
        await markUnfamiliar(Number(t.dataset.wi));
        break;
      case 'retry':
        startRun(state.run.item.id);
        break;
      case 'next':
        startRun(nextItemId());
        break;
      case 'back':
        leaveRun();
        break;
      default:
        break;
    }
  }

  function onChange(ev) {
    const t = ev.target;
    if (!t || t.type !== 'radio' || !/^skq\d+$/.test(t.name)) return;
    const r = state.run;
    if (!r || r.phase !== 'answer') return;
    const qi = Number(t.name.slice(3));
    r.answers[qi] = t.value;
    const btn = $('sk-submit');
    if (btn) btn.disabled = !r.answers.every(Boolean);
  }

  /** 切換到略讀分頁時呼叫 */
  async function onShow() {
    if (!state.loaded && !state.loadError) await loadItems();
    if (state.view === 'list') renderList();
  }

  /** 雲端下載／匯入備份後呼叫：重新讀取練習紀錄與單字庫索引 */
  async function refresh() {
    state.vocabMap = null;
    await loadProgress();
    if (state.view === 'list') renderList();
  }

  async function init() {
    const root = $('sk-root');
    if (!root) return;
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    await loadProgress();
    await loadItems();
    renderList();
  }

  window.ToeicSkimming = { init, onShow, refresh };
})();
