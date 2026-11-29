/* =========================================================
 * stats.js — 首頁儀表板、Canvas 統計圖表與弱點分析模組
 * ---------------------------------------------------------
 * 用途說明：
 * 1. 計算並渲染「首頁儀表板」：考試倒數、目標分數進度條、今日讀書分鐘、
 *    今日新字與到期複習進度、三層單字總記憶進度，以及智慧「建議優先加強項目」。
 * 2. 計算並渲染「學習統計頁」：累積總時數、已熟記詞頭數、平均熟記所需天數
 *    （排除分級測驗直接跳過者以反映真實記憶耗時）、累積模考次數。
 * 3. 使用原生 HTML5 Canvas 繪製三張免外部相依圖表：
 *    - 近 14 日學習時間長條圖（分鐘）
 *    - 近 14 日每日熟記字數長條圖
 *    - 模擬考分數趨勢折線圖（聽力／閱讀／總分，粗估非官方換算）
 * 4. 彙整「各 Part 累積正確率」、「六大錯因統計」與「最常忘記 Top 20 單字」，
 *    並支援一鍵帶入閃卡特訓。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  /* =========================================================
   * 一、資料彙整工具（弱點 Part、錯因、Top 20 易錯字、14 日序列）
   * ========================================================= */

  /**
   * 產生近 N 天（含今天）的 YYYY-MM-DD 日期陣列
   */
  function getRecentDates(days = 14) {
    const today = window.ToeicUtils.todayStr();
    const list = [];
    for (let i = days - 1; i >= 0; i--) {
      list.push(window.ToeicUtils.addDays(today, -i));
    }
    return list;
  }

  /**
   * 統計所有模擬考與答案卡紀錄中的各 Part 正確率與錯因次數
   */
  function aggregateExamAnalytics(examRecords) {
    const partTotals = {};
    const reasonCounts = {};

    (window.ToeicExam?.ERROR_REASONS || []).forEach((r) => {
      reasonCounts[r] = 0;
    });

    (examRecords || []).forEach((rec) => {
      const pStats = rec.partStats || {};
      Object.keys(pStats).forEach((pKey) => {
        const p = Number(pKey);
        if (!partTotals[p]) partTotals[p] = { correct: 0, total: 0 };
        partTotals[p].correct += pStats[pKey].correct || 0;
        partTotals[p].total += pStats[pKey].total || 0;
      });

      (rec.wrongItems || []).forEach((w) => {
        (w.reasons || []).forEach((r) => {
          reasonCounts[r] = (reasonCounts[r] || 0) + 1;
        });
      });
    });

    // 轉為排序陣列（正確率由低到高，方便找出最弱的 Part）
    const partList = Object.keys(partTotals)
      .map((pKey) => {
        const p = Number(pKey);
        const st = partTotals[p];
        const acc = st.total > 0 ? Math.round((st.correct / st.total) * 100) : 0;
        return {
          part: p,
          name: (window.ToeicExam?.PART_NAMES && window.ToeicExam.PART_NAMES[p]) || `Part ${p}`,
          correct: st.correct,
          total: st.total,
          accuracy: acc
        };
      })
      .filter((item) => item.total > 0)
      .sort((a, b) => a.accuracy - b.accuracy);

    // 錯因由高到低排序
    const reasonList = Object.keys(reasonCounts)
      .map((name) => ({ name, count: reasonCounts[name] }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count);

    return { partList, reasonList };
  }

  /**
   * 計算平均熟記天數（只統計實際透過閃卡學到熟記的字，排除分級測驗跳過者）
   */
  function computeAvgDaysToMaster(allVocab) {
    const learnedMastered = (allVocab || []).filter(
      (w) => w.status === 'mastered' && !w.skippedByPlacement && typeof w.daysToMaster === 'number'
    );
    if (learnedMastered.length === 0) return null;
    const sum = learnedMastered.reduce((acc, w) => acc + w.daysToMaster, 0);
    return (sum / learnedMastered.length).toFixed(1);
  }

  /**
   * 取得最常忘記 Top 20 單字
   */
  function getTop20Forgotten(allVocab) {
    return (allVocab || [])
      .filter((w) => w.layer !== 'derived' && (w.errorCount || 0) > 0)
      .sort((a, b) => (b.errorCount || 0) - (a.errorCount || 0) || (b.reviewCount || 0) - (a.reviewCount || 0))
      .slice(0, 20);
  }

  /* =========================================================
   * 二、首頁儀表板渲染（renderDashboard）
   * ========================================================= */

  function renderDashboard(allVocab, examRecords) {
    const settings = window.ToeicDB.getSettings();
    const todayLog = window.ToeicDB.getTodayLog();
    const plan = window.ToeicVocab.calculateDailyPlan(allVocab, settings, todayLog);
    const summary = window.ToeicVocab.getSummaryStats(allVocab);
    const analytics = aggregateExamAnalytics(examRecords);

    // 1. 考試倒數
    if ($('dash-countdown')) {
      $('dash-countdown').textContent = `${plan.daysLeft} 天`;
    }
    if ($('dash-exam-date')) {
      $('dash-exam-date').textContent = `目標考試日：${settings.examDate}（有效衝刺 ${plan.effectiveDays} 天）`;
    }

    // 2. 分數目標進度條
    const curScore = Number(settings.currentScore) || 450;
    const tgtScore = Number(settings.targetScore) || 900;
    if ($('dash-current-score')) $('dash-current-score').textContent = String(curScore);
    if ($('dash-target-score')) $('dash-target-score').textContent = String(tgtScore);
    if ($('dash-score-bar')) {
      const pct = Math.min(100, Math.max(5, Math.round((curScore / Math.max(1, tgtScore)) * 100)));
      $('dash-score-bar').style.width = `${pct}%`;
    }

    // 3. 今日讀書分鐘
    const todayMin = Math.floor((todayLog.studySeconds || 0) / 60);
    if ($('dash-today-minutes')) {
      $('dash-today-minutes').textContent = `${todayMin} / ${plan.dailyMinutes} 分`;
    }
    if ($('dash-minutes-bar')) {
      const minPct = Math.min(100, Math.round((todayMin / Math.max(1, plan.dailyMinutes)) * 100));
      $('dash-minutes-bar').style.width = `${minPct}%`;
    }

    // 4. 時間不足提醒（絕不硬塞）
    const warnEl = $('dash-quota-warning');
    if (warnEl) {
      if (plan.warningText) {
        warnEl.textContent = plan.warningText;
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
        warnEl.textContent = '';
      }
    }

    // 5. 今日新字與到期複習進度
    const doneNew = todayLog.newLearned || 0;
    const goalNew = plan.recommendedNewToday;
    if ($('dash-today-new')) $('dash-today-new').textContent = `${doneNew} / ${goalNew} 字`;
    if ($('dash-new-bar')) {
      const p = goalNew > 0 ? Math.min(100, Math.round((doneNew / goalNew) * 100)) : (doneNew > 0 ? 100 : 0);
      $('dash-new-bar').style.width = `${p}%`;
    }

    const doneRev = todayLog.reviewed || 0;
    const goalRev = plan.totalReviewsForDay;
    if ($('dash-today-review')) $('dash-today-review').textContent = `${doneRev} / ${goalRev} 字`;
    if ($('dash-review-bar')) {
      const p = goalRev > 0 ? Math.min(100, Math.round((doneRev / goalRev) * 100)) : (doneRev > 0 ? 100 : 0);
      $('dash-review-bar').style.width = `${p}%`;
    }

    // 6. 總記憶進度（詞頭與三層細分）
    if ($('dash-mastered-count')) {
      $('dash-mastered-count').textContent = `${summary.totalMastered} / ${summary.totalHeadwords}`;
    }
    if ($('dash-total-vocab-bar')) {
      const vPct = summary.totalHeadwords > 0
        ? Math.round((summary.totalMastered / summary.totalHeadwords) * 100)
        : 0;
      $('dash-total-vocab-bar').style.width = `${vPct}%`;
    }
    if ($('dash-core-progress')) {
      $('dash-core-progress').textContent = `核心層（NGSL＋TSL）：${summary.coreMastered} / ${summary.coreTotal}`;
    }
    if ($('dash-extra-progress')) {
      $('dash-extra-progress').textContent = `補充層（YouTube 高頻）：${summary.extraMastered} / ${summary.extraTotal}`;
    }
    if ($('dash-derived-count')) {
      $('dash-derived-count').textContent = `附屬衍生字總數：${summary.derivedTotal} 字（併於詞頭卡背）`;
    }

    // 7. 智慧「建議優先加強項目」
    const recEl = $('dash-recommendations');
    if (recEl) {
      const tips = [];

      if (summary.totalHeadwords === 0) {
        tips.push('尚未匯入單字庫：建議先到「單字庫」點「載入內建體驗字庫」體驗流程，再匯入 NGSL 1.2 與 TSL 1.2 核心字表。');
      } else {
        const hasSkipped = allVocab.some((w) => w.skippedByPlacement);
        if (!hasSkipped && summary.coreTotal - summary.coreMastered >= 20) {
          tips.push('還沒做過「NGSL 分級測驗」：建議先抽測各頻率段，把已經認識的基礎字直接跳過，把時間留給不熟的高頻商務字。');
        }
        if (plan.dueReviewCount > 0) {
          tips.push(`今日尚有 ${plan.dueReviewCount} 個到期複習單字，建議先打開「閃卡記憶」清掉複習，避免遺忘曲線滑落。`);
        }
      }

      const topForgotten = getTop20Forgotten(allVocab);
      if (topForgotten.length > 0) {
        const top3 = topForgotten.slice(0, 3).map((w) => w.word).join('、');
        tips.push(`高頻遺忘字提醒：「${top3}」已多次忘記，可在閃卡切換「最常忘記單字特訓」集中強化。`);
      }

      if (analytics.partList.length > 0) {
        const weakest = analytics.partList[0];
        tips.push(`目前最弱大題：${weakest.name}（累積正確率 ${weakest.accuracy}%，${weakest.correct}/${weakest.total} 題），建議用單 Part 練習加強精聽或閱讀速度。`);
      } else {
        tips.push('尚未有模擬考紀錄：建議到「聽力與模擬考」載入原創體驗題組，或匯入官方題本 MP3 用答案卡實戰一回。');
      }

      if (analytics.reasonList.length > 0) {
        const topReason = analytics.reasonList[0];
        tips.push(`最高頻錯因：「${topReason.name}」（累積 ${topReason.count} 次），檢討錯題時請優先針對此項補強。`);
      }

      recEl.innerHTML = tips.map((t) => `<li>${window.ToeicUtils.escapeHtml(t)}</li>`).join('');
    }
  }

  /* =========================================================
   * 三、原生 Canvas 繪圖函式（長條圖 ＋ 分數趨勢折線圖）
   * ========================================================= */

  /**
   * 繪製簡潔紙本風格長條圖（支援高解析螢幕不模糊）
   */
  function drawBarChart(canvasId, labels, values, barColor, unitLabel) {
    const canvas = $(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const logicalW = Number(canvas.getAttribute('width')) || 520;
    const logicalH = Number(canvas.getAttribute('height')) || 220;

    canvas.width = logicalW * dpr;
    canvas.height = logicalH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 清空背景
    ctx.clearRect(0, 0, logicalW, logicalH);

    const pad = { top: 24, right: 16, bottom: 32, left: 42 };
    const plotW = logicalW - pad.left - pad.right;
    const plotH = logicalH - pad.top - pad.bottom;

    const maxVal = Math.max(5, ...values);

    // 水平參考線與 Y 軸刻度
    ctx.strokeStyle = '#e5e0d4';
    ctx.fillStyle = '#626973';
    ctx.font = '11px "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const v = Math.round((maxVal / steps) * i);
      const y = pad.top + plotH - (plotH * i) / steps;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(logicalW - pad.right, y);
      ctx.stroke();
      ctx.fillText(String(v), pad.left - 6, y);
    }

    // 單位標籤
    ctx.textAlign = 'left';
    ctx.fillText(unitLabel, pad.left, 11);

    // 畫每一根長條
    const slotW = plotW / Math.max(1, labels.length);
    const barW = Math.max(8, Math.min(24, slotW * 0.62));

    labels.forEach((lbl, idx) => {
      const val = values[idx] || 0;
      const barH = maxVal > 0 ? (val / maxVal) * plotH : 0;
      const x = pad.left + idx * slotW + (slotW - barW) / 2;
      const y = pad.top + plotH - barH;

      // 長條本體
      ctx.fillStyle = val > 0 ? barColor : '#e5e0d4';
      ctx.fillRect(x, y, barW, Math.max(2, barH));

      // 數值文字（大於 0 才標註）
      if (val > 0) {
        ctx.fillStyle = '#22252a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(String(val), x + barW / 2, y - 3);
      }

      // X 軸日期（14 天隔日顯示避免重疊）
      if (idx % 2 === 0 || idx === labels.length - 1) {
        ctx.fillStyle = '#626973';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(lbl, x + barW / 2, pad.top + plotH + 8);
      }
    });
  }

  /**
   * 繪製模擬考分數趨勢折線圖（總分／聽力／閱讀）
   */
  function drawExamTrendChart(canvasId, examRecords) {
    const canvas = $(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const logicalW = Number(canvas.getAttribute('width')) || 1040;
    const logicalH = Number(canvas.getAttribute('height')) || 240;

    canvas.width = logicalW * dpr;
    canvas.height = logicalH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, logicalW, logicalH);

    // 依時間由舊到新排序，取最近 12 次有總分的測驗
    const valid = (examRecords || [])
      .filter((r) => r.estTotal !== null && r.estTotal !== undefined)
      .slice()
      .sort((a, b) => (a.createdAt || a.date || '').localeCompare(b.createdAt || b.date || ''))
      .slice(-12);

    if (valid.length === 0) {
      ctx.fillStyle = '#626973';
      ctx.font = '14px "Microsoft JhengHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('尚未有模擬考或答案卡成績紀錄，完成第一次測驗後將自動繪製分數趨勢圖。', logicalW / 2, logicalH / 2);
      return;
    }

    const pad = { top: 30, right: 28, bottom: 36, left: 48 };
    const plotW = logicalW - pad.left - pad.right;
    const plotH = logicalH - pad.top - pad.bottom;

    // 參考刻度 0 ~ 990
    const yTicks = [0, 300, 450, 600, 750, 900, 990];
    ctx.font = '11px "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    yTicks.forEach((tick) => {
      const y = pad.top + plotH - (tick / 990) * plotH;
      ctx.strokeStyle = tick === 900 ? '#e08b46' : '#e5e0d4';
      ctx.setLineDash(tick === 900 ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(logicalW - pad.right, y);
      ctx.stroke();

      ctx.fillStyle = tick === 900 ? '#c26a2e' : '#626973';
      ctx.fillText(tick === 900 ? '900 目標' : String(tick), pad.left - 6, y);
    });
    ctx.setLineDash([]);

    // 圖例
    const legend = [
      { label: '總分粗估', color: '#2c4a7c' },
      { label: '聽力粗估', color: '#2e7d5b' },
      { label: '閱讀粗估', color: '#c26a2e' }
    ];
    let lx = pad.left;
    ctx.textAlign = 'left';
    legend.forEach((item) => {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, 8, 12, 10);
      ctx.fillStyle = '#22252a';
      ctx.fillText(item.label, lx + 16, 13);
      lx += 92;
    });

    // 計算每個資料點的 X 座標
    const getX = (idx) => {
      if (valid.length === 1) return pad.left + plotW / 2;
      return pad.left + (plotW * idx) / (valid.length - 1);
    };
    const getY = (score) => pad.top + plotH - (Math.min(990, Math.max(0, score)) / 990) * plotH;

    // 畫折線共用函式
    const drawSeries = (getter, color, showLabels) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      let started = false;

      valid.forEach((rec, idx) => {
        const val = getter(rec);
        if (val === null || val === undefined) return;
        const x = getX(idx);
        const y = getY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.stroke();

      // 節點圓點與數值
      valid.forEach((rec, idx) => {
        const val = getter(rec);
        if (val === null || val === undefined) return;
        const x = getX(idx);
        const y = getY(val);

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();

        if (showLabels) {
          ctx.fillStyle = color;
          ctx.font = 'bold 11px "Microsoft JhengHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(String(val), x, y - 7);
        }
      });
    };

    drawSeries((r) => r.estListening, '#2e7d5b', false);
    drawSeries((r) => r.estReading, '#c26a2e', false);
    drawSeries((r) => r.estTotal, '#2c4a7c', true);

    // X 軸日期標籤
    ctx.fillStyle = '#626973';
    ctx.font = '11px "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    valid.forEach((rec, idx) => {
      const lbl = (rec.date || '').slice(5) || `#${idx + 1}`;
      ctx.fillText(lbl, getX(idx), pad.top + plotH + 10);
    });
  }

  /* =========================================================
   * 四、學習統計頁完整渲染（renderStatsPage）
   * ========================================================= */

  function renderStatsPage(allVocab, examRecords) {
    const logs = window.ToeicDB.getDailyLogs();
    const summary = window.ToeicVocab.getSummaryStats(allVocab);
    const analytics = aggregateExamAnalytics(examRecords);

    // 1. 頂部四張 KPI 卡片
    const totalSec = Object.values(logs).reduce((sum, item) => sum + (item.studySeconds || 0), 0);
    const totalHours = (totalSec / 3600).toFixed(1);
    const avgDays = computeAvgDaysToMaster(allVocab);

    if ($('stat-total-hours')) $('stat-total-hours').textContent = `${totalHours} 小時`;
    if ($('stat-total-mastered')) $('stat-total-mastered').textContent = `${summary.totalMastered} 字`;
    if ($('stat-avg-days')) $('stat-avg-days').textContent = avgDays !== null ? `${avgDays} 天` : '尚無樣本';
    if ($('stat-exam-count')) $('stat-exam-count').textContent = `${examRecords.length} 次`;

    // 2. 近 14 日學習時間 & 每日熟記字數長條圖
    const dates = getRecentDates(14);
    const shortLabels = dates.map((d) => d.slice(5)); // MM-DD
    const studyMinutesArr = dates.map((d) => Math.round(((logs[d]?.studySeconds) || 0) / 60));
    const masteredArr = dates.map((d) => (logs[d]?.masteredCount) || 0);

    drawBarChart('chart-study-time', shortLabels, studyMinutesArr, '#2c4a7c', '分鐘');
    drawBarChart('chart-mastered', shortLabels, masteredArr, '#2e7d5b', '熟記字數');

    // 3. 模擬考分數趨勢圖
    drawExamTrendChart('chart-exam-trend', examRecords);

    // 4. 各 Part 正確率排行（最弱優先）
    const weakPartsEl = $('stat-weak-parts');
    if (weakPartsEl) {
      if (analytics.partList.length === 0) {
        weakPartsEl.innerHTML = `<p class="muted">尚無各 Part 作答統計。</p>`;
      } else {
        weakPartsEl.innerHTML = `
          <div class="muted" style="margin-bottom:8px;">依累積正確率由低到高排序（優先補強排最前面的大題）：</div>
          ${analytics.partList.map((p) => `
            <div style="margin-bottom:10px;">
              <div class="task-row">
                <span><strong>${window.ToeicUtils.escapeHtml(p.name)}</strong></span>
                <span>${p.correct} / ${p.total}（<strong>${p.accuracy}%</strong>）</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${p.accuracy >= 80 ? 'fill-green' : p.accuracy >= 60 ? 'fill-amber' : ''}" style="width:${p.accuracy}%;"></div>
              </div>
            </div>
          `).join('')}
        `;
      }
    }

    // 5. 六大錯因累積統計
    const reasonsEl = $('stat-error-reasons');
    if (reasonsEl) {
      if (analytics.reasonList.length === 0) {
        reasonsEl.innerHTML = `<p class="muted">尚未標記任何錯題原因（交卷後勾選錯因並儲存即可累積分析）。</p>`;
      } else {
        const maxCnt = analytics.reasonList[0].count || 1;
        reasonsEl.innerHTML = `
          <div class="muted" style="margin-bottom:8px;">累積最常發生的錯題原因：</div>
          ${analytics.reasonList.map((r) => `
            <div style="margin-bottom:8px;">
              <div class="task-row">
                <span>${window.ToeicUtils.escapeHtml(r.name)}</span>
                <strong>${r.count} 次</strong>
              </div>
              <div class="progress-track">
                <div class="progress-fill fill-amber" style="width:${Math.round((r.count / maxCnt) * 100)}%;"></div>
              </div>
            </div>
          `).join('')}
        `;
      }
    }

    // 6. 最常忘記 Top 20 單字
    const top20El = $('stat-top20-words');
    if (top20El) {
      const top20 = getTop20Forgotten(allVocab);
      if (top20.length === 0) {
        top20El.innerHTML = `<li class="muted">目前沒有遺忘紀錄，背閃卡時按「1 忘記」會自動收錄進這裡。</li>`;
      } else {
        top20El.innerHTML = top20.map((w) => `
          <li>
            <strong>${window.ToeicUtils.escapeHtml(w.word)}</strong>
            — ${window.ToeicUtils.escapeHtml(w.toeicMeaning || w.zh || '')}
            <span class="badge badge-special">錯 ${w.errorCount} 次</span>
          </li>
        `).join('');
      }
    }
  }

  /* =========================================================
   * 五、統一刷新入口與事件綁定
   * ========================================================= */

  async function renderAll() {
    const [allVocab, examRecords, skimmingCount] = await Promise.all([
      window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB),
      window.ToeicDB.getAll(window.ToeicDB.STORES.EXAM_RECORDS),
      window.ToeicDB.count(window.ToeicDB.STORES.SKIMMING)
    ]);

    renderDashboard(allVocab, examRecords);
    renderStatsPage(allVocab, examRecords);

    if ($('skimming-count')) {
      $('skimming-count').textContent = String(Math.max(0, skimmingCount - (window.ToeicDictation ? 1 : 0)));
    }
  }

  function bindEvents() {
    // 「用閃卡特訓」Top 20 最常忘記單字
    $('btn-practice-top20')?.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('toeic:navigate', { detail: { page: 'flashcard' } }));
      window.ToeicFlashcard?.openWithMode('weak');
    });
  }

  async function init() {
    bindEvents();
    await renderAll();
  }

  window.ToeicStats = {
    init,
    renderAll
  };
})();
