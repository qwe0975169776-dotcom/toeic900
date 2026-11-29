/* =========================================================
 * dictation.js — 聽寫練習（聽一句 → 打出整句 → 逐字比對 → 聽錯的字排進複習）
 * ---------------------------------------------------------
 * 1. 句子來自內建 questionsets/dictation_set01.json（啟動時讀取，不存 IndexedDB）。
 * 2. 練習紀錄存在 IndexedDB 的 skimmingItems 資料表裡一筆 id 為 "__dictation__"
 *    的紀錄（跟著既有的備份與雲端同步一起上傳／下載，不必改資料庫結構）。
 * 3. 比對：忽略大小寫與標點；用最長共同子序列對齊，標出「對、錯、拼錯、漏掉、多打」。
 * 4. 對答案後，漏聽或聽錯的字若在單字庫裡，會自動排進今天的閃卡複習。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const DATA_FILES = ['./questionsets/dictation_set01.json'];
  const PROGRESS_ID = '__dictation__';
  const LEVEL_NAMES = { 1: '初級（短句）', 2: '中級（問答句）', 3: '進階（長句）' };

  const state = {
    items: [],
    loaded: false,
    loadError: '',
    progress: { id: PROGRESS_ID, items: {} },
    levelFilter: 'all',
    onlyUnfinished: true,
    rate: 1.0,
    view: 'list',
    run: null
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => window.ToeicUtils.escapeHtml(String(s == null ? '' : s));

  /* ---------- 一、資料載入與紀錄 ---------- */

  async function loadItems() {
    state.loadError = '';
    const all = [];
    for (const url of DATA_FILES) {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        (Array.isArray(data) ? data : data.items || []).forEach((it) => {
          if (it && typeof it.id === 'string' && typeof it.text === 'string' && it.text.trim()) {
            all.push(it);
          }
        });
      } catch (err) {
        state.loadError = err && err.message ? err.message : String(err);
      }
    }
    state.items = all;
    state.loaded = all.length > 0;
  }

  async function loadProgress() {
    try {
      const rec = await window.ToeicDB.get(window.ToeicDB.STORES.SKIMMING, PROGRESS_ID);
      state.progress = rec && rec.items ? rec : { id: PROGRESS_ID, items: {} };
    } catch (err) {
      console.error('讀取聽寫紀錄失敗：', err);
    }
  }

  async function saveProgress() {
    try {
      await window.ToeicDB.put(window.ToeicDB.STORES.SKIMMING, state.progress);
    } catch (err) {
      console.error('儲存聽寫紀錄失敗：', err);
    }
  }

  /* ---------- 二、逐字比對 ---------- */

  function tokenize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/\b([ap])\.\s?m\./g, '$1m')
      .replace(/(\d),(\d{3})/g, '$1$2')
      .replace(/\b(\d{1,2}):00\b/g, '$1')
      .replace(/%/g, ' percent ')
      .replace(/\bo'clock\b/g, ' ')
      .replace(/\$/g, ' ')
      .replace(/[^a-z0-9':\s-]/g, ' ')
      .replace(/-/g, ' ')
      .split(/\s+/)
      .map((t) => t.replace(/^'+|'+$/g, ''))
      .filter(Boolean)
      .map((t) => (NUMBER_WORDS[t] !== undefined ? String(NUMBER_WORDS[t]) : t));
  }

  // 數字英文字與阿拉伯數字視為相同（fifteen = 15，但 fifteen ≠ fifty）
  const NUMBER_WORDS = (() => {
    const m = {};
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
      .split(' ').forEach((w, i) => { m[w] = i; });
    'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').forEach((w, i) => { m[w] = (i + 2) * 10; });
    return m;
  })();

  function editDistance(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return dp[a.length][b.length];
  }

  /**
   * 對齊標準答案與使用者輸入。
   * 回傳 ops：{type:'ok'|'wrong'|'typo'|'missing'|'extra', ref, user}
   */
  function compare(refText, userText) {
    const R = tokenize(refText);
    const U = tokenize(userText);
    const n = R.length, m = U.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        L[i][j] = R[i] === U[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      }
    }
    const raw = [];
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && R[i] === U[j]) { raw.push({ type: 'ok', ref: R[i], user: U[j] }); i++; j++; }
      else if (j < m && (i >= n || L[i][j + 1] > L[i + 1][j])) { raw.push({ type: 'extra', user: U[j] }); j++; }
      else { raw.push({ type: 'missing', ref: R[i] }); i++; }
    }
    // 連續的「漏掉／多打」區塊內，依順序一對一配成「聽錯／拼錯」
    const ops = [];
    const isClose = (ref, user) => ref.length >= 4 && editDistance(ref, user) <= (ref.length >= 6 ? 2 : 1);
    let k = 0;
    while (k < raw.length) {
      if (raw[k].type === 'ok') { ops.push(raw[k]); k++; continue; }
      const miss = [], ext = [];
      while (k < raw.length && raw[k].type !== 'ok') {
        if (raw[k].type === 'missing') miss.push(raw[k].ref); else ext.push(raw[k].user);
        k++;
      }
      const pairs = Math.min(miss.length, ext.length);
      for (let p = 0; p < pairs; p++) {
        ops.push({ type: isClose(miss[p], ext[p]) ? 'typo' : 'wrong', ref: miss[p], user: ext[p] });
      }
      miss.slice(pairs).forEach((ref) => ops.push({ type: 'missing', ref }));
      ext.slice(pairs).forEach((user) => ops.push({ type: 'extra', user }));
    }
    const ok = ops.filter((o) => o.type === 'ok').length;
    const typo = ops.filter((o) => o.type === 'typo').length;
    const denom = Math.max(n, ops.filter((o) => o.type !== 'missing').length, 1);
    const score = Math.round(((ok + typo * 0.5) / denom) * 100);
    return { ops, score, refCount: n };
  }

  /* ---------- 三、畫面 ---------- */

  function filteredItems() {
    return state.items.filter((it) => state.levelFilter === 'all' || String(it.level) === state.levelFilter);
  }

  function renderList() {
    const root = $('dict-root');
    if (!root) return;
    state.view = 'list';
    if (!state.loaded) {
      root.innerHTML = `<div class="card"><h2>聽寫練習</h2><div class="alert alert-info">聽寫句子載入失敗${state.loadError ? `（${esc(state.loadError)}）` : ''}，請確認網路後重新整理。</div></div>`;
      return;
    }
    const P = state.progress.items;
    const list = filteredItems();
    const done = state.items.filter((it) => P[it.id]).length;
    const perfect = state.items.filter((it) => P[it.id] && P[it.id].best >= 100).length;
    const tried = state.items.map((it) => P[it.id]).filter(Boolean);
    const avg = tried.length ? Math.round(tried.reduce((a, r) => a + (r.last || 0), 0) / tried.length) : 0;
    const queue = buildQueue();

    root.innerHTML = `
      <div class="card">
        <h2>聽寫練習</h2>
        <p class="muted">聽一句英文，把整句打出來，系統會逐字比對。聽錯或漏掉的單字，若在單字庫裡，會自動排進今天的閃卡複習。數字可以直接打阿拉伯數字（例如 3:30 pm、$250、15%），整點可以只打 2 pm。</p>
        <div class="sk-summary">
          <div><span class="sk-sum-num">${done}/${state.items.length}</span><span class="muted">練過的句子</span></div>
          <div><span class="sk-sum-num">${perfect}</span><span class="muted">滿分句子</span></div>
          <div><span class="sk-sum-num">${avg}%</span><span class="muted">平均正確率（最近一次）</span></div>
        </div>
        <div class="form-grid">
          <label class="field">難度
            <select id="dict-level" class="input">
              <option value="all">全部難度</option>
              <option value="1">${LEVEL_NAMES[1]}</option>
              <option value="2">${LEVEL_NAMES[2]}</option>
              <option value="3">${LEVEL_NAMES[3]}</option>
            </select>
          </label>
          <label class="field">要練哪些句子
            <select id="dict-only" class="input">
              <option value="1">還沒拿到滿分的</option>
              <option value="0">全部（依順序）</option>
            </select>
          </label>
          <label class="field">語速
            <select id="dict-rate" class="input">
              <option value="0.8">0.8x 慢速</option>
              <option value="1">1.0x 考場標準</option>
              <option value="1.15">1.15x 加速</option>
            </select>
          </label>
        </div>
        <div class="mt-md btn-group">
          <button id="dict-start" class="btn btn-primary btn-lg" ${queue.length ? '' : 'disabled'}>開始練習（${queue.length} 句）</button>
        </div>
      </div>
      <div class="card">
        <h3>句子清單</h3>
        <div class="dict-list">
          ${list.map((it, idx) => {
            const r = P[it.id];
            const badge = !r ? '<span class="badge">未練</span>'
              : r.best >= 100 ? '<span class="badge badge-green">滿分</span>'
              : `<span class="badge badge-core">最佳 ${r.best}%</span>`;
            return `<div class="dict-row"><span class="muted">${idx + 1}.</span> <span class="badge">${esc(LEVEL_NAMES[it.level] || '')}</span> ${badge}
              <span class="muted">${esc(it.scene || '')}</span>
              <button type="button" class="btn btn-outline btn-sm dict-one" data-id="${esc(it.id)}">練這句</button></div>`;
          }).join('')}
        </div>
      </div>`;

    $('dict-level').value = state.levelFilter;
    $('dict-only').value = state.onlyUnfinished ? '1' : '0';
    $('dict-rate').value = String(state.rate);
    $('dict-level').addEventListener('change', (e) => { state.levelFilter = e.target.value; renderList(); });
    $('dict-only').addEventListener('change', (e) => { state.onlyUnfinished = e.target.value === '1'; renderList(); });
    $('dict-rate').addEventListener('change', (e) => { state.rate = Number(e.target.value) || 1; });
    $('dict-start').addEventListener('click', () => { window.ToeicTTS.unlock(); startRun(buildQueue()); });
    root.querySelectorAll('.dict-one').forEach((b) => b.addEventListener('click', () => {
      window.ToeicTTS.unlock();
      const it = state.items.find((x) => x.id === b.dataset.id);
      if (it) startRun([it]);
    }));
  }

  function buildQueue() {
    const P = state.progress.items;
    let q = filteredItems();
    if (state.onlyUnfinished) q = q.filter((it) => !(P[it.id] && P[it.id].best >= 100));
    return q;
  }

  function startRun(queue) {
    if (!queue.length) return;
    state.run = { queue, idx: 0, checked: false, hintLevel: 0, plays: 0 };
    renderRun();
    setTimeout(() => play(), 300);
  }

  function currentItem() {
    return state.run ? state.run.queue[state.run.idx] : null;
  }

  function hintText(text, level) {
    // level 1：每個字只露第一個字母；level 2：露前半
    return String(text).split(/\s+/).map((w) => {
      const m = w.match(/^([^A-Za-z0-9]*)([A-Za-z0-9'’:.$,-]+)([^A-Za-z0-9]*)$/);
      if (!m) return w;
      const core = m[2];
      const show = level >= 2 ? Math.ceil(core.length / 2) : 1;
      return m[1] + core.slice(0, show) + core.slice(show).replace(/[A-Za-z]/g, '_') + m[3];
    }).join(' ');
  }

  function renderRun() {
    const root = $('dict-root');
    const r = state.run;
    const it = currentItem();
    if (!root || !it) return;
    state.view = 'run';
    const accentLabel = window.ToeicTTS.accentLabel(it.accent || 'en-US');
    root.innerHTML = `
      <div class="card">
        <div class="runner-header">
          <div><span class="badge badge-core">第 ${r.idx + 1} / ${r.queue.length} 句</span>
            <span class="badge">${esc(LEVEL_NAMES[it.level] || '')}</span>
            <span class="badge">${esc(accentLabel)}</span></div>
          <button type="button" id="dict-exit" class="btn btn-outline btn-sm">結束離開</button>
        </div>
        <div class="btn-group mt-md">
          <button type="button" id="dict-play" class="btn btn-primary">▶ 播放</button>
          <button type="button" id="dict-slow" class="btn btn-outline">🐢 慢速再聽</button>
          <button type="button" id="dict-hint" class="btn btn-outline" ${r.checked ? 'disabled' : ''}>提示</button>
        </div>
        <div class="muted mt-sm" id="dict-plays">已播放 ${r.plays} 次</div>
        <div id="dict-hint-box" class="dict-hint ${r.hintLevel ? '' : 'hidden'}">${r.hintLevel ? esc(hintText(it.text, r.hintLevel)) : ''}</div>
        <textarea id="dict-input" class="input dict-input" rows="3" placeholder="把聽到的整句打在這裡…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ${r.checked ? 'readonly' : ''}>${esc(r.answer || '')}</textarea>
        <div class="btn-group mt-sm">
          ${r.checked
            ? `<button type="button" id="dict-retry" class="btn btn-outline">重做這句</button>
               <button type="button" id="dict-next" class="btn btn-primary">${r.idx + 1 < r.queue.length ? '下一句 →' : '完成，回清單'}</button>`
            : `<button type="button" id="dict-check" class="btn btn-primary">對答案</button>`}
        </div>
        <div id="dict-result">${r.checked ? r.resultHtml : ''}</div>
      </div>`;

    $('dict-play').addEventListener('click', () => play());
    $('dict-slow').addEventListener('click', () => play(0.7));
    $('dict-exit').addEventListener('click', () => { window.ToeicTTS.stop(); state.run = null; renderList(); });
    $('dict-hint')?.addEventListener('click', () => {
      r.hintLevel = Math.min(2, r.hintLevel + 1);
      r.answer = $('dict-input').value;
      renderRun();
    });
    $('dict-check')?.addEventListener('click', () => check());
    $('dict-retry')?.addEventListener('click', () => {
      Object.assign(r, { checked: false, hintLevel: 0, answer: '', resultHtml: '' });
      renderRun();
      setTimeout(() => play(), 200);
    });
    $('dict-next')?.addEventListener('click', () => {
      if (r.idx + 1 >= r.queue.length) { state.run = null; renderList(); return; }
      Object.assign(r, { idx: r.idx + 1, checked: false, hintLevel: 0, answer: '', resultHtml: '', plays: 0 });
      renderRun();
      setTimeout(() => play(), 200);
    });
    if (!r.checked) $('dict-input')?.focus({ preventScroll: true });
  }

  async function play(rateOverride) {
    const it = currentItem();
    if (!it) return;
    state.run.plays += 1;
    const pl = $('dict-plays');
    if (pl) pl.textContent = `已播放 ${state.run.plays} 次`;
    try {
      await window.ToeicTTS.speak(it.text, {
        accent: it.accent || 'en-US',
        gender: it.gender || 'any',
        rate: rateOverride || state.rate
      });
    } catch (err) {
      console.error(err);
    }
  }

  async function check() {
    const r = state.run;
    const it = currentItem();
    const answer = $('dict-input').value;
    if (!answer.trim()) { window.ToeicUtils.toast('先把聽到的句子打出來再對答案喔！'); return; }
    r.answer = answer;
    const res = compare(it.text, answer);
    const missed = res.ops.filter((o) => o.type === 'wrong' || o.type === 'missing' || o.type === 'typo').map((o) => o.ref);

    // 紀錄
    const P = state.progress.items;
    const prev = P[it.id] || { attempts: 0, best: 0 };
    P[it.id] = {
      attempts: prev.attempts + 1,
      best: Math.max(prev.best || 0, res.score),
      last: res.score,
      lastDate: window.ToeicUtils.todayStr(),
      hints: r.hintLevel,
      missed: missed.slice(0, 20)
    };
    saveProgress();

    // 聽錯的字自動排進複習
    let addedWords = [];
    if (missed.length && window.ToeicVocab?.matchWordsInText) {
      try {
        const found = await window.ToeicVocab.matchWordsInText(missed.join(' '));
        if (found.length) {
          await window.ToeicVocab.addWordsToReview(found.map((f) => f.rec.id));
          addedWords = found.map((f) => f.rec);
        }
      } catch (err) {
        console.error(err);
      }
    }

    const label = { ok: '', wrong: '聽錯', typo: '拼錯', missing: '漏掉', extra: '多打' };
    const diffHtml = res.ops.map((o) => {
      if (o.type === 'ok') return `<span class="dw dw-ok">${esc(o.ref)}</span>`;
      if (o.type === 'missing') return `<span class="dw dw-missing" title="漏掉">${esc(o.ref)}</span>`;
      if (o.type === 'extra') return `<span class="dw dw-extra" title="多打">${esc(o.user)}</span>`;
      return `<span class="dw dw-${o.type}" title="${label[o.type]}"><s>${esc(o.user)}</s> ${esc(o.ref)}</span>`;
    }).join(' ');

    r.resultHtml = `
      <div class="dict-score ${res.score >= 100 ? 'is-perfect' : ''}">正確率 ${res.score}%${r.hintLevel ? `（用了提示 ${r.hintLevel} 次）` : ''}</div>
      <div class="dict-diff">${diffHtml}</div>
      <div class="dict-legend muted">綠色＝對、紅色＝聽錯、黃色＝拼錯、橘色底線＝漏掉、灰色＝多打</div>
      <div class="dict-answer"><strong>原句：</strong>${esc(it.text)}</div>
      ${it.zh ? `<div class="muted">${esc(it.zh)}</div>` : ''}
      ${Array.isArray(it.focus) && it.focus.length ? `<div class="mt-sm"><strong>聽力重點：</strong>${it.focus.map(esc).join('；')}</div>` : ''}
      ${addedWords.length ? `<div class="alert alert-info mt-sm">已把這些單字排進今天的閃卡複習：${addedWords.map((w) => `<strong>${esc(w.word)}</strong>`).join('、')}</div>` : ''}`;
    r.checked = true;
    renderRun();
  }

  /* ---------- 四、對外介面 ---------- */

  async function init() {
    await Promise.all([loadItems(), loadProgress()]);
    if (state.view === 'list') renderList();
  }

  async function onShow() {
    if (!state.loaded) await loadItems();
    await loadProgress();
    if (state.view === 'list' || !state.run) renderList();
  }

  window.ToeicDictation = { init, onShow, _compare: compare, _tokenize: tokenize };
})();
