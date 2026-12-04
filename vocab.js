/* =========================================================
 * vocab.js — 單字庫管理、CSV 匯入、衍生字歸併、NGSL 分級測驗與每日配額試算
 * ---------------------------------------------------------
 * 用途說明：
 * 1. 管理三層單字架構：核心層（NGSL 1.2 + TSL 1.2）、衍生字層（併入詞頭背面）、
 *    補充層（YouTube 多益高頻字與來源影片標記）。
 * 2. 解析 RFC 4180 標準 CSV，同時相容 12 欄完整格式與 NGSL/TSL 原檔匯入。
 * 3. 實作「NGSL 頻率分段抽測」，將已知單字直接標記熟記並從排程跳過。
 * 4. 依「每日讀書分鐘數」反推每日新字上限（新字約 1 分鐘、複習約 10 秒），
 *    時間不足時輸出友善提醒，絕不硬塞超出負荷的字數。
 * 5. 內建「每批 200 字 AI 補資料提示詞」與體驗字庫，方便立即測試。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const PAGE_SIZE = 50; // 表格每頁顯示筆數（確保 7,500+ 字仍流暢不卡頓）

  /* =========================================================
   * 一、每批 200 字 AI 補單字資料提示詞（一鍵複製用）
   * ========================================================= */
  const AI_VOCAB_PROMPT = `你是一位專業多益（TOEIC）教學專家，請幫我把下方提供的單字清單（本批約 200 字）補齊資料，輸出成「標準 UTF-8 CSV」格式，讓我直接匯入「多益 900 衝刺」App。

【嚴格欄位格式（共 12 欄，第一行必須是以下英文標題，不可增減欄位）】
word,layer,source,rank,pos,zh,toeicMeaning,toeicFlag,example,exampleZh,collocation,category

【各欄位填寫規則】
1. word：英文單字或片語（全小寫，專有名詞除外）。
2. layer：只能填 core、derived、extra 其中之一。
   - core：NGSL 1.2 或 TSL 1.2 詞頭。
   - derived：核心字的常考衍生字（名詞／形容詞／副詞形），匯入 App 時會自動併入詞頭卡片背面。
   - extra：核心層未收錄、但 YouTube 多益教學影片常考的單字或片語。
3. source：
   - core 請填 "NGSL 1.2" 或 "TSL 1.2"。
   - derived 請務必填 "詞頭:原形詞頭"（例如 "詞頭:reserve"），讓程式精準合併到對應詞頭背面。
   - extra 請填來源 YouTube 頻道與影片標題（例如 "YT: 雪薇英文 - 多益必考單字"）。
4. rank：數字排名（若下方清單已附 rank 與 source 請原樣保留；NGSL 為 1~2809；TSL 為 2810 起；extra 填 5001 起；derived 填 0）。
5. pos：詞性簡寫（n. / v. / adj. / adv. / phr.）。
6. zh：一般日常中文意思（簡潔 2~8 字）。
7. toeicMeaning：多益商務情境最常考的中文意思（優先寫考場核心義）。
8. toeicFlag：若多益意思與日常意思明顯不同（例如 board=董事會/登機、reserve=預約、plant=工廠、address=演說/處理），填 TRUE；否則填 FALSE。
9. example：1 句貼近新制多益商務情境的英文例句（10~18 字，不可抄襲真實考題）。
10. exampleZh：例句的自然繁體中文翻譯。
11. collocation：2~3 個多益最常考的搭配詞，用「 / 」分隔（例如 "make a reservation / reserve a room"）。
12. category：情境分類（辦公行政／會議簡報／財務預算／人事招募／物流採購／旅遊差勤／客服行銷／設施維護）。

【輸出注意事項】
- 任何欄位內容若包含逗號（,）或雙引號（"），請務必用雙引號 "" 包起來。
- 請直接把整份 CSV 放在單一程式碼區塊內，不要在中間穿插解說文字，方便我直接存成 .csv 匯入。
- 若為核心字，請順便為常考詞性變化補上 1~2 列 layer=derived 的衍生字（並於 source 填寫 詞頭:原字）。

以下是本批待處理的單字清單（請貼在下方）：
[在此貼上 200 個單字]`;

  /* =========================================================
   * 二、內建體驗字庫（含核心層、衍生字、YouTube 補充層、多益特殊義）
   * ========================================================= */
  const SAMPLE_VOCAB_CSV = `word,layer,source,rank,pos,zh,toeicMeaning,toeicFlag,example,exampleZh,collocation,category
board,core,NGSL 1.2,120,n./v.,木板,董事會；登機／搭車,TRUE,"The board of directors approved the annual expansion plan.",董事會批准了年度擴張計畫。,"board of directors / board a flight / on board",會議簡報
address,core,NGSL 1.2,185,v.,地址,處理（問題）；向…發表演說,TRUE,"The manager will address the staffing shortage at Friday's meeting.",經理將在週五的會議上處理人力短缺問題。,"address an issue / address the audience",會議簡報
account,core,NGSL 1.2,210,n.,帳號,客戶；帳目；說明,TRUE,"Ms. Lin manages three major corporate accounts in Taipei.",林小姐負責管理台北的三個主要企業客戶。,"corporate account / take into account / account for",財務預算
plant,core,NGSL 1.2,340,n.,植物,工廠；發電廠,TRUE,"Safety inspectors visited the manufacturing plant last Tuesday.",安全檢查員上週二視察了這座製造工廠。,"manufacturing plant / assembly plant",設施維護
quarter,core,NGSL 1.2,410,n.,四分之一,季度（三個月）,TRUE,"Sales revenue grew by twelve percent in the third quarter.",第三季的銷售營收成長了百分之十二。,"third quarter / quarterly report",財務預算
quarterly,derived,詞頭:quarter,0,adj./adv.,每四分之一,每季的；按季地,FALSE,"All branch managers must attend the quarterly budget review.",所有分店經理都必須出席每季預算審查。,"quarterly review / quarterly earnings",財務預算
reserve,core,NGSL 1.2,520,v./n.,保留,預約（會議室／座位）；儲備金,TRUE,"Please reserve the conference room before noon.",請在中午前預約會議室。,"reserve a table / in reserve",辦公行政
reservation,derived,詞頭:reserve,0,n.,保留,預訂；預約紀錄,FALSE,"I would like to confirm my hotel reservation for October.",我想確認我十月份的飯店預訂。,"make a reservation / confirm a reservation",旅遊差勤
issue,core,NGSL 1.2,590,v./n.,議題,核發（證件／發票）；發行；問題,TRUE,"The billing department will issue a full refund within five days.",帳務部門將在五天內核發全額退款。,"issue a refund / issue a permit / technical issue",客服行銷
post,core,NGSL 1.2,680,n./v.,柱子；貼文,職位；公告；郵寄,TRUE,"The company posted the job opening on its career portal.",公司將該職缺公告在招募網站上。,"vacant post / post a notice",人事招募
minute,core,NGSL 1.2,760,n.,分鐘,會議紀錄（常用複數 minutes）,TRUE,"Could you distribute the meeting minutes to everyone today?",你今天能把會議紀錄分發給大家嗎？,"meeting minutes / take the minutes",會議簡報
maintain,core,NGSL 1.2,890,v.,維持,保養維修；維持（設備／品質）,FALSE,"Technicians regularly maintain all elevators in the complex.",技師定期保養大樓內的所有電梯。,"maintain equipment / maintain standards",設施維護
maintenance,derived,詞頭:maintain,0,n.,維持,維護；維修作業,FALSE,"The website will be offline tonight for scheduled maintenance.",網站今晚將因排定維修而暫停服務。,"scheduled maintenance / maintenance crew",設施維護
submit,core,NGSL 1.2,1120,v.,服從,提交（報告／申請／報帳）,TRUE,"Employees must submit travel expense receipts by Friday.",員工必須在週五前提交差旅費用收據。,"submit a proposal / submit an application",辦公行政
submission,derived,詞頭:submit,0,n.,服從,提交；遞交的文件,FALSE,"The deadline for grant submissions has been extended.",補助申請的提交截止日已經延長。,"submission deadline / online submission",辦公行政
confirm,core,NGSL 1.2,1260,v.,證實,確認（行程／訂單／出席）,FALSE,"Please reply to confirm your attendance at the seminar.",請回覆以確認您是否出席研討會。,"confirm attendance / confirm an order",辦公行政
confirmation,derived,詞頭:confirm,0,n.,證實,確認函；確認編號,FALSE,"You will receive a confirmation e-mail shortly after payment.",付款後您很快就會收到確認電子郵件。,"confirmation number / written confirmation",客服行銷
accommodate,core,TSL 1.2,2850,v.,容納,容納（人數）；配合（需求／行程）,TRUE,"The main auditorium can accommodate up to four hundred guests.",主禮堂最多可容納四百名賓客。,"accommodate a request / accommodate guests",會議簡報
accommodation,derived,詞頭:accommodate,0,n.,調適,住宿；膳宿安排,FALSE,"The registration fee does not include hotel accommodation.",報名費不包含飯店住宿。,"hotel accommodation / arrange accommodation",旅遊差勤
reimburse,core,TSL 1.2,2940,v.,償還,報銷；退還墊付款項,FALSE,"The firm will reimburse you for all approved travel expenses.",公司將為您報銷所有經核准的差旅費。,"reimburse expenses / fully reimburse",財務預算
reimbursement,derived,詞頭:reimburse,0,n.,償還,報銷款項；核銷申請,FALSE,"Attach your original receipts to the reimbursement form.",請將收據正本附在報銷申請單上。,"reimbursement form / request reimbursement",財務預算
renovation,core,TSL 1.2,3020,n.,翻新,裝修；整修工程,FALSE,"The lobby is closed for renovation until next Monday.",大廳因整修工程將關閉至下週一。,"undergo renovation / office renovation",設施維護
itinerary,core,TSL 1.2,3150,n.,路線,詳細行程表（差旅必考）,FALSE,"Ms. Chen e-mailed the updated travel itinerary to the client.",陳小姐已將更新後的旅遊行程表寄給客戶。,"travel itinerary / revised itinerary",旅遊差勤
invoice,core,TSL 1.2,3210,n./v.,發票,請款單；開立帳單,FALSE,"Payment is due within thirty days of the invoice date.",款項須於請款單日期起三十天內支付。,"issue an invoice / overdue invoice",財務預算
merchandise,core,TSL 1.2,3340,n.,商品,貨物；商店販售商品（不可數）,FALSE,"Defective merchandise may be returned within fourteen days.",瑕疵商品可在十四天內辦理退貨。,"defective merchandise / display merchandise",物流採購
customs declaration,extra,YT: 雪薇英文 - 多益聽力精聽對話題實戰,5001,phr.,海關申報,海關申報單（國際郵寄／出入境高頻）,FALSE,"For international shipping, please fill out a customs declaration form.",國際寄件請填寫海關申報表。,"customs declaration form / clear customs",物流採購
rack,extra,YT: 雪薇英文 - 多益聽力精聽對話題實戰,5002,n.,架子,置物架；展示架（Part 1/3 高頻）,FALSE,"The shipping forms are on the rack next to the scale.",寄件表格就在磅秤旁的架子上。,"display rack / brochure rack",物流採購
divert,extra,YT: Carol Bai - Day 145 機場緊急應變公告,5003,v.,轉移,（航班／交通）改道、轉降,FALSE,"Heavy fog forced the airline to divert two incoming flights.",濃霧迫使航空公司將兩架進場班機轉降。,"divert a flight / divert traffic",旅遊差勤
push back,extra,YT: Smart Learning Lab - Part 3 & 4 秒答捷徑,5004,phr.,推回,延後、推遲（會議／截止時間）,TRUE,"We need to push the team meeting back to four o'clock.",我們必須把團隊會議延後到四點鐘。,"push back a deadline / push back a meeting",會議簡報
fill out,extra,YT: 雪薇英文 - 多益聽力精聽對話題實戰,5005,phr.,填滿,填寫（表格／問卷）,FALSE,"Applicants should fill out both sides of the registration form.",申請者應填寫報名表的正反兩面。,"fill out a form / fill out a survey",辦公行政`;

  /* =========================================================
   * 三、內部狀態
   * ========================================================= */
  let vocabCache = [];       // 目前 IndexedDB 中的所有詞頭（快取於記憶體）
  let currentPage = 1;       // 表格分頁頁碼
  let placementState = null; // NGSL 分級測驗進行中狀態

  /* =========================================================
   * 四、RFC 4180 標準 CSV 解析器
   * ========================================================= */

  /**
   * 將 CSV 文字解析為二維陣列（正確處理雙引號內的逗號與換行）
   */
  function parseCsvText(text) {
    const clean = String(text || '').replace(/^\uFEFF/, ''); // 去除 UTF-8 BOM
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const next = clean[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(cell.trim());
          cell = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(cell.trim());
          if (row.some((c) => c !== '')) rows.push(row);
          row = [];
          cell = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(cell.trim());
          if (row.some((c) => c !== '')) rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }

    if (cell !== '' || row.length > 0) {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
    }

    return rows;
  }

  /**
   * 解析單字層級字串
   */
  function normalizeLayer(raw) {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'derived' || val === '衍生' || val === '衍生字') return 'derived';
    if (val === 'extra' || val === '補充' || val === '補充層') return 'extra';
    return 'core';
  }

  /**
   * 解析布林標記（toeicFlag）
   */
  function parseBoolFlag(raw) {
    const val = String(raw || '').trim().toLowerCase();
    return ['true', '1', 'yes', 'y', '是', '特殊', 'special'].includes(val);
  }

  /**
   * 從衍生字的 source 或字首自動尋找對應詞頭
   */
  function findParentHeadword(derivedObj, headwordMap) {
    // 1. 優先看顯式 headword 欄位
    if (derivedObj.headword) {
      const key = derivedObj.headword.toLowerCase().trim();
      if (headwordMap.has(key)) return headwordMap.get(key);
    }

    // 2. 檢查 source 是否寫了「詞頭:xxx」或「headword:xxx」
    const srcMatch = String(derivedObj.source || '').match(/(?:詞頭|headword|parent)\s*[:：]\s*([a-zA-Z\s'-]+)/i);
    if (srcMatch) {
      const key = srcMatch[1].toLowerCase().trim();
      if (headwordMap.has(key)) return headwordMap.get(key);
    }

    // 3. 自動字根前綴比對（取最長符合的既有詞頭）
    const w = derivedObj.word.toLowerCase();
    let best = null;
    let bestLen = 0;
    for (const [k, rec] of headwordMap.entries()) {
      if (k.length < 3 || k === w) continue;
      // 去掉常見字尾 e / y 後做前綴比對（如 reserve -> reservation）
      const stem = k.replace(/[ey]$/, '');
      if (stem.length >= 3 && w.startsWith(stem) && stem.length > bestLen) {
        best = rec;
        bestLen = stem.length;
      }
    }
    return best;
  }

  /**
   * 建構一筆標準的詞頭單字物件（含 SM-2 初始欄位）
   */
  function createWordRecord(fields, existing = null) {
    const normWord = fields.word.trim();
    const id = existing ? existing.id : `w_${normWord.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;

    return {
      id,
      word: normWord,
      layer: fields.layer || (existing ? existing.layer : 'core'),
      source: fields.source || (existing ? existing.source : 'NGSL 1.2 / TSL 1.2 (CC BY-SA 4.0)'),
      rank: Number(fields.rank) || (existing ? existing.rank : 9999),
      pos: fields.pos || (existing ? existing.pos : ''),
      zh: fields.zh || (existing ? existing.zh : ''),
      toeicMeaning: fields.toeicMeaning || fields.zh || (existing ? existing.toeicMeaning : ''),
      toeicFlag: fields.toeicFlag !== undefined ? fields.toeicFlag : (existing ? existing.toeicFlag : false),
      example: fields.example || (existing ? existing.example : ''),
      exampleZh: fields.exampleZh || (existing ? existing.exampleZh : ''),
      collocation: fields.collocation || (existing ? existing.collocation : ''),
      category: fields.category || (existing ? existing.category : '一般商務'),
      // 衍生字陣列（全部合併在詞頭卡片背面，不重複計算卡片數）
      derivedWords: existing && Array.isArray(existing.derivedWords) ? existing.derivedWords.slice() : [],

      // SM-2 間隔重複與記憶統計欄位（重複匯入時保留原進度！）
      status: existing ? existing.status : 'new', // 'new' | 'learning' | 'mastered'
      interval: existing ? existing.interval : 0,
      easeFactor: existing ? existing.easeFactor : 2.5,
      repetitions: existing ? existing.repetitions : 0,
      nextReviewDate: existing ? existing.nextReviewDate : '',
      firstStudiedAt: existing ? existing.firstStudiedAt : '',
      masteredAt: existing ? existing.masteredAt : '',
      daysToMaster: existing ? existing.daysToMaster : null,
      reviewCount: existing ? existing.reviewCount : 0,
      errorCount: existing ? existing.errorCount : 0,
      skippedByPlacement: existing ? !!existing.skippedByPlacement : false
    };
  }

  /* =========================================================
   * 五、核心匯入流程（支援 12 欄格式 ＋ 原始 NGSL/TSL CSV）
   * ========================================================= */

  async function importCsvText(csvText, defaultSource = '', opts = {}) {
    const rows = parseCsvText(csvText);
    if (rows.length === 0) {
      throw new Error('CSV 內容是空的，請確認檔案。');
    }

    // 自動掃描前 20 行尋找標題列（容許官網 Excel 轉 CSV 時頂部保留說明或版權列）
    let headerRowIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const lowered = rows[i].map((c) => c.toLowerCase().trim());
      if (lowered.includes('word') || lowered.includes('lemma')) {
        headerRowIdx = i;
        break;
      }
    }

    let headers = [];
    let dataRows = rows;
    if (headerRowIdx !== -1) {
      headers = rows[headerRowIdx].map((c) => c.toLowerCase().trim());
      dataRows = rows.slice(headerRowIdx + 1);
    } else {
      // 找不到標題列時預設為單欄單字清單（相容純字表）
      headers = ['word'];
    }

    const colIdx = (names) => {
      for (const n of names) {
        const idx = headers.indexOf(n);
        if (idx !== -1) return idx;
      }
      return -1;
    };

    const idxWord = colIdx(['word', 'lemma']);
    if (idxWord === -1) {
      throw new Error('找不到 word（或 lemma）欄位，請下載範本 CSV 確認欄位名稱。');
    }

    const idxLayer = colIdx(['layer']);
    const idxSource = colIdx(['source']);
    const idxRank = colIdx(['rank', 'sfi rank', 'freq rank', 'frequency rank', 'ngsl rank', 'tsl rank', 'order', 'index']);
    const idxPos = colIdx(['pos', 'part of speech']);
    const idxZh = colIdx(['zh', 'meaning', 'chinese']);
    const idxToeicMeaning = colIdx(['toeicmeaning', 'toeic_meaning']);
    const idxToeicFlag = colIdx(['toeicflag', 'toeic_flag']);
    const idxExample = colIdx(['example', 'sentence']);
    const idxExampleZh = colIdx(['examplezh', 'example_zh']);
    const idxCollocation = colIdx(['collocation', 'collocations']);
    const idxCategory = colIdx(['category', 'topic']);
    const idxHeadword = colIdx(['headword', 'parent']);

    // 讀取現有資料庫，建立小寫 word -> 紀錄對照表
    const existingList = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
    const headwordMap = new Map();
    existingList.forEach((rec) => {
      headwordMap.set(rec.word.toLowerCase(), rec);
    });

    const pendingDerived = [];
    let addedCount = 0;
    let updatedCount = 0;

    // 第一階段：先處理所有詞頭（core / extra）
    dataRows.forEach((r, rowIdx) => {
      const word = (r[idxWord] || '').trim();
      if (!word) return;

      const layer = idxLayer !== -1 ? normalizeLayer(r[idxLayer]) : 'core';
      const rawSource = idxSource !== -1 ? (r[idxSource] || '').trim() : '';
      const rawRank = idxRank !== -1 ? Number(r[idxRank]) : 0;

      const fields = {
        word,
        layer,
        source: rawSource || defaultSource || (layer === 'core' ? 'NGSL 1.2 / TSL 1.2 (CC BY-SA 4.0)' : '自訂匯入'),
        rank: rawRank > 0 ? rawRank : (layer === 'core' ? rowIdx + 1 : 5000 + rowIdx + 1),
        pos: idxPos !== -1 ? (r[idxPos] || '') : '',
        zh: idxZh !== -1 ? (r[idxZh] || '') : '',
        toeicMeaning: idxToeicMeaning !== -1 ? (r[idxToeicMeaning] || '') : '',
        toeicFlag: idxToeicFlag !== -1 ? parseBoolFlag(r[idxToeicFlag]) : undefined,
        example: idxExample !== -1 ? (r[idxExample] || '') : '',
        exampleZh: idxExampleZh !== -1 ? (r[idxExampleZh] || '') : '',
        collocation: idxCollocation !== -1 ? (r[idxCollocation] || '') : '',
        category: idxCategory !== -1 ? (r[idxCategory] || '') : '',
        headword: idxHeadword !== -1 ? (r[idxHeadword] || '') : ''
      };

      if (layer === 'derived') {
        pendingDerived.push(fields);
        return;
      }

      const key = word.toLowerCase();
      const existing = headwordMap.get(key) || null;
      // 只補缺少的字：已存在的單字完全不動（保留使用者進度與自行修改的內容）
      if (existing && opts.onlyMissing) return;
      const merged = createWordRecord(fields, existing);
      headwordMap.set(key, merged);

      if (existing) updatedCount++;
      else addedCount++;
    });

    // 第二階段：將衍生字合併至對應詞頭卡片的背面（不另外建立卡片）
    let derivedAttached = 0;
    let derivedUnmatched = 0;

    pendingDerived.forEach((d) => {
      const parent = findParentHeadword(d, headwordMap);
      if (!parent) {
        derivedUnmatched++;
        return;
      }
      const list = parent.derivedWords || [];
      const existsIdx = list.findIndex((item) => item.word.toLowerCase() === d.word.toLowerCase());
      const entry = {
        word: d.word,
        pos: d.pos,
        zh: d.zh,
        toeicMeaning: d.toeicMeaning || d.zh,
        collocation: d.collocation,
        example: d.example,
        exampleZh: d.exampleZh
      };
      if (existsIdx >= 0) {
        list[existsIdx] = Object.assign({}, list[existsIdx], entry);
      } else {
        list.push(entry);
      }
      parent.derivedWords = list;
      derivedAttached++;
    });

    // 整批寫回 IndexedDB
    const finalRecords = Array.from(headwordMap.values());
    await window.ToeicDB.bulkPut(window.ToeicDB.STORES.VOCAB, finalRecords);
    await refresh();
    notifyVocabChanged();

    return {
      addedCount,
      updatedCount,
      derivedAttached,
      derivedUnmatched,
      totalHeadwords: finalRecords.length
    };
  }

  /* =========================================================
   * 六、每日新字量與複習量自動試算（依讀書分鐘數反推，不硬塞）
   * ========================================================= */

  /**
   * 計算今日排程上限、複習量、剩餘時間與不足提醒
   * 規則：
   * - 僅計算詞頭（衍生字併在詞頭背面不另計卡數）
   * - 每次複習預估 10 秒；每個新字預估 1 分鐘（60 秒）
   * - 時間不足時鎖定上限並顯示明確提醒，絕不硬塞
   */
  function calculateDailyPlan(allVocab, settings, todayLog) {
    const today = window.ToeicUtils.todayStr();
    const s = settings || window.ToeicDB.getSettings();
    const log = todayLog || window.ToeicDB.getTodayLog();

    const headwords = (allVocab || []).filter((w) => w.layer !== 'derived');
    const newWords = headwords.filter((w) => w.status === 'new');
    const dueReviews = headwords.filter((w) => w.status !== 'new' && w.nextReviewDate && w.nextReviewDate <= today);
    const masteredWords = headwords.filter((w) => w.status === 'mastered');

    // 剩餘考試天數與有效衝刺天數（扣除考前 14 天模考緩衝）
    const daysLeft = Math.max(1, window.ToeicUtils.daysBetween(today, s.examDate));
    const buffer = daysLeft > 21 ? (Number(s.reviewBufferDays) || 14) : 0;
    const effectiveDays = Math.max(1, daysLeft - buffer);

    // 若要在考前背完所有未學詞頭，理想上每天需背多少新字
    const idealNewPerDay = newWords.length > 0 ? Math.ceil(newWords.length / effectiveDays) : 0;

    // 依「每日讀書分鐘數」反推上限：先扣除今日到期複習所需時間（每字 10 秒）
    const dailyMinutes = Math.max(15, Number(s.dailyMinutes) || 90);
    const totalReviewsForDay = dueReviews.length + (log.reviewed || 0);
    const reviewMinutesNeeded = Math.ceil((totalReviewsForDay * 10) / 60);
    const availableMinutesForNew = Math.max(0, dailyMinutes - reviewMinutesNeeded);

    // 每個新字預估 1 分鐘 -> 這是今日時間允許的新字硬上限
    const maxNewByTime = Math.floor(availableMinutesForNew / 1);

    // 實際建議今日新字量：取「理想進度」與「時間上限」的較小值（不硬塞！）
    const remainingUnlearned = newWords.length + (log.newLearned || 0);
    const recommendedNewToday = Math.min(remainingUnlearned, idealNewPerDay, maxNewByTime);

    // 判斷每日讀書時間是否不足以在考前背完目前字庫
    const isTimeInsufficient = idealNewPerDay > maxNewByTime && newWords.length > 0;
    const shortfallWords = isTimeInsufficient ? (idealNewPerDay - maxNewByTime) : 0;
    const extraMinutesNeeded = shortfallWords; // 每短少 1 個新字約需多 1 分鐘

    let warningText = '';
    if (isTimeInsufficient) {
      warningText =
        `時間不足提醒：依剩餘 ${effectiveDays} 個有效衝刺天數與 ${newWords.length} 個未學詞頭，原本每天需背 ${idealNewPerDay} 個新字；` +
        `但每天 ${dailyMinutes} 分鐘扣除複習（約 ${reviewMinutesNeeded} 分鐘）後，最多適合背 ${maxNewByTime} 個新字（系統已自動封頂、不硬塞）。` +
        `建議先做「NGSL 分級測驗」跳過已會單字，或每天增加約 ${extraMinutesNeeded} 分鐘讀書時間。`;
    } else if (reviewMinutesNeeded >= dailyMinutes && dueReviews.length > 0) {
      warningText =
        `複習量較高提醒：今日到期複習共 ${dueReviews.length} 字（約需 ${reviewMinutesNeeded} 分鐘），已佔滿今日 ${dailyMinutes} 分鐘配額，今日先專心消化複習、不新增新字。`;
    }

    return {
      daysLeft,
      effectiveDays,
      dailyMinutes,
      totalHeadwords: headwords.length,
      masteredCount: masteredWords.length,
      unlearnedCount: newWords.length,
      dueReviewCount: dueReviews.length,
      totalReviewsForDay,
      reviewMinutesNeeded,
      availableMinutesForNew,
      idealNewPerDay,
      maxNewByTime,
      recommendedNewToday,
      isTimeInsufficient,
      warningText
    };
  }

  /**
   * 取得三層統計摘要（供首頁儀表板使用）
   */
  function getSummaryStats(allVocab = vocabCache) {
    const core = allVocab.filter((w) => w.layer === 'core');
    const extra = allVocab.filter((w) => w.layer === 'extra');
    const coreMastered = core.filter((w) => w.status === 'mastered').length;
    const extraMastered = extra.filter((w) => w.status === 'mastered').length;
    const derivedTotal = allVocab.reduce((sum, w) => sum + ((w.derivedWords && w.derivedWords.length) || 0), 0);

    return {
      totalHeadwords: allVocab.length,
      totalMastered: coreMastered + extraMastered,
      coreTotal: core.length,
      coreMastered,
      extraTotal: extra.length,
      extraMastered,
      derivedTotal
    };
  }

  /**
   * 依核心層優先規則，取得待學新字排序清單（core 依 rank 由小到大 -> extra）
   */
  function getPriorityNewWords(allVocab = vocabCache) {
    return allVocab
      .filter((w) => w.status === 'new')
      .sort((a, b) => {
        if (a.layer !== b.layer) {
          return a.layer === 'core' ? -1 : 1;
        }
        return (a.rank || 9999) - (b.rank || 9999);
      });
  }

  /* =========================================================
   * 七、NGSL 頻率分段抽測（分級測驗）
   * ========================================================= */

  function openPlacementPanel() {
    const panel = document.getElementById('placement-panel');
    if (!panel) return;
    panel.classList.remove('hidden');
    buildPlacementTest();
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function closePlacementPanel() {
    const panel = document.getElementById('placement-panel');
    if (panel) panel.classList.add('hidden');
  }

  /**
   * 依核心層 rank 分段抽樣（字數多時分成 6 個頻率區間；字數少時自動彈性分段）
   */
  function buildPlacementTest() {
    const body = document.getElementById('placement-body');
    if (!body) return;

    const coreNew = vocabCache
      .filter((w) => w.layer === 'core' && w.status !== 'mastered')
      .sort((a, b) => (a.rank || 9999) - (b.rank || 9999));

    if (coreNew.length === 0) {
      body.innerHTML = `<div class="alert alert-info">目前沒有尚未熟記的核心層（NGSL＋TSL）單字可供抽測。請先匯入核心單字表或載入體驗字庫。</div>`;
      return;
    }

    // 決定頻率區間
    let bands = [];
    if (coreNew.length >= 60) {
      const defs = [
        { id: 'b1', label: '核心高頻段 1（Rank 1–500）', min: 1, max: 500 },
        { id: 'b2', label: '核心高頻段 2（Rank 501–1000）', min: 501, max: 1000 },
        { id: 'b3', label: '核心中頻段 3（Rank 1001–1500）', min: 1001, max: 1500 },
        { id: 'b4', label: '核心中頻段 4（Rank 1501–2000）', min: 1501, max: 2000 },
        { id: 'b5', label: '核心進階段 5（Rank 2001–2809）', min: 2001, max: 2809 },
        { id: 'b6', label: 'TSL 商務專用段（Rank 2810+）', min: 2810, max: 999999 }
      ];
      bands = defs
        .map((d) => ({
          ...d,
          allInBand: coreNew.filter((w) => (w.rank || 9999) >= d.min && (w.rank || 9999) <= d.max)
        }))
        .filter((b) => b.allInBand.length > 0);
    } else {
      // 若目前只有體驗字庫或少量字，分成 2 個區間仍可測試操作流程
      const mid = Math.ceil(coreNew.length / 2);
      bands = [
        { id: 'b1', label: `高頻基礎段（前 ${mid} 字）`, allInBand: coreNew.slice(0, mid) },
        { id: 'b2', label: `商務進階段（後 ${coreNew.length - mid} 字）`, allInBand: coreNew.slice(mid) }
      ].filter((b) => b.allInBand.length > 0);
    }

    // 每段均勻抽樣最多 10 個字
    bands.forEach((band) => {
      const targetSample = Math.min(10, band.allInBand.length);
      const step = band.allInBand.length / targetSample;
      const samples = [];
      for (let i = 0; i < targetSample; i++) {
        samples.push(band.allInBand[Math.floor(i * step)]);
      }
      band.samples = samples;
    });

    placementState = { bands };

    const html = bands.map((band) => {
      const itemsHtml = band.samples.map((w) => `
        <label class="reason-chip">
          <input type="checkbox" class="placement-chk" data-band="${band.id}" data-word-id="${window.ToeicUtils.escapeHtml(w.id)}" />
          <strong>${window.ToeicUtils.escapeHtml(w.word)}</strong>
          <span class="muted">${window.ToeicUtils.escapeHtml(w.pos || '')}</span>
        </label>
      `).join('');

      return `
        <div class="q-block">
          <div class="card-head">
            <strong>${window.ToeicUtils.escapeHtml(band.label)}（本段未熟記共 ${band.allInBand.length} 字，抽測 ${band.samples.length} 字）</strong>
            <button type="button" class="btn btn-sm btn-ghost btn-band-all" data-band="${band.id}">本段全勾</button>
          </div>
          <div class="reason-chips">${itemsHtml}</div>
        </div>
      `;
    }).join('');

    body.innerHTML = `
      ${html}
      <div class="btn-group mt-sm">
        <button id="btn-submit-placement" class="btn btn-primary">計算分級結果並標記已會單字</button>
      </div>
      <div id="placement-result-area" class="mt-md"></div>
    `;

    // 綁定「本段全勾」按鈕
    body.querySelectorAll('.btn-band-all').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bandId = btn.dataset.band;
        const boxes = body.querySelectorAll(`.placement-chk[data-band="${bandId}"]`);
        const allChecked = Array.from(boxes).every((b) => b.checked);
        boxes.forEach((b) => { b.checked = !allChecked; });
      });
    });

    // 綁定送出計算結果
    document.getElementById('btn-submit-placement').addEventListener('click', evaluatePlacementTest);
  }

  /**
   * 結算分級測驗：已勾選的單字立刻標記熟記；若某頻率段勾選達 80% 以上，提供一鍵跳過整段
   */
  async function evaluatePlacementTest() {
    if (!placementState) return;
    const body = document.getElementById('placement-body');
    const resultArea = document.getElementById('placement-result-area');
    const today = window.ToeicUtils.todayStr();

    const checkedIds = new Set();
    const bandSummaries = placementState.bands.map((band) => {
      const boxes = body.querySelectorAll(`.placement-chk[data-band="${band.id}"]`);
      let known = 0;
      boxes.forEach((b) => {
        if (b.checked) {
          known++;
          checkedIds.add(b.dataset.wordId);
        }
      });
      const ratio = band.samples.length ? known / band.samples.length : 0;
      return {
        band,
        known,
        total: band.samples.length,
        ratio,
        qualifiesForSkip: ratio >= 0.8
      };
    });

    // 先把明確勾選的抽測單字標記為熟記
    const toUpdate = [];
    vocabCache.forEach((w) => {
      if (checkedIds.has(w.id) && w.status !== 'mastered') {
        w.status = 'mastered';
        w.skippedByPlacement = true;
        w.firstStudiedAt = w.firstStudiedAt || today;
        w.masteredAt = today;
        w.daysToMaster = 0;
        w.interval = 60;
        w.nextReviewDate = window.ToeicUtils.addDays(today, 60);
        toUpdate.push(w);
      }
    });

    if (toUpdate.length > 0) {
      await window.ToeicDB.bulkPut(window.ToeicDB.STORES.VOCAB, toUpdate);
      await refresh();
      notifyVocabChanged();
    }

    const highBands = bandSummaries.filter((s) => s.qualifiesForSkip);

    resultArea.innerHTML = `
      <div class="alert alert-info">
        已完成分級測驗！已將你勾選認識的 <strong>${toUpdate.length}</strong> 個單字直接標為「已熟記」並跳過。
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>頻率段</th><th>抽測認識率</th><th>建議動作</th></tr>
          </thead>
          <tbody>
            ${bandSummaries.map((s) => `
              <tr>
                <td>${window.ToeicUtils.escapeHtml(s.band.label)}</td>
                <td>${s.known} / ${s.total}（${Math.round(s.ratio * 100)}%）</td>
                <td>
                  ${s.qualifiesForSkip
                    ? `<button class="btn btn-sm btn-accent btn-skip-band" data-band="${s.band.id}">批次跳過本段其餘 ${s.band.allInBand.length - s.known} 字</button>`
                    : `<span class="muted">建議留在排程中學習</span>`
                  }
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${highBands.length === 0 ? '<p class="muted mt-sm">沒有認識率達 80% 以上的頻率段，已為你保留完整學習排程。</p>' : ''}
    `;

    // 綁定批次跳過整段按鈕
    resultArea.querySelectorAll('.btn-skip-band').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const bandId = btn.dataset.band;
        const target = placementState.bands.find((b) => b.id === bandId);
        if (!target) return;

        const batch = [];
        target.allInBand.forEach((w) => {
          if (w.status !== 'mastered') {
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

        await window.ToeicDB.bulkPut(window.ToeicDB.STORES.VOCAB, batch);
        btn.disabled = true;
        btn.textContent = `已跳過 ${batch.length} 字`;
        window.ToeicUtils.toast(`已將「${target.label}」共 ${batch.length} 字標為熟記並跳過`);
        await refresh();
        notifyVocabChanged();
      });
    });
  }

  /* =========================================================
   * 八、單字庫表格渲染與篩選
   * ========================================================= */

  function getFilteredVocab() {
    const keyword = (document.getElementById('vocab-search')?.value || '').trim().toLowerCase();
    const layerFilter = document.getElementById('vocab-filter-layer')?.value || 'all';
    const statusFilter = document.getElementById('vocab-filter-status')?.value || 'all';
    const flagOnly = !!document.getElementById('vocab-filter-flag')?.checked;

    return vocabCache
      .filter((w) => {
        if (layerFilter !== 'all' && w.layer !== layerFilter) return false;
        if (statusFilter !== 'all' && w.status !== statusFilter) return false;
        if (flagOnly && !w.toeicFlag) return false;
        if (keyword) {
          const derivedText = (w.derivedWords || []).map((d) => `${d.word} ${d.toeicMeaning}`).join(' ');
          const haystack = `${w.word} ${w.zh} ${w.toeicMeaning} ${w.collocation} ${w.source} ${derivedText}`.toLowerCase();
          if (!haystack.includes(keyword)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.layer !== b.layer) return a.layer === 'core' ? -1 : 1;
        return (a.rank || 9999) - (b.rank || 9999);
      });
  }

  function renderVocabTable() {
    const tbody = document.getElementById('vocab-table-body');
    const summaryBar = document.getElementById('vocab-summary-bar');
    const pagination = document.getElementById('vocab-pagination');
    if (!tbody) return;

    const filtered = getFilteredVocab();
    const stats = getSummaryStats(vocabCache);
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;

    const start = (currentPage - 1) * PAGE_SIZE;
    const slice = filtered.slice(start, start + PAGE_SIZE);

    if (summaryBar) {
      summaryBar.textContent =
        `符合篩選 ${filtered.length} 筆（總詞頭 ${stats.totalHeadwords} 字：核心 ${stats.coreTotal}、補充 ${stats.extraTotal}；附屬衍生字 ${stats.derivedTotal} 字併於詞頭背面）`;
    }

    if (slice.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center muted">查無符合條件的單字。你可以點擊上方「載入內建體驗字庫」或「匯入 CSV 單字」。</td></tr>`;
      if (pagination) pagination.innerHTML = '';
      return;
    }

    const statusLabels = {
      new: '<span class="badge badge-neutral">未學習</span>',
      learning: '<span class="badge badge-special">學習中</span>',
      mastered: '<span class="badge badge-green">已熟記</span>'
    };

    tbody.innerHTML = slice.map((w) => {
      const layerBadge = w.layer === 'core'
        ? `<span class="badge badge-core">核心</span>`
        : `<span class="badge badge-extra">補充</span>`;
      const specialBadge = w.toeicFlag
        ? `<span class="badge badge-special">多益特殊義</span>`
        : '';
      const derivedCount = (w.derivedWords && w.derivedWords.length) || 0;
      const derivedHint = derivedCount > 0
        ? `<div class="muted">${w.derivedWords.map((d) => window.ToeicUtils.escapeHtml(d.word)).join(', ')}</div>`
        : '<span class="muted">0</span>';

      return `
        <tr>
          <td>
            <strong>${window.ToeicUtils.escapeHtml(w.word)}</strong>
            <div class="muted">${window.ToeicUtils.escapeHtml(w.pos || '')}</div>
          </td>
          <td>${layerBadge} <span class="muted">#${w.rank || '-'}</span></td>
          <td>
            <div>${specialBadge} <strong>${window.ToeicUtils.escapeHtml(w.toeicMeaning || w.zh || '（待補多益意思）')}</strong></div>
            ${w.zh && w.zh !== w.toeicMeaning ? `<div class="muted">日常：${window.ToeicUtils.escapeHtml(w.zh)}</div>` : ''}
          </td>
          <td>${derivedCount} 字 ${derivedHint}</td>
          <td class="muted">${window.ToeicUtils.escapeHtml(w.source || '')}</td>
          <td>
            ${statusLabels[w.status] || statusLabels.new}
            <div class="muted">複習 ${w.reviewCount || 0} / 錯 ${w.errorCount || 0}</div>
          </td>
          <td>
            <div class="btn-group">
              <button class="btn btn-sm btn-outline btn-v-speak" data-word="${window.ToeicUtils.escapeHtml(w.word)}" title="朗讀">🔊</button>
              <button class="btn btn-sm btn-outline btn-v-toggle" data-id="${window.ToeicUtils.escapeHtml(w.id)}">
                ${w.status === 'mastered' ? '重設未學' : '標為熟記'}
              </button>
              <button class="btn btn-sm btn-ghost btn-v-del" data-id="${window.ToeicUtils.escapeHtml(w.id)}" title="刪除">✕</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    // 分頁按鈕
    if (pagination) {
      pagination.innerHTML = totalPages > 1 ? `
        <button class="btn btn-sm btn-outline" id="btn-vp-prev" ${currentPage <= 1 ? 'disabled' : ''}>上一頁</button>
        <span class="muted">第 ${currentPage} / ${totalPages} 頁</span>
        <button class="btn btn-sm btn-outline" id="btn-vp-next" ${currentPage >= totalPages ? 'disabled' : ''}>下一頁</button>
      ` : '';

      document.getElementById('btn-vp-prev')?.addEventListener('click', () => {
        if (currentPage > 1) { currentPage--; renderVocabTable(); }
      });
      document.getElementById('btn-vp-next')?.addEventListener('click', () => {
        if (currentPage < totalPages) { currentPage++; renderVocabTable(); }
      });
    }
  }

  /* =========================================================
   * 九、事件綁定與模組初始化
   * ========================================================= */

  /* =========================================================
   * 九之一、把英文句子裡的字對到單字庫，並排進今天複習
   * （聽寫練習、錯題本共用）
   * ========================================================= */
  const REVIEW_STOPWORDS = new Set((
    'a an the to of in on at for and or but nor so yet is are was were be been being am ' +
    'i you he she it we they me him her us them my your his its our their mine yours ours theirs ' +
    'this that these those with from by as if then than not no yes do does did done have has had ' +
    'will would can could should may might must shall there here what when where who whom whose why how which ' +
    'up out about into over off just also very really please thank thanks ok okay all any some more most ' +
    'each every one two three four five six seven eight nine ten get got go going went let lets ' +
    "i'm i'll i've i'd you're you'll you've we're we'll we've they're they'll it's that's there's " +
    "don't doesn't didn't isn't aren't wasn't weren't can't won't wouldn't couldn't shouldn't haven't hasn't " +
    'mr ms mrs dr am pm'
  ).split(/\s+/));

  let reviewIndex = null; // Map: 小寫字 → 詞頭紀錄（含衍生字對回詞頭）

  async function buildReviewIndex() {
    const all = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
    const map = new Map();
    all.forEach((r) => {
      if (!r || !r.word || r.layer === 'derived') return;
      map.set(r.word.toLowerCase(), r);
    });
    all.forEach((r) => {
      (r && Array.isArray(r.derivedWords) ? r.derivedWords : []).forEach((d) => {
        const k = String(d.word || '').toLowerCase();
        if (k && !map.has(k)) map.set(k, r);
      });
    });
    reviewIndex = map;
    return map;
  }

  function lemmaCandidates(w) {
    const out = [w];
    const add = (x) => { if (x && x.length >= 2 && !out.includes(x)) out.push(x); };
    if (w.endsWith("'s")) add(w.slice(0, -2));
    if (w.endsWith('ies')) add(w.slice(0, -3) + 'y');
    if (w.endsWith('es')) add(w.slice(0, -2));
    if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
    if (w.endsWith('ied')) add(w.slice(0, -3) + 'y');
    if (w.endsWith('ed')) {
      const b = w.slice(0, -2);
      add(b); add(b + 'e');
      if (/([b-df-hj-np-tv-z])\1$/.test(b)) add(b.slice(0, -1));
    }
    if (w.endsWith('ing')) {
      const b = w.slice(0, -3);
      add(b); add(b + 'e');
      if (/([b-df-hj-np-tv-z])\1$/.test(b)) add(b.slice(0, -1));
    }
    if (w.endsWith('ly')) add(w.slice(0, -2));
    if (w.endsWith('ier')) add(w.slice(0, -3) + 'y');
    if (w.endsWith('er')) { add(w.slice(0, -2)); add(w.slice(0, -1)); }
    return out;
  }

  /**
   * 從一段英文找出單字庫裡有的字（略過最基本的功能字與太常見的字）
   * @returns {Promise<Array<{surface:string, rec:object}>>} 依出現順序、每個詞頭只出現一次
   */
  async function matchWordsInText(text, { minRank = 150 } = {}) {
    if (!reviewIndex) await buildReviewIndex();
    const tokens = String(text || '').toLowerCase().replace(/[’]/g, "'").match(/[a-z][a-z'-]*/g) || [];
    const seen = new Set();
    const result = [];
    tokens.forEach((t0) => {
      const t = t0.replace(/^'+|'+$/g, '');
      if (t.length < 3 || REVIEW_STOPWORDS.has(t)) return;
      for (const c of lemmaCandidates(t)) {
        const rec = reviewIndex.get(c);
        if (rec) {
          if (!seen.has(rec.id) && !(Number(rec.rank) && Number(rec.rank) <= minRank)) {
            seen.add(rec.id);
            result.push({ surface: t, rec });
          }
          break;
        }
      }
    });
    return result;
  }

  /**
   * 把指定詞頭排進今天的複習（新字會轉成「學習中」並今天到期）
   * @returns {Promise<number>} 實際更新的筆數
   */
  async function addWordsToReview(ids) {
    const today = window.ToeicUtils.todayStr();
    let n = 0;
    for (const id of [...new Set(ids || [])]) {
      const rec = await window.ToeicDB.get(window.ToeicDB.STORES.VOCAB, id);
      if (!rec) continue;
      if (rec.status === 'new') {
        rec.status = 'learning';
        rec.interval = 0;
        rec.repetitions = 0;
        if (!rec.firstStudiedAt) rec.firstStudiedAt = today;
      }
      rec.nextReviewDate = today;
      rec.errorCount = (Number(rec.errorCount) || 0) + 1;
      await window.ToeicDB.put(window.ToeicDB.STORES.VOCAB, rec);
      const ci = vocabCache.findIndex((w) => w.id === rec.id);
      if (ci >= 0) vocabCache[ci] = rec;
      if (reviewIndex) {
        reviewIndex.forEach((v, k) => { if (v.id === rec.id) reviewIndex.set(k, rec); });
      }
      n += 1;
    }
    if (n) notifyVocabChanged();
    return n;
  }

  function notifyVocabChanged() {
    window.dispatchEvent(new CustomEvent('toeic:vocab-updated'));
  }

  async function refresh() {
    vocabCache = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
    reviewIndex = null;
    renderVocabTable();
    return vocabCache;
  }

  function bindEvents() {
    // 填入 AI 補單字提示詞
    const promptArea = document.getElementById('ai-vocab-prompt-text');
    if (promptArea) promptArea.value = AI_VOCAB_PROMPT;

    // 展開／收合 AI 提示詞面板
    document.getElementById('btn-toggle-ai-prompt')?.addEventListener('click', () => {
      document.getElementById('ai-vocab-prompt-box')?.classList.toggle('hidden');
    });

    // 工具：取得前 200 個未學習單字（優先抓尚未補齊多益中文／例句的核心字，避免重複跑同一批）
    const pickNext200Unlearned = () => {
      const unlearned = getPriorityNewWords(vocabCache);
      if (unlearned.length === 0) return { list: [], onlyUnenriched: false };
      const unenriched = unlearned.filter((w) => !w.toeicMeaning || !w.example);
      if (unenriched.length > 0) {
        return { list: unenriched.slice(0, 200), onlyUnenriched: true };
      }
      return { list: unlearned.slice(0, 200), onlyUnenriched: false };
    };

    const copyTextSafe = async (text) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch (e) {
        const tmp = document.createElement('textarea');
        tmp.value = text;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        tmp.remove();
      }
    };

    const formatBatchWordLines = (list) =>
      list.map((w) => `${w.word},${w.rank || ''},${w.source || 'NGSL 1.2'}`).join('\n');

    // 一鍵複製前 200 個未學習單字（word,rank,source 格式）
    document.getElementById('btn-copy-next-200')?.addEventListener('click', async () => {
      const { list, onlyUnenriched } = pickNext200Unlearned();
      if (list.length === 0) {
        window.ToeicUtils.toast('目前沒有「尚未學習」的單字可複製！');
        return;
      }
      const header = 'word,rank,source\n';
      await copyTextSafe(header + formatBatchWordLines(list));
      const firstRank = list[0].rank || '-';
      const lastRank = list[list.length - 1].rank || '-';
      const modeHint = onlyUnenriched ? '（優先取出尚未補齊中文／例句的字）' : '（所有未學字皆已有資料，依排名取出）';
      window.ToeicUtils.toast(`已複製 ${list.length} 個未學習單字（Rank #${firstRank}～#${lastRank}）${modeHint}`, 4200);
    });

    // 一鍵複製「提示詞＋前 200 個未學習單字」（直接貼給 AI 即可產生 CSV）
    document.getElementById('btn-copy-prompt-with-200')?.addEventListener('click', async () => {
      const { list, onlyUnenriched } = pickNext200Unlearned();
      if (list.length === 0) {
        window.ToeicUtils.toast('目前沒有「尚未學習」的單字，請先匯入 NGSL / TSL 字表！');
        return;
      }
      const batchText = 'word,rank,source\n' + formatBatchWordLines(list);
      const combined = AI_VOCAB_PROMPT.replace('[在此貼上 200 個單字]', batchText);
      await copyTextSafe(combined);
      const firstRank = list[0].rank || '-';
      const lastRank = list[list.length - 1].rank || '-';
      const modeHint = onlyUnenriched ? '未補資料優先' : '依排名';
      window.ToeicUtils.toast(`已複製完整提示詞＋${list.length} 個未學字（Rank #${firstRank}～#${lastRank}，${modeHint}），直接貼給 AI 即可！`, 4500);
    });

    // 一鍵複製空白 AI 補字提示詞
    document.getElementById('btn-copy-vocab-prompt')?.addEventListener('click', async () => {
      await copyTextSafe(AI_VOCAB_PROMPT);
      window.ToeicUtils.toast('已複製「每批 200 字 AI 補單字提示詞」到剪貼簿！');
    });

    // 匯入 CSV 檔案
    document.getElementById('vocab-csv-input')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = await importCsvText(text, file.name);
        let msg = `匯入完成：新增 ${res.addedCount} 詞頭、更新 ${res.updatedCount} 詞頭、併入背面衍生字 ${res.derivedAttached} 個。`;
        if (res.derivedUnmatched > 0) {
          msg += `（另有 ${res.derivedUnmatched} 個衍生字找不到對應詞頭，請先匯入核心字表）`;
        }
        window.ToeicUtils.toast(msg, 4500);
      } catch (err) {
        alert('CSV 匯入失敗：' + err.message);
      } finally {
        e.target.value = '';
      }
    });

    // 下載 CSV 範本檔
    document.getElementById('btn-download-sample-csv')?.addEventListener('click', () => {
      window.ToeicUtils.downloadFile('toeic900-vocab-template.csv', SAMPLE_VOCAB_CSV, 'text/csv;charset=utf-8');
      window.ToeicUtils.toast('已下載多益單字 CSV 範本檔！');
    });

    // 開啟／關閉 NGSL 分級測驗
    document.getElementById('btn-open-placement')?.addEventListener('click', openPlacementPanel);
    document.getElementById('btn-close-placement')?.addEventListener('click', closePlacementPanel);

    // 搜尋與篩選監聽
    ['vocab-search', 'vocab-filter-layer', 'vocab-filter-status', 'vocab-filter-flag'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => {
        currentPage = 1;
        renderVocabTable();
      });
      document.getElementById(id)?.addEventListener('change', () => {
        currentPage = 1;
        renderVocabTable();
      });
    });

    // 單字表格事件委派（朗讀／標為熟記／刪除）
    document.getElementById('vocab-table-body')?.addEventListener('click', async (e) => {
      const speakBtn = e.target.closest('.btn-v-speak');
      if (speakBtn) {
        const settings = window.ToeicDB.getSettings();
        window.ToeicTTS.speak(speakBtn.dataset.word, {
          accent: settings.preferredAccent,
          rate: settings.ttsRate
        });
        return;
      }

      const toggleBtn = e.target.closest('.btn-v-toggle');
      if (toggleBtn) {
        const rec = vocabCache.find((w) => w.id === toggleBtn.dataset.id);
        if (!rec) return;
        const today = window.ToeicUtils.todayStr();
        if (rec.status === 'mastered') {
          rec.status = 'new';
          rec.masteredAt = '';
          rec.nextReviewDate = '';
          rec.interval = 0;
          rec.repetitions = 0;
          rec.skippedByPlacement = false;
        } else {
          rec.status = 'mastered';
          rec.firstStudiedAt = rec.firstStudiedAt || today;
          rec.masteredAt = today;
          rec.daysToMaster = window.ToeicUtils.daysBetween(rec.firstStudiedAt, today);
          rec.interval = 30;
          rec.nextReviewDate = window.ToeicUtils.addDays(today, 30);
          window.ToeicDB.incrementTodayLog({ masteredCount: 1 });
        }
        await window.ToeicDB.put(window.ToeicDB.STORES.VOCAB, rec);
        await refresh();
        notifyVocabChanged();
        return;
      }

      const delBtn = e.target.closest('.btn-v-del');
      if (delBtn) {
        if (!confirm('確定要刪除這個單字嗎？')) return;
        await window.ToeicDB.delete(window.ToeicDB.STORES.VOCAB, delBtn.dataset.id);
        await refresh();
        notifyVocabChanged();
        window.ToeicUtils.toast('已刪除單字');
      }
    });
  }

  /* =========================================================
   * 內建字庫：新帳號第一次進來自動載入，既有帳號只補缺少的字
   * 字庫改版時，把 BUNDLED_VOCAB_VERSION 換成新日期即可
   * ========================================================= */
  const BUNDLED_VOCAB_VERSION = '2026-11-29';
  const BUNDLED_VOCAB_URL = './vocab-data.csv';

  async function ensureBundledVocab() {
    try {
      const settings = window.ToeicDB.getSettings();
      const existing = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
      if (existing.length > 0 && settings.bundledVocabVersion === BUNDLED_VOCAB_VERSION) return;

      const res = await fetch(BUNDLED_VOCAB_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const result = await importCsvText(text, '', { onlyMissing: existing.length > 0 });
      window.ToeicDB.saveSettings({ bundledVocabVersion: BUNDLED_VOCAB_VERSION }, { silent: true });

      if (result.addedCount > 0) {
        window.ToeicUtils.toast(
          existing.length === 0
            ? `已載入內建多益字庫：${result.addedCount} 個單字，可以直接開始學習！`
            : `字庫已更新：新增 ${result.addedCount} 個單字（原有進度不受影響）。`,
          4500
        );
      }
    } catch (err) {
      // 離線或讀取失敗：不擋住啟動，下次連網開啟時會再試一次
      console.warn('內建字庫載入失敗：', err);
      window.ToeicUtils.toast('內建字庫載入失敗，請連上網路後重新整理頁面。', 5000);
    }
  }

  /* 一次性：把前 1000 字中純日常基礎字（the、dog、church…）標成「已略過」，可在單字庫還原 */
  const BASIC_SKIP_VERSION = '2026-12-04';
  const BASIC_SKIP_WORDS = new Set(["the", "and", "a", "have", "it", "you", "he", "they", "we", "with", "this", "I", "do", "at", "she", "from", "or", "say", "all", "can", "know", "who", "think", "see", "some", "people", "very", "could", "than", "then", "also", "want", "new", "after", "day", "where", "thing", "much", "how", "here", "many", "child", "tell", "really", "before", "man", "feel", "still", "great", "both", "help", "ask", "talk", "something", "become", "country", "old", "school", "different", "end", "why", "world", "week", "might", "must", "never", "woman", "family", "seem", "let", "again", "always", "big", "small", "begin", "early", "money", "name", "read", "friend", "large", "without", "against", "believe", "yes", "love", "away", "young", "buy", "understand", "today", "student", "hope", "car", "learn", "bad", "city", "night", "side", "age", "low", "speak", "anything", "water", "nothing", "mother", "several", "bit", "sit", "language", "town", "food", "future", "ago", "top", "color", "social", "history", "type", "music", "game", "political", "wait", "toward", "easy", "perhaps", "everything", "near", "computer", "film", "morning", "war", "shop", "someone", "special", "choose", "father", "himself", "strong", "girl", "else", "difficult", "please", "health", "eat", "true", "phone", "themselves", "door", "outside", "teacher", "finally", "enjoy", "death", "nice", "boy", "happy", "road", "kid", "kill", "certainly", "itself", "teach", "vote", "space", "usually", "listen", "wrong", "effort", "animal", "century", "fight", "street", "particularly", "wife", "sport", "voice", "police", "laugh", "arm", "simply", "fast", "attack", "foreign", "page", "worry", "summer", "drink", "inside", "wonder", "myself", "exactly", "paint", "whatever", "evening", "thus", "son", "simple", "bed", "indeed", "guy", "yesterday", "station", "player", "alone", "drug", "wall", "tomorrow", "clearly", "race", "recognize", "tree", "college", "argue", "holiday", "church", "machine", "stuff", "wide", "anyone", "election", "military", "hotel", "club", "movie", "doctor", "discussion", "nation", "link", "ready", "marry", "mile", "quickly", "beautiful", "fear", "aim", "television", "husband", "bus", "yourself", "village", "brother", "beyond", "sleep", "fish", "middle", "suffer", "deep", "clean", "star", "seat", "normal", "blue", "box", "huge", "baby", "sing", "theory", "argument", "adult", "fly", "pattern", "obviously", "unclear", "central", "anyway", "speech", "dog", "throughout", "oil", "dress", "profit", "guess", "fun", "science", "disease", "author", "hair", "male", "exercise", "useful", "restaurant", "dark", "imagine", "okay", "earn", "daughter", "newspaper", "everybody", "weekend", "debate", "song", "afternoon", "daily", "clothes", "dance", "completely", "female", "sister", "rock", "dream", "university", "easily", "dollar", "garden", "cross", "yeah", "weight", "conversation", "somebody", "magazine", "sea", "smile", "communication", "traditional", "judge", "herself", "suddenly", "favorite"]);

  async function applyBasicSkipOnce() {
    try {
      const settings = window.ToeicDB.getSettings();
      if (settings.basicSkipVersion === BASIC_SKIP_VERSION) return;
      const today = window.ToeicUtils.todayStr();
      const all = await window.ToeicDB.getAll(window.ToeicDB.STORES.VOCAB);
      const batch = [];
      all.forEach((w) => {
        if (w.layer === 'core' && w.status === 'new' && BASIC_SKIP_WORDS.has(String(w.word).toLowerCase())) {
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
      if (batch.length) await window.ToeicDB.bulkPut(window.ToeicDB.STORES.VOCAB, batch);
      window.ToeicDB.saveSettings({ basicSkipVersion: BASIC_SKIP_VERSION }, { silent: true });
      if (batch.length) await refresh();
    } catch (err) {
      console.warn('基礎字略過失敗：', err);
    }
  }

  async function init() {
    bindEvents();
    await refresh();
    await ensureBundledVocab();
    await applyBasicSkipOnce();
  }

  // 掛載到全域供 flashcard.js、stats.js、app.js 呼叫
  window.ToeicVocab = {
    init,
    refresh,
    importCsvText,
    ensureBundledVocab,
    calculateDailyPlan,
    getSummaryStats,
    getPriorityNewWords,
    openPlacementPanel,
    getAllCached: () => vocabCache,
    matchWordsInText,
    addWordsToReview,
    resetReviewIndex: () => { reviewIndex = null; },
    AI_VOCAB_PROMPT
  };
})();