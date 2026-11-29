/* =========================================================
 * exam.js — 新制多益聽力／閱讀模擬考、單 Part 練習、答案卡模式與錯因分析
 * ---------------------------------------------------------
 * 用途說明：
 * 1. 支援三種作答模式：
 *    - 正式模擬考：播放各 Part 說明、連續播音禁暫停回放、Part 1-2 隱藏選項
 *      且留 5 秒空檔、Part 3-4 顯示題目選項且每題留 8 秒空檔、兩人／三人對話
 *      分派不同聲音與口音、聽力結束後自動切換 75 分鐘閱讀測驗。
 *    - 單 Part 練習：可選單一 Part、可重播／停音、可開關聽力稿與解析。
 *    - 官方題本答案卡：本機 MP3 存於 IndexedDB（絕不上傳），200 題畫卡對答案。
 * 2. 管理獨立 JSON 題庫匯入、Part 1／圖表本機圖片庫，並內建一組涵蓋
 *    Part 1–7 的 100% 原創體驗題組與「AI 原創題庫 JSON 提示詞」。
 * 3. 交卷後計算各 Part 正確率與粗估分數（明示非官方換算），支援六大錯因
 *    標記並存入 IndexedDB，供統計頁與首頁分析最弱 Part 與錯因。
 * 4. v10：以 App 自己畫的確認視窗（inAppConfirm）取代原生 confirm()；
 *    內建題庫自動載入（questionsets/index.json）；userEdited 旗標預留；
 *    圖表 HTML 改用 DOMParser 白名單淨化。
 * 作者：Alex Wang
 * ========================================================= */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  /* =========================================================
   * 一、常數設定：新制多益格式、Part 說明稿與六大錯因
   * ========================================================= */
  const PART_NAMES = {
    1: 'Part 1 照片描述',
    2: 'Part 2 應答問題',
    3: 'Part 3 簡短對話',
    4: 'Part 4 簡短獨白',
    5: 'Part 5 句子填空',
    6: 'Part 6 段落填空',
    7: 'Part 7 閱讀理解'
  };

  // 各聽力 Part 正式考試播報說明（原創簡明版，重現考場節奏）
  const PART_DIRECTIONS = {
    1: 'Part 1. Directions: For each question in this part, you will hear four statements about a picture. Select the one statement that best describes what you see. The statements will not be printed and will be spoken only one time.',
    2: 'Part 2. Directions: You will hear a question or statement and three responses spoken in English. They will not be printed and will be spoken only one time. Select the best response.',
    3: 'Part 3. Directions: You will hear some conversations between two or three people. You will be asked to answer three questions about what the speakers say in each conversation. The conversations will be spoken only one time.',
    4: 'Part 4. Directions: You will hear some talks given by a single speaker. You will be asked to answer three questions about what the speaker says in each talk. The talks will be spoken only one time.'
  };

  const ERROR_REASONS = ['單字', '沒聽清楚', '時間不夠', '文法', '圖表題', '言外之意'];

  // 正式模擬考作答空檔秒數
  const PAUSE_SEC_PART12 = 5;
  const PAUSE_SEC_PART34 = 8;

  /* =========================================================
   * 二、AI 原創多益題庫 JSON 生成提示詞（一鍵複製用）
   * ========================================================= */
  const AI_EXAM_PROMPT = `你是一位資深多益（TOEIC）命題專家。請幫我「100% 原創」一批新制多益模擬題，輸出成單一合法 JSON 檔案，讓我直接匯入「多益 900 衝刺」App。

【嚴格原創與難度規範】
1. 絕對不可抄錄任何官方試題、坊間參考書或 YouTube 影片的原題。
2. 貼近 800–900 分衝刺難度，必須自然融入高頻考點陷阱：
   - Part 1（照片描述）：動作與靜態混淆、相似音干擾、無中生有干擾項（並填 imageHint 說明照片內容）。
   - Part 2（應答問題，僅 3 選項 A-C）：重複字／同音字誘答、聯想字、時態／對象錯置、約 35% 採間接回答或反問。
   - Part 3（簡短對話，每組 4–6 輪、80–120 字）：含「兩人與三人對話」、「圖表雙層轉換題」、「言外之意題（What does the speaker imply when...）」，四國口音混搭（美加50%／英澳50%）。
   - Part 4（簡短獨白，每篇 85–125 字）：含「時間或地點臨時更正陷阱」、「任務優先順序切換」、「圖表題」。
   - Part 5–7（閱讀）：詞性、商務字彙、句子插入、雙篇或公告細節推理。

【嚴格 JSON 格式範本（請完全遵守欄位名稱）】
{
  "setId": "custom_set_01",
  "title": "自訂原創練習回 — Part 3 專訓（第 1 批）",
  "type": "part3",
  "groups": [
    {
      "groupId": "p3_g1",
      "part": 3,
      "isThreeSpeakers": true,
      "hasGraphic": true,
      "graphicHtml": "<strong>會議室預約表</strong><table class='data-table'><tr><th>Room</th><th>Capacity</th><th>Equipment</th></tr><tr><td>Maple</td><td>8</td><td>Whiteboard</td></tr><tr><td>Cedar</td><td>20</td><td>Projector</td></tr></table>",
      "imageKey": "",
      "imageHint": "",
      "passage": "",
      "speakers": [
        { "id": "W1", "accent": "en-GB", "gender": "female" },
        { "id": "M1", "accent": "en-US", "gender": "male" },
        { "id": "M2", "accent": "en-AU", "gender": "male" }
      ],
      "script": [
        { "speaker": "W1", "text": "對話第一句..." },
        { "speaker": "M1", "text": "對話第二句..." }
      ],
      "questions": [
        {
          "qNum": 32,
          "prompt": "",
          "question": "Look at the graphic. Which room will the team likely book?",
          "options": ["Option A", "Option B", "Option C", "Option D"],
          "answer": "B",
          "tags": ["圖表題", "三人對話"],
          "difficulty": "hard",
          "explanation": "中文解析，說明正確線索與干擾項陷阱。"
        }
      ]
    }
  ]
}

【欄位補充規則】
- Part 1：options 填 4 句描述句，question 留空 ""，script 留空 []，可用 imageHint 描述畫面。
- Part 2：prompt 填問句／陳述句，options 填 3 句回答（A–C），question 留空 ""。
- Part 5：每題 1 個 group 或合併於同一 group，question 填含 ______ 的題幹，options 填 4 個選項。
- Part 6 / 7：單篇文章填在 passage，底下 questions 放對應題目。
- Part 7 雙篇／三篇（官方 7-2～7-4 題型）：不要用 passage，改用 passages 陣列（2 或 3 個物件），每篇 { "label": "Email（2 月 3 日）", "text": "全文..." }；questions 5 題，其中至少 2 題必須整合兩篇才能作答（例如對照兩篇的日期、價格、人名或矛盾資訊）。可加 instruction 填「Questions 176–180 refer to the following e-mail and letter.」的中文版或英文版說明。
- 請只輸出純合法 JSON（不要加上註解或尾端多餘逗號），放進程式碼區塊中。

本次請幫我產出：[請在此填寫需求，例如：Part 2 原創 10 題 ＋ Part 3 原創 3 組（含 1 組三人對話、1 組圖表題）]`;

  /* =========================================================
   * 三、內建 100% 原創體驗模擬題組（涵蓋新制 Part 1–7）
   * ========================================================= */
  const SAMPLE_EXAM_SET = {
    setId: 'sample_toeic_demo_v1',
    title: '內建原創體驗題組（Part 1–7 完整功能展示，共 23 題）',
    type: 'full',
    createdAt: '2026-11-28T00:00:00.000Z',
    groups: [
      /* ---------- Part 1（2 題） ---------- */
      {
        groupId: 'demo_p1_1',
        part: 1,
        imageKey: 'p1_01',
        imageHint: '【照片示意 p1_01】會議室裡，一位女士站在白板前拿著麥克筆寫進度表，桌上擺著兩台打開的筆記型電腦。（你可在「題庫與圖片管理」上傳 key 為 p1_01 的照片）',
        speakers: [{ id: 'N1', accent: 'en-US', gender: 'female' }],
        script: [],
        questions: [
          {
            qNum: 1,
            prompt: '',
            question: '',
            options: [
              'A woman is writing notes on a wall-mounted board.',
              'A woman is carrying a monitor out of the office.',
              'Several chairs are being stacked in a hallway.',
              'Some laptops have been placed inside a storage cabinet.'
            ],
            answer: 'A',
            tags: ['動作描述', '無中生有'],
            difficulty: 'medium',
            explanation: '正確選項以現在進行式描述女士正在白板書寫；其餘選項的搬螢幕、疊椅子、收筆電皆未發生。'
          }
        ]
      },
      {
        groupId: 'demo_p1_2',
        part: 1,
        imageKey: 'p1_02',
        imageHint: '【照片示意 p1_02】無人倉庫走道，金屬貨架上整齊排滿已封箱的紙箱，走道旁停著一台空的手推車。',
        speakers: [{ id: 'N2', accent: 'en-GB', gender: 'male' }],
        script: [],
        questions: [
          {
            qNum: 2,
            prompt: '',
            question: '',
            options: [
              'Workers are loading crates onto a delivery van.',
              'Sealed boxes are arranged neatly on metal shelving.',
              'A hand truck is being pushed down the aisle.',
              'Shipping labels are scattered across the floor.'
            ],
            answer: 'B',
            tags: ['無人靜態畫面', 'being+Vpp陷阱'],
            difficulty: 'hard',
            explanation: '無人畫面絕對不能選 is being pushed（正在被推）；(B) 正確描述貨架上整齊擺放的封箱紙箱。'
          }
        ]
      },

      /* ---------- Part 2（3 題：重複字、間接回答、反問） ---------- */
      {
        groupId: 'demo_p2_1',
        part: 2,
        speakers: [
          { id: 'Q1', accent: 'en-GB', gender: 'female' },
          { id: 'A1', accent: 'en-US', gender: 'male' }
        ],
        script: [],
        questions: [
          {
            qNum: 3,
            prompt: 'When will the revised budget proposal be ready for review?',
            question: '',
            options: [
              'The proposal was written by the finance intern.',
              'Right after lunch, once I double-check the figures.',
              'Yes, we reviewed the catering menu yesterday.'
            ],
            answer: 'B',
            tags: ['Wh問句', '重複字陷阱'],
            difficulty: 'medium',
            explanation: '問句開頭為 When（何時），(A) 重複 proposal 但答的是人，(C) 用 Yes 回答 Wh 問句必錯，(B) 給出具體時間點。'
          }
        ]
      },
      {
        groupId: 'demo_p2_2',
        part: 2,
        speakers: [
          { id: 'Q2', accent: 'en-AU', gender: 'male' },
          { id: 'A2', accent: 'en-CA', gender: 'female' }
        ],
        script: [],
        questions: [
          {
            qNum: 4,
            prompt: 'Should we book the Harbor Hotel or the Grand Plaza for the visiting clients?',
            question: '',
            options: [
              'Yes, the flight arrives at noon.',
              'I heard the Harbor Hotel is under renovation this week.',
              'We ordered twenty copies of the guidebook.'
            ],
            answer: 'B',
            tags: ['選擇問句', '間接回答', '相似音陷阱'],
            difficulty: 'hard',
            explanation: 'A or B 選擇問句不可答 Yes/No；(C) 用 book/guidebook 相似字誘答；(B) 間接指出 Harbor Hotel 正在整修，暗示應選另一間。'
          }
        ]
      },
      {
        groupId: 'demo_p2_3',
        part: 2,
        speakers: [
          { id: 'Q3', accent: 'en-US', gender: 'male' },
          { id: 'A3', accent: 'en-GB', gender: 'female' }
        ],
        script: [],
        questions: [
          {
            qNum: 5,
            prompt: 'Could you share the access code for the third-floor printer?',
            question: '',
            options: [
              'The print shop closes at six.',
              'Let me look it up in my e-mail inbox.',
              'I already printed fifty brochures.'
            ],
            answer: 'B',
            tags: ['請求句', '間接回答'],
            difficulty: 'medium',
            explanation: '對方索取印表機密碼，(B)「讓我去信箱查一下」是典型高頻間接正確回應；(A)(C) 皆利用 print 相關字干擾。'
          }
        ]
      },

      /* ---------- Part 3 組一：兩人對話 ＋ 言外之意題（3 題） ---------- */
      {
        groupId: 'demo_p3_1',
        part: 3,
        isThreeSpeakers: false,
        hasGraphic: false,
        speakers: [
          { id: 'W1', accent: 'en-GB', gender: 'female' },
          { id: 'M1', accent: 'en-US', gender: 'male' }
        ],
        script: [
          { speaker: 'M1', text: 'Hi Claire, are we still launching the updated payroll software on Monday morning?' },
          { speaker: 'W1', text: 'Well, the IT team discovered a glitch when importing overtime records from the Taipei branch.' },
          { speaker: 'M1', text: 'Oh, no. Do you think they can resolve it over the weekend? Managers are expecting to test it on Monday.' },
          { speaker: 'W1', text: 'Honestly, half the engineers are attending a security workshop in Singapore until Tuesday.' },
          { speaker: 'M1', text: 'Got it. I will send out a memo right away to move the rollout to Thursday and keep the old system running for now.' }
        ],
        questions: [
          {
            qNum: 6,
            question: 'What problem does the woman mention?',
            options: [
              'A branch office missed a payroll deadline.',
              'Some data failed to transfer properly.',
              'An engineer misplaced a security badge.',
              'A training workshop was canceled unexpectedly.'
            ],
            answer: 'B',
            tags: ['細節轉折', '同義改寫'],
            difficulty: 'medium',
            explanation: '女士提到匯入加班紀錄時出現故障（glitch when importing overtime records），同義改寫為資料未能正確轉移。'
          },
          {
            qNum: 7,
            question: 'What does the woman imply when she says, "half the engineers are attending a security workshop in Singapore until Tuesday"?',
            options: [
              'The software issue will not be fixed by Monday.',
              'She plans to fly to Singapore next week.',
              'The company needs to hire more security guards.',
              'Overtime pay will increase next month.'
            ],
            answer: 'A',
            tags: ['言外之意'],
            difficulty: 'hard',
            explanation: '男士問週末能不能修好，女士委婉回答「一半工程師週二前都在新加坡上課」，言外之意就是週一前無法修復。'
          },
          {
            qNum: 8,
            question: 'What will the man do next?',
            options: [
              'Contact the Taipei branch manager by phone',
              'Install a backup server over the weekend',
              'Notify staff about a revised launch date',
              'Register for an upcoming workshop'
            ],
            answer: 'C',
            tags: ['結尾行動'],
            difficulty: 'medium',
            explanation: '男士最後一句說 I will send out a memo right away to move the rollout to Thursday，對應通知員工新的上線日期。'
          }
        ]
      },

      /* ---------- Part 3 組二：三人對話 ＋ 圖表題（3 題） ---------- */
      {
        groupId: 'demo_p3_2',
        part: 3,
        isThreeSpeakers: true,
        hasGraphic: true,
        graphicHtml:
          '<strong>會議場地租借表（Riverview Convention Center）</strong>' +
          '<table class="data-table mt-sm"><thead><tr><th>Hall</th><th>Seating</th><th>Audio-Visual</th><th>Daily Fee</th></tr></thead>' +
          '<tbody>' +
          '<tr><td>Oak Room</td><td>30</td><td>Projector only</td><td>$350</td></tr>' +
          '<tr><td>Maple Hall</td><td>65</td><td>Projector + Dual Mics</td><td>$600</td></tr>' +
          '<tr><td>Cedar Suite</td><td>120</td><td>Full Stage + Livestream</td><td>$1,100</td></tr>' +
          '<tr><td>Willow Room</td><td>45</td><td>Whiteboard + Speaker</td><td>$450</td></tr>' +
          '</tbody></table>',
        speakers: [
          { id: 'W1', accent: 'en-AU', gender: 'female' },
          { id: 'M1', accent: 'en-CA', gender: 'male' },
          { id: 'M2', accent: 'en-GB', gender: 'male' }
        ],
        script: [
          { speaker: 'W1', text: 'Thanks for joining me, Daniel and Liam. We need to finalize the venue for next month\'s supplier briefing.' },
          { speaker: 'M1', text: 'I just checked the registration list. Fifty-four vendors have already confirmed, and we expect a few more.' },
          { speaker: 'M2', text: 'Also, we will have two presenters taking questions together, so having two microphones is essential. We do not need livestreaming this time.' },
          { speaker: 'W1', text: 'That narrows it down quickly. Our budget cap is eight hundred dollars, so that option fits nicely.' },
          { speaker: 'M1', text: 'Great. I will call the convention center this afternoon to pay the deposit.' }
        ],
        questions: [
          {
            qNum: 9,
            question: 'What event are the speakers planning?',
            options: [
              'A product launch party',
              'A supplier briefing',
              'An employee awards dinner',
              'A quarterly board election'
            ],
            answer: 'B',
            tags: ['開頭主旨', '三人對話'],
            difficulty: 'easy',
            explanation: '女士開頭即說明是為了 next month\'s supplier briefing（供應商簡報會）挑選場地。'
          },
          {
            qNum: 10,
            question: 'Look at the graphic. Which room will the speakers most likely reserve?',
            options: ['Oak Room', 'Maple Hall', 'Cedar Suite', 'Willow Room'],
            answer: 'B',
            tags: ['圖表題', '三人對話'],
            difficulty: 'hard',
            explanation: '人數超過 54 人、需要雙麥克風（Dual Mics）、預算上限 800 美元且不需直播，對照表格唯一符合的是 Maple Hall（65 人、$600）。'
          },
          {
            qNum: 11,
            question: 'What does Daniel offer to do this afternoon?',
            options: [
              'Confirm the catering menu',
              'Test the livestream camera',
              'Submit a venue deposit',
              'E-mail the presentation slides'
            ],
            answer: 'C',
            tags: ['說話者對應', '三人對話'],
            difficulty: 'medium',
            explanation: 'M1（Daniel）最後說會打給會展中心支付訂金（pay the deposit）。'
          }
        ]
      },

      /* ---------- Part 4：電話留言 ＋ 圖表題 ＋ 時間地點更正陷阱（3 題） ---------- */
      {
        groupId: 'demo_p4_1',
        part: 4,
        hasGraphic: true,
        graphicHtml:
          '<strong>設備檢修排程表（Facility Maintenance Schedule）</strong>' +
          '<table class="data-table mt-sm"><thead><tr><th>Zone</th><th>Building</th><th>Inspector</th><th>Original Slot</th></tr></thead>' +
          '<tbody>' +
          '<tr><td>Zone A</td><td>North Wing</td><td>K. Patel</td><td>09:00 AM</td></tr>' +
          '<tr><td>Zone B</td><td>East Annex</td><td>R. Gomez</td><td>10:30 AM</td></tr>' +
          '<tr><td>Zone C</td><td>South Tower</td><td>H. Sato</td><td>01:30 PM</td></tr>' +
          '<tr><td>Zone D</td><td>West Garage</td><td>M. Brooks</td><td>03:00 PM</td></tr>' +
          '</tbody></table>',
        speakers: [{ id: 'S1', accent: 'en-GB', gender: 'female' }],
        script: [
          { speaker: 'S1', text: 'Hello, this is Hannah Sato leaving a quick message for the operations desk regarding today\'s safety inspections.' },
          { speaker: 'S1', text: 'First, please note that my inspection has not been canceled; however, because a freight elevator is being serviced in the afternoon, I need to move my check two hours later than originally listed.' },
          { speaker: 'S1', text: 'Instead of stopping by the lobby desk for keys, I already picked up the master pass from security this morning.' },
          { speaker: 'S1', text: 'Could someone alert the floor supervisors in my assigned building so they keep the storage corridor unlocked? Please text me once that is done.' }
        ],
        questions: [
          {
            qNum: 12,
            question: 'Look at the graphic. Which building will the speaker inspect today?',
            options: ['North Wing', 'East Annex', 'South Tower', 'West Garage'],
            answer: 'C',
            tags: ['圖表題', 'Part 4'],
            difficulty: 'medium',
            explanation: '講者自稱 Hannah Sato，對照表格 H. Sato 對應的建築物是 South Tower。'
          },
          {
            qNum: 13,
            question: 'What time will the speaker begin the inspection?',
            options: ['At 10:30 A.M.', 'At 1:30 P.M.', 'At 3:00 P.M.', 'At 3:30 P.M.'],
            answer: 'D',
            tags: ['時間更正陷阱', '圖表題'],
            difficulty: 'hard',
            explanation: '表中 H. Sato 原訂時間為 1:30 PM，但留言提到延後兩小時（two hours later），故為 3:30 P.M.；1:30 PM 為舊資訊陷阱。'
          },
          {
            qNum: 14,
            question: 'What does the speaker ask the listener to do?',
            options: [
              'Leave a set of keys at the lobby desk',
              'Inform supervisors to unlock a corridor',
              'Cancel the freight elevator service',
              'Meet her at the security entrance'
            ],
            answer: 'B',
            tags: ['請求動作', 'instead of 陷阱'],
            difficulty: 'medium',
            explanation: '鑰匙已經拿了（Instead of stopping by...），真正請對方做的是通知樓層主管打開儲藏室走道門鎖。'
          }
        ]
      },

      /* ---------- Part 5（2 題：詞性＋多益特殊義字彙） ---------- */
      {
        groupId: 'demo_p5_1',
        part: 5,
        questions: [
          {
            qNum: 15,
            question: 'All reimbursement forms must be submitted ______ ten business days of returning from a corporate trip.',
            options: ['within', 'among', 'between', 'behind'],
            answer: 'A',
            tags: ['文法', '介系詞'],
            difficulty: 'easy',
            explanation: 'within + 一段時間，表示「在……期限內」（在十個工作天內提交報銷單）。'
          },
          {
            qNum: 16,
            question: 'Although the keynote speaker faced technical delays, she handled the audience\'s questions ______ and stayed on schedule.',
            options: ['efficient', 'efficiency', 'efficiently', 'efficiencies'],
            answer: 'C',
            tags: ['文法', '詞性題'],
            difficulty: 'easy',
            explanation: '修飾動詞片語 handled the audience\'s questions，須選副詞 efficiently。'
          }
        ]
      },

      /* ---------- Part 6（1 篇 4 題：含句子插入題） ---------- */
      {
        groupId: 'demo_p6_1',
        part: 6,
        passage:
          'MEMORANDUM\nTo: All Staff\nFrom: Facilities Management\nSubject: Bike Storage Upgrade\n\n' +
          'Starting next Monday, the covered bicycle rack behind Building B will be closed for five days so contractors can install secure key-card gates and additional lighting. [17] ______ this period, cyclists are asked to park in the temporary outdoor racks near the East Gate.\n\n' +
          'We apologize for the short-term inconvenience, [18] ______ the upgraded facility will offer weather protection and twenty extra spaces. [19] ______.\n\n' +
          'If you do not yet have an active building key card, please visit the reception desk before Friday to [20] ______ a complimentary replacement.',
        questions: [
          {
            qNum: 17,
            question: 'Select the best word for blank [17].',
            options: ['While', 'During', 'Unless', 'Since'],
            answer: 'B',
            tags: ['文法', '介系詞與連接詞'],
            difficulty: 'easy',
            explanation: '後方接名詞片語 this period，需用介系詞 During；While 需接子句。'
          },
          {
            qNum: 18,
            question: 'Select the best word for blank [18].',
            options: ['but', 'therefore', 'nor', 'despite'],
            answer: 'A',
            tags: ['轉折語意'],
            difficulty: 'easy',
            explanation: '前句為「短期不便致歉」，後句為「升級後帶來的好處」，語意轉折選 but。'
          },
          {
            qNum: 19,
            question: 'Select the best sentence for blank [19].',
            options: [
              'The cafeteria will serve a new breakfast menu next month.',
              'Your existing employee badge will automatically grant access once the gates open.',
              'Contractors completed the parking garage painting last winter.',
              'Several bicycles were donated to a local youth center.'
            ],
            answer: 'B',
            tags: ['句子插入題', '上下文銜接'],
            difficulty: 'medium',
            explanation: '下一段立刻提到「如果您還沒有啟用的門禁卡（building key card）」，因此 [19] 必須先說明現有員工證可自動感應開啟新門禁。'
          },
          {
            qNum: 20,
            question: 'Select the best word for blank [20].',
            options: ['request', 'requesting', 'requested', 'requests'],
            answer: 'A',
            tags: ['文法', '不定詞'],
            difficulty: 'easy',
            explanation: '不定詞 to 後面接原形動詞 request（申請免費補發）。'
          }
        ]
      },

      /* ---------- Part 7（1 篇 3 題：商業公告閱讀） ---------- */
      {
        groupId: 'demo_p7_1',
        part: 7,
        passage:
          'From: customer.care@nordicbrew.example\nTo: Wholesale Partners\nDate: October 12\nSubject: Autumn Packaging Transition\n\n' +
          'Dear Partner,\n\n' +
          'Over the past year, many cafe owners have asked us to reduce single-use plastic in our wholesale coffee shipments. Beginning November 1, Nordic Brew Roasters will transition all two-kilogram espresso bags to compostable kraft pouches.\n\n' +
          'Please note that wholesale pricing and roast profiles will remain completely unchanged. However, because the new pouches have a slightly wider base, each shipping carton will hold ten bags instead of twelve. Orders placed before October 28 will still ship in our standard twelve-bag cartons.\n\n' +
          'If you manage automated shelf replenishment, we recommend updating your carton quantity in our online portal before your November delivery. For sample pouches, reply directly to this e-mail with your store address.\n\n' +
          'Warm regards,\nMartin Lindholm\nDirector of Wholesale Operations',
        questions: [
          {
            qNum: 21,
            question: 'Why is Nordic Brew Roasters changing its packaging?',
            options: [
              'To lower international shipping fees',
              'To respond to partner requests for less plastic',
              'To introduce a new dark-roast flavor',
              'To comply with a local labeling law'
            ],
            answer: 'B',
            tags: ['主旨細節'],
            difficulty: 'easy',
            explanation: '第一段明確說明許多咖啡店老闆要求減少一次性塑膠，因此更換為可堆肥牛皮紙袋。'
          },
          {
            qNum: 22,
            question: 'What is indicated about orders placed after November 1?',
            options: [
              'They will cost ten percent more per bag.',
              'They will contain fewer bags per shipping carton.',
              'They must be submitted by telephone.',
              'They will exclude espresso blends.'
            ],
            answer: 'B',
            tags: ['細節改寫'],
            difficulty: 'medium',
            explanation: '第二段提到新袋底較寬，每箱裝袋數從 12 袋減為 10 袋（fewer bags per shipping carton）。'
          },
          {
            qNum: 23,
            question: 'What should a partner do to receive a sample pouch?',
            options: [
              'Log in to the automated portal',
              'Call Martin Lindholm before October 28',
              'Send a reply e-mail with a store address',
              'Place a twelve-bag trial order'
            ],
            answer: 'C',
            tags: ['行動指令'],
            difficulty: 'easy',
            explanation: '最後一段說明想要索取試用袋，直接回覆這封信並附上店家地址即可。'
          }
        ]
      }
    ]
  };

  /* =========================================================
   * 四、模組內部狀態
   * ========================================================= */
  let questionSetsCache = [];
  let activeRun = null;      // 進行中的模擬考／練習狀態
  let runToken = 0;          // 每次開考或結束整場測驗遞增
  let audioToken = 0;        // 每次強制停音、重播或切換題組遞增，立刻終止舊的播音迴圈
  let lastGradedRecord = null;
  let answerSheetState = {
    answers: {},             // { 1: 'A', 2: 'C', ... }
    timerId: null,
    remainingSec: 120 * 60,
    running: false,
    currentAudioUrl: null
  };
  let activeObjectUrls = []; // 追蹤圖片暫存 URL，避免記憶體累積

  /* =========================================================
   * 五、工具函式：題庫正規化、安全排版、分數粗估
   * ========================================================= */

  function clearObjectUrls() {
    activeObjectUrls.forEach((u) => {
      try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ }
    });
    activeObjectUrls = [];
  }

  /**
   * 圖表 HTML 淨化（v10：DOMParser 白名單）
   * 只保留表格與基本排版標籤，屬性只留 colspan / rowspan / class，
   * script、style、iframe、on* 事件與其他一切都不保留。
   */
  const GRAPHIC_ALLOWED_TAGS = new Set([
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'DIV', 'P', 'SPAN', 'BR',
    'STRONG', 'B', 'EM', 'I', 'UL', 'OL', 'LI', 'H3', 'H4', 'CAPTION'
  ]);
  const GRAPHIC_ALLOWED_ATTRS = new Set(['colspan', 'rowspan', 'class']);

  function sanitizeGraphicHtml(html) {
    const src = String(html || '');
    if (!src) return '';
    const doc = new DOMParser().parseFromString('<!doctype html><body>' + src, 'text/html');

    const cleanNode = (node, outParent) => {
      node.childNodes.forEach((child) => {
        if (child.nodeType === 3) { // 文字節點
          outParent.appendChild(document.createTextNode(child.nodeValue));
        } else if (child.nodeType === 1) { // 元素節點
          const tag = child.tagName.toUpperCase();
          if (GRAPHIC_ALLOWED_TAGS.has(tag)) {
            const el = document.createElement(tag.toLowerCase());
            Array.from(child.attributes).forEach((attr) => {
              const name = attr.name.toLowerCase();
              if (GRAPHIC_ALLOWED_ATTRS.has(name)) el.setAttribute(name, attr.value);
            });
            cleanNode(child, el);
            outParent.appendChild(el);
          } else if (tag !== 'SCRIPT' && tag !== 'STYLE' && tag !== 'IFRAME' && tag !== 'OBJECT' && tag !== 'EMBED') {
            // 不在白名單的標籤：丟掉標籤本身，只保留裡面的純文字／允許的子元素
            cleanNode(child, outParent);
          }
        }
      });
    };

    const box = document.createElement('div');
    cleanNode(doc.body, box);
    return box.innerHTML;
  }

  /* =========================================================
   * 五之一、App 內建確認視窗（取代原生 confirm()，v10）
   * ---------------------------------------------------------
   * 原因：內建瀏覽器窗格的 confirm() 會立刻回傳 false，按鈕看起來像失效。
   * 用法：const ok = await inAppConfirm({ message, title, okText, cancelText, danger });
   * 可按 Esc、點視窗外或按「取消」＝取消；按「確定」＝確認。
   * ========================================================= */

  let confirmModalState = null;

  function injectConfirmStyles() {
    if (document.getElementById('toeic-confirm-style')) return;
    const style = document.createElement('style');
    style.id = 'toeic-confirm-style';
    style.textContent = `
      .toeic-confirm-backdrop { position: fixed; inset: 0; z-index: 100000; background: rgba(15,23,42,.55);
        display: flex; align-items: center; justify-content: center; padding: 16px; }
      .toeic-confirm-box { background: var(--card, #fff); color: var(--text, #1f2937); width: 100%; max-width: 420px;
        border-radius: 14px; padding: 20px 18px 16px; box-shadow: 0 12px 40px rgba(0,0,0,.35);
        max-height: calc(100vh - 32px); overflow-y: auto; }
      .toeic-confirm-title { font-size: 1.05rem; font-weight: 700; margin: 0 0 10px; }
      .toeic-confirm-msg { font-size: .98rem; line-height: 1.6; margin: 0 0 18px; white-space: pre-line; word-break: break-word; }
      .toeic-confirm-actions { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }
      .toeic-confirm-actions button { min-height: 44px; min-width: 96px; padding: 8px 16px; border-radius: 10px;
        font-size: 1rem; font-weight: 600; cursor: pointer; border: 1px solid #9ca3af; background: #f3f4f6; color: #111827; }
      .toeic-confirm-actions button.toeic-confirm-ok { background: #2563eb; border-color: #2563eb; color: #fff; }
      .toeic-confirm-actions button.toeic-confirm-ok.is-danger { background: #dc2626; border-color: #dc2626; }
      .toeic-confirm-actions button:focus-visible { outline: 3px solid #f59e0b; outline-offset: 2px; }
      @media (max-width: 480px) {
        .toeic-confirm-actions { flex-direction: column-reverse; }
        .toeic-confirm-actions button { width: 100%; }
      }`;
    document.head.appendChild(style);
  }

  function closeConfirmModal(result) {
    const st = confirmModalState;
    if (!st) return;
    confirmModalState = null;
    document.removeEventListener('keydown', st.onKey, true);
    st.backdrop.remove();
    try { if (st.prevFocus && st.prevFocus.focus) st.prevFocus.focus(); } catch (e) { /* 忽略 */ }
    st.resolve(result);
  }

  function inAppConfirm(options) {
    const opts = typeof options === 'string' ? { message: options } : (options || {});
    // 若已有一個視窗開著，先把它視為取消
    if (confirmModalState) closeConfirmModal(false);
    injectConfirmStyles();

    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'toeic-confirm-backdrop';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');

      const box = document.createElement('div');
      box.className = 'toeic-confirm-box';

      const title = document.createElement('h3');
      title.className = 'toeic-confirm-title';
      title.textContent = opts.title || '請確認';

      const msg = document.createElement('p');
      msg.className = 'toeic-confirm-msg';
      msg.textContent = opts.message || '';

      const actions = document.createElement('div');
      actions.className = 'toeic-confirm-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'toeic-confirm-cancel';
      cancelBtn.textContent = opts.cancelText || '取消';

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'toeic-confirm-ok' + (opts.danger ? ' is-danger' : '');
      okBtn.textContent = opts.okText || '確定';

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(title);
      box.appendChild(msg);
      box.appendChild(actions);
      backdrop.appendChild(box);

      const onKey = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          closeConfirmModal(false);
        } else if (ev.key === 'Tab') {
          // 簡易焦點鎖定：只在兩顆按鈕之間循環
          const items = [cancelBtn, okBtn];
          const idx = items.indexOf(document.activeElement);
          ev.preventDefault();
          const next = ev.shiftKey ? (idx <= 0 ? items.length - 1 : idx - 1) : (idx + 1) % items.length;
          items[next].focus();
        }
      };

      cancelBtn.addEventListener('click', () => closeConfirmModal(false));
      okBtn.addEventListener('click', () => closeConfirmModal(true));
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeConfirmModal(false);
      });
      document.addEventListener('keydown', onKey, true);

      confirmModalState = { backdrop, onKey, resolve, prevFocus: document.activeElement };
      document.body.appendChild(backdrop);
      // 預設聚焦在「取消」，避免誤按 Enter 就刪除／交卷
      cancelBtn.focus();
    });
  }

  /**
   * Part 7 雙篇／三篇：passages 可為字串陣列，或 [{label, text}] 陣列。
   * 回傳統一的 [{label, text}]；只有 1 篇或空值時回傳空陣列（沿用舊的 passage 欄位）。
   */
  function normalizePassages(raw) {
    if (!Array.isArray(raw)) return [];
    const list = raw
      .map((p, i) => {
        if (typeof p === 'string') return { label: '', text: p };
        if (p && typeof p === 'object') return { label: String(p.label || ''), text: String(p.text || '') };
        return null;
      })
      .filter((p) => p && p.text.trim() !== '');
    return list.length >= 2 ? list.slice(0, 3) : [];
  }

  /**
   * 正規化匯入的 JSON 題庫（同時相容 groups 結構與扁平 items 結構）
   */
  function normalizeQuestionSet(raw) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('JSON 根結構必須為物件。');
    }

    let groups = [];
    if (Array.isArray(raw.groups)) {
      groups = raw.groups;
    } else if (Array.isArray(raw.items)) {
      // 將扁平 items 依 groupId 自動聚合成 groups
      const map = new Map();
      raw.items.forEach((item, idx) => {
        const gKey = item.groupId || `g_${item.part || 1}_${idx}`;
        if (!map.has(gKey)) {
          map.set(gKey, {
            groupId: gKey,
            part: Number(item.part) || 1,
            isThreeSpeakers: !!item.isThreeSpeakers,
            hasGraphic: !!item.hasGraphic,
            graphicHtml: item.graphicHtml || '',
            imageKey: item.imageKey || '',
            imageHint: item.imageHint || '',
            passage: item.passage || '',
            passages: normalizePassages(item.passages),
            instruction: item.instruction || '',
            speakers: Array.isArray(item.speakers) ? item.speakers : [],
            script: Array.isArray(item.script) ? item.script : [],
            questions: []
          });
        }
        map.get(gKey).questions.push({
          qNum: Number(item.qNum) || idx + 1,
          prompt: item.prompt || '',
          question: item.question || '',
          options: Array.isArray(item.options) ? item.options : [],
          answer: String(item.answer || 'A').trim().toUpperCase(),
          tags: Array.isArray(item.tags) ? item.tags : [],
          difficulty: item.difficulty || 'medium',
          explanation: item.explanation || ''
        });
      });
      groups = Array.from(map.values());
    } else {
      throw new Error('JSON 必須包含 groups（或 items）陣列。');
    }

    // 確認題號與 Part 順序
    let autoNum = 1;
    const cleanedGroups = groups.map((g, gi) => ({
      groupId: g.groupId || `g_${gi + 1}`,
      part: Number(g.part) || 1,
      isThreeSpeakers: !!g.isThreeSpeakers,
      hasGraphic: !!g.hasGraphic,
      graphicHtml: g.graphicHtml || '',
      imageKey: g.imageKey || '',
      imageHint: g.imageHint || '',
      passage: g.passage || '',
      passages: normalizePassages(g.passages),
      instruction: g.instruction || '',
      speakers: Array.isArray(g.speakers) ? g.speakers : [],
      script: Array.isArray(g.script) ? g.script : [],
      questions: (g.questions || []).map((q) => ({
        qNum: Number(q.qNum) || autoNum++,
        prompt: q.prompt || '',
        question: q.question || '',
        options: Array.isArray(q.options) ? q.options : [],
        answer: String(q.answer || 'A').trim().toUpperCase(),
        tags: Array.isArray(q.tags) ? q.tags : [],
        difficulty: q.difficulty || 'medium',
        explanation: q.explanation || ''
      }))
    }));

    cleanedGroups.sort((a, b) => a.part - b.part);

    return {
      setId: raw.setId || window.ToeicUtils.uid('set'),
      title: raw.title || '未命名自訂題庫',
      type: raw.type || 'custom',
      createdAt: raw.createdAt || new Date().toISOString(),
      // v10：userEdited 旗標預留（目前不影響任何同步行為）；內建題庫標記由載入流程另外寫入
      userEdited: raw.userEdited === true,
      builtin: raw.builtin === true,
      builtinVersion: raw.builtinVersion !== undefined ? raw.builtinVersion : '',
      groups: cleanedGroups
    };
  }

  function countQuestionsInSet(setObj) {
    return (setObj.groups || []).reduce((sum, g) => sum + ((g.questions && g.questions.length) || 0), 0);
  }

  /**
   * 依答對比例粗估 5–495 分（每 5 分一階；僅供趨勢追蹤，非官方換算）
   */
  function estimateSectionScore(correct, total) {
    if (!total || total <= 0) return null;
    const raw = (correct / total) * 490 + 5;
    const rounded = Math.round(raw / 5) * 5;
    return Math.min(495, Math.max(5, rounded));
  }

  function formatTimer(totalSec) {
    const sec = Math.max(0, Math.floor(totalSec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  /**
   * 依題號反推新制多益所屬 Part（答案卡 200 題模式用）
   */
  function getPartByQuestionNumber(qNum) {
    if (qNum <= 6) return 1;
    if (qNum <= 31) return 2;
    if (qNum <= 70) return 3;
    if (qNum <= 100) return 4;
    if (qNum <= 130) return 5;
    if (qNum <= 146) return 6;
    return 7;
  }

  /* =========================================================
   * 五之二、內建題庫自動載入與 userEdited 預留（v10）
   * ---------------------------------------------------------
   * - 啟動時讀取 questionsets/index.json（網路優先；離線時用 Service Worker 快取）
   * - 本機沒有該 setId → 匯入；本機是內建題庫且 version 較新、且使用者沒改過 → 更新題庫內容
   * - 只寫入「單一題庫」：絕不呼叫 importBackupObject，不碰單字、作答紀錄與其他題庫
   * - 內建題庫匯入不算「使用者新進度」（會還原本機修改時間，不會讓同步按鈕誤報有新進度）
   * - 使用者刪除內建題庫後，記錄在本機清單，之後不再自動補回
   * ========================================================= */

  const BUILTIN_INDEX_URL = './questionsets/index.json';
  let builtinIndexCache = null;   // 本次開啟 App 期間已讀到的 index.json
  let builtinBusy = false;

  function builtinTombstoneKey() {
    const suffix = (window.ToeicAccount && window.ToeicAccount.suffix) ? window.ToeicAccount.suffix() : '';
    return 'toeic900_builtin_removed' + suffix;
  }

  function readBuiltinTombstones() {
    try {
      const list = JSON.parse(localStorage.getItem(builtinTombstoneKey()) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function addBuiltinTombstone(setId) {
    try {
      const list = readBuiltinTombstones();
      if (!list.includes(setId)) list.push(setId);
      localStorage.setItem(builtinTombstoneKey(), JSON.stringify(list));
    } catch (e) { /* 忽略 */ }
  }

  /** 版本比較：支援數字或 1.2.3 形式；a 比 b 新回傳 true */
  function isNewerVersion(a, b) {
    const pa = String(a === undefined || a === null ? '' : a).split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b === undefined || b === null || b === '' ? '0' : b).split('.').map((x) => parseInt(x, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const x = pa[i] || 0;
      const y = pb[i] || 0;
      if (x !== y) return x > y;
    }
    return false;
  }

  /** 網路優先；失敗時改讀 Service Worker 的快取 */
  async function fetchJsonNetworkFirst(url) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (res && res.ok) return await res.json();
    } catch (e) { /* 走快取 */ }
    if (typeof caches !== 'undefined') {
      const hit = await caches.match(url);
      if (hit) return await hit.json();
    }
    return null;
  }

  /**
   * 檢查並載入內建題庫；回傳是否有新增或更新（呼叫端據此重畫清單）。
   * 任何失敗都只在主控台記錄，不影響 App 正常使用。
   */
  async function ensureBuiltinQuestionSets() {
    if (builtinBusy) return false;
    builtinBusy = true;
    let changed = false;
    try {
      const index = await fetchJsonNetworkFirst(BUILTIN_INDEX_URL);
      if (index && Array.isArray(index.sets)) builtinIndexCache = index;
      const entries = (builtinIndexCache && builtinIndexCache.sets) || [];
      if (entries.length === 0) return false;

      const tombstones = readBuiltinTombstones();
      const prevModified = window.ToeicDB.getLocalModifiedAt();

      for (const entry of entries) {
        try {
          const id = String(entry && entry.id || '');
          const file = String(entry && entry.file || '');
          if (!id || !/^[A-Za-z0-9_.-]+\.json$/.test(file)) continue; // 檔名只允許安全字元，避免路徑跳脫
          if (tombstones.includes(id)) continue;

          const local = await window.ToeicDB.get(window.ToeicDB.STORES.QUESTION_SETS, id);
          const version = entry.version !== undefined ? entry.version : 1;

          if (local) {
            // 本機已有：只有「內建題庫、版本較新、使用者沒改過」才更新內容
            if (!local.builtin) continue;
            if (local.userEdited === true) continue;
            if (!isNewerVersion(version, local.builtinVersion)) continue;
          }

          const raw = await fetchJsonNetworkFirst('./questionsets/' + file);
          if (!raw || typeof raw !== 'object') continue;
          raw.setId = id;
          if (entry.title && !raw.title) raw.title = entry.title;
          const normalized = normalizeQuestionSet(raw);
          normalized.builtin = true;
          normalized.builtinVersion = version;
          normalized.userEdited = false;
          if (local && local.createdAt) normalized.createdAt = local.createdAt;
          if (countQuestionsInSet(normalized) === 0) continue;

          await window.ToeicDB.put(window.ToeicDB.STORES.QUESTION_SETS, normalized);
          changed = true;
          window.ToeicUtils.toast(local
            ? `內建題庫「${normalized.title}」已更新到新版`
            : `已自動載入內建題庫「${normalized.title}」（${countQuestionsInSet(normalized)} 題）`, 3600);
        } catch (err) {
          console.warn('內建題庫載入失敗：', entry, err);
        }
      }

      // 內建題庫不算使用者進度：還原本機修改時間，避免雲端同步按鈕誤報「有新進度」
      if (changed) window.ToeicDB.setLocalModifiedExact(prevModified);
    } catch (err) {
      console.warn('內建題庫檢查失敗（不影響使用）：', err);
    } finally {
      builtinBusy = false;
    }
    return changed;
  }

  /**
   * userEdited 預留：未來有「編輯題目／解析」功能時，在儲存處呼叫這個函式，
   * 該題庫就不會再被內建更新覆蓋。目前沒有任何畫面呼叫它，也不改變現有同步行為。
   */
  async function markQuestionSetUserEdited(setId) {
    const set = await window.ToeicDB.get(window.ToeicDB.STORES.QUESTION_SETS, setId);
    if (!set || set.userEdited === true) return false;
    set.userEdited = true;
    await window.ToeicDB.put(window.ToeicDB.STORES.QUESTION_SETS, set);
    return true;
  }

  /* =========================================================
   * 六、題庫清單、下拉選單與 Part 1 圖片庫管理
   * ========================================================= */

  async function refreshBank() {
    questionSetsCache = await window.ToeicDB.getAll(window.ToeicDB.STORES.QUESTION_SETS);
    questionSetsCache.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    // 更新大廳下拉選單
    const select = $('exam-set-select');
    if (select) {
      if (questionSetsCache.length === 0) {
        select.innerHTML = `<option value="">（尚無題庫，請點下方「載入內建體驗模擬題組」或匯入 JSON）</option>`;
      } else {
        select.innerHTML = questionSetsCache
          .map((s) => `<option value="${window.ToeicUtils.escapeHtml(s.setId)}">${window.ToeicUtils.escapeHtml(s.title)}（共 ${countQuestionsInSet(s)} 題）</option>`)
          .join('');
      }
    }

    // 更新題庫管理清單
    const listEl = $('exam-bank-list');
    if (listEl) {
      if (questionSetsCache.length === 0) {
        listEl.innerHTML = `<p class="muted">目前尚未匯入任何題庫 JSON。可先回大廳載入體驗題組，或複製上方提示詞請 AI 產生原創題庫。</p>`;
      } else {
        listEl.innerHTML = questionSetsCache.map((s) => {
          const parts = Array.from(new Set((s.groups || []).map((g) => `P${g.part}`))).join(' / ');
          return `
            <div class="q-block">
              <div class="card-head">
                <div>
                  <strong>${window.ToeicUtils.escapeHtml(s.title)}</strong>
                  <div class="muted">含 ${parts} · 共 ${countQuestionsInSet(s)} 題 · ID: ${window.ToeicUtils.escapeHtml(s.setId)}</div>
                </div>
                <button class="btn btn-sm btn-danger btn-del-set" data-id="${window.ToeicUtils.escapeHtml(s.setId)}">刪除題庫</button>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    await refreshMediaLists();
  }

  /**
   * 刷新本機圖片庫（Part 1 / 圖表）與答案卡 MP3 下拉選單
   */
  async function refreshMediaLists() {
    clearObjectUrls();
    const [images, mp3s] = await Promise.all([
      window.ToeicDB.getMediaByType('image'),
      window.ToeicDB.getMediaByType('mp3')
    ]);

    // Part 1 圖片縮圖格
    const imgContainer = $('media-image-list');
    if (imgContainer) {
      if (images.length === 0) {
        imgContainer.innerHTML = `<p class="muted">尚未上傳任何 Part 1 或圖表圖片。</p>`;
      } else {
        imgContainer.innerHTML = images.map((img) => {
          const url = URL.createObjectURL(img.blob);
          activeObjectUrls.push(url);
          return `
            <div class="media-card">
              <img src="${url}" alt="${window.ToeicUtils.escapeHtml(img.mediaId)}" />
              <div class="mt-sm"><strong>${window.ToeicUtils.escapeHtml(img.mediaId)}</strong></div>
              <div class="muted">${window.ToeicUtils.escapeHtml(img.name)}</div>
              <button class="btn btn-sm btn-ghost btn-del-media mt-sm" data-id="${window.ToeicUtils.escapeHtml(img.mediaId)}">刪除</button>
            </div>
          `;
        }).join('');
      }
    }

    // 答案卡本機 MP3 下拉選單
    const mp3Select = $('as-mp3-select');
    if (mp3Select) {
      const prev = mp3Select.value;
      mp3Select.innerHTML =
        `<option value="">（不播音檔，只用答案卡）</option>` +
        mp3s
          .map((m) => `<option value="${window.ToeicUtils.escapeHtml(m.mediaId)}">${window.ToeicUtils.escapeHtml(m.name)}（${(m.size / 1048576).toFixed(1)} MB）</option>`)
          .join('');
      if (prev) mp3Select.value = prev;
    }
  }

  /* =========================================================
   * 七、開考、計時與聽力真實節奏播放引擎
   * ========================================================= */

  /**
   * 強制停止目前所有語音播放並立即作廢任何進行中的非同步播音迴圈（不影響測驗計時）
   */
  function forceStopAudio() {
    audioToken++;
    window.ToeicTTS.stop();
  }

  function stopActiveRun() {
    runToken++;
    forceStopAudio();
    if (activeRun && activeRun.timerId) {
      clearInterval(activeRun.timerId);
    }
    activeRun = null;
  }

  async function startExamSession(override) {
    // 關鍵：在任何 await 之前同步解鎖手機語音引擎，避免 iOS Safari 靜音攔截
    window.ToeicTTS.unlock();
    let setObj, groups, mode, rate;
    if (override && override.setObj) {
      ({ setObj, groups, mode, rate } = override);
    } else {
      const setId = $('exam-set-select')?.value;
      if (!setId) {
        window.ToeicUtils.toast('請先點「載入內建體驗模擬題組」或匯入題庫 JSON！');
        return;
      }

      setObj = questionSetsCache.find((s) => s.setId === setId);
      if (!setObj) return;

      mode = $('exam-mode-select')?.value || 'exam';
      const partFilter = $('exam-part-select')?.value || 'all';
      rate = Number($('exam-rate-select')?.value) || 1.0;

      // 篩選本次要考的題組
      groups = setObj.groups.slice();
      if (mode === 'practice' && partFilter !== 'all') {
        const pNum = Number(partFilter);
        groups = groups.filter((g) => g.part === pNum);
      }

      if (groups.length === 0) {
        window.ToeicUtils.toast(`這個題庫沒有 Part ${partFilter} 的題目，請切換其他 Part 或題庫。`);
        return;
      }
    }

    stopActiveRun();
    const myToken = ++runToken;

    const hasListening = groups.some((g) => g.part <= 4);
    const hasReading = groups.some((g) => g.part >= 5);

    activeRun = {
      token: myToken,
      setObj,
      mode, // 'exam' | 'practice'
      rate,
      groups,
      currentGroupIdx: 0,
      phase: hasListening ? 'listening' : 'reading',
      answers: {}, // { qNum: 'A' }
      showScript: false,
      startedAt: Date.now(),
      remainingSec: mode === 'exam' ? (hasListening ? 45 * 60 : 75 * 60) : 0,
      timerId: null,
      hasReading
    };

    // 切換畫面到作答區
    $('exam-view-lobby')?.classList.add('hidden');
    $('exam-view-wrongbook')?.classList.add('hidden');
    $('exam-result')?.classList.add('hidden');
    $('exam-runner')?.classList.remove('hidden');

    const badge = $('runner-mode-badge');
    if (badge) {
      badge.textContent = mode === 'exam' ? '正式模擬考' : '單 Part 練習';
      badge.className = `badge ${mode === 'exam' ? 'badge-core' : 'badge-green'}`;
    }

    // 啟動計時器（正式模式倒數，練習模式正數）
    updateRunnerTimerDisplay();
    activeRun.timerId = setInterval(() => {
      if (!activeRun || activeRun.token !== myToken) return;
      if (activeRun.mode === 'exam') {
        activeRun.remainingSec--;
        updateRunnerTimerDisplay();
        if (activeRun.remainingSec <= 0) {
          if (activeRun.phase === 'listening' && activeRun.hasReading) {
            switchExamToReadingPhase();
          } else {
            window.ToeicUtils.toast('考試時間到，系統已自動交卷！');
            submitActiveExam();
          }
        }
      } else {
        activeRun.remainingSec++;
        updateRunnerTimerDisplay();
      }
    }, 1000);

    if (mode === 'exam' && activeRun.phase === 'listening') {
      // 正式模擬考：由引擎依考場真實節奏連續驅動聽力大題
      runStrictExamListeningLoop(myToken);
    } else {
      await renderCurrentGroup();
      if (mode === 'practice' && groups[0].part <= 4) {
        playSingleGroupAudio(groups[0], myToken);
      }
    }
  }

  function updateRunnerTimerDisplay() {
    const el = $('runner-timer');
    if (!el || !activeRun) return;
    if (activeRun.mode === 'exam') {
      const label = activeRun.phase === 'listening' ? '聽力倒數' : '閱讀倒數';
      el.textContent = `${label} ${formatTimer(activeRun.remainingSec)}`;
    } else {
      el.textContent = `練習計時 ${formatTimer(activeRun.remainingSec)}`;
    }
  }

  /**
   * 正式模擬考：聽力結束後自動進入閱讀 75 分鐘計時
   */
  async function switchExamToReadingPhase() {
    if (!activeRun) return;
    forceStopAudio();

    const firstReadingIdx = activeRun.groups.findIndex((g) => g.part >= 5);
    if (firstReadingIdx === -1) {
      $('runner-audio-status').textContent = '聽力測驗播放完畢，請點右上角「交卷計分」。';
      return;
    }

    activeRun.phase = 'reading';
    activeRun.remainingSec = 75 * 60;
    activeRun.currentGroupIdx = firstReadingIdx;
    updateRunnerTimerDisplay();
    window.ToeicUtils.toast('聽力測驗結束！已自動切換至閱讀測驗（75 分鐘）。', 4200);
    await renderCurrentGroup();
  }

  /**
   * 正式模擬考聽力連續播放主迴圈（不可暫停、不可回放、含 Part 說明與作答空檔）
   */
  async function runStrictExamListeningLoop(myToken) {
    forceStopAudio();
    const myAudioToken = audioToken;
    const isCancelled = () =>
      !activeRun || activeRun.token !== myToken || audioToken !== myAudioToken || activeRun.phase !== 'listening';
    let lastPart = 0;

    for (let i = 0; i < activeRun.groups.length; i++) {
      if (isCancelled()) return;
      const group = activeRun.groups[i];
      if (group.part >= 5) break; // 進入閱讀題即跳出聽力迴圈

      activeRun.currentGroupIdx = i;
      await renderCurrentGroup();
      if (isCancelled()) return;

      // 切換到新 Part 時，先播報該 Part 英文說明
      if (group.part !== lastPart) {
        lastPart = group.part;
        setAudioStatus(`正在播放 ${PART_NAMES[group.part]} 作答說明…`, '考場旁白');
        const dirRes = await window.ToeicTTS.speak(PART_DIRECTIONS[group.part], {
          accent: 'en-US',
          gender: 'male',
          rate: activeRun.rate
        });
        if (isCancelled() || (dirRes && dirRes.cancelled)) return;
        await window.ToeicUtils.sleep(1200, isCancelled);
        if (isCancelled()) return;
      }

      // 依考場節奏播音並自動留作答秒數
      await playGroupAudioWithPacing(group, myToken, myAudioToken, true);
      if (isCancelled()) return;
    }

    if (isCancelled()) return;
    if (activeRun.hasReading) {
      await switchExamToReadingPhase();
    } else {
      setAudioStatus('本回聽力已全數播放完畢！請點右上角「交卷計分」。', '完成');
    }
  }

  /**
   * 單 Part 練習模式：先強制停止任何舊音訊，再獨立啟動本題組播音
   */
  async function playSingleGroupAudio(group, myToken) {
    forceStopAudio();
    if (!group || group.part >= 5) return;
    const myAudioToken = audioToken;
    await playGroupAudioWithPacing(group, myToken, myAudioToken, false);
  }

  function setAudioStatus(text, speakerText = '') {
    const statusEl = $('runner-audio-status');
    const spEl = $('runner-speaker-badge');
    if (statusEl) statusEl.textContent = text;
    if (spEl) {
      spEl.textContent = speakerText;
      spEl.classList.toggle('hidden', !speakerText);
    }
  }

  /**
   * 顯示秒數倒數空檔（正式模式 Part 1–2 約 5 秒；Part 3–4 每題約 8 秒）
   */
  async function waitAnswerPause(seconds, label, isCancelled) {
    for (let s = seconds; s > 0; s--) {
      if (isCancelled()) return;
      setAudioStatus(`${label}（剩餘 ${s} 秒）`, '作答空檔');
      await window.ToeicUtils.sleep(1000, isCancelled);
    }
  }

  /**
   * 核心播音引擎：
   * - Part 1：播 Number X -> (A)(B)(C)(D)，不顯示文字
   * - Part 2：播 Number X -> 問句 -> (A)(B)(C)（問答雙人不同聲），不顯示文字
   * - Part 3 / 4：兩人或三人對話分派獨立聲音與口音 -> 逐題播問題（正式模式每題後留 8 秒）
   */
  async function playGroupAudioWithPacing(group, myToken, myAudioToken, isStrictExam) {
    const isCancelled = () => !activeRun || activeRun.token !== myToken || audioToken !== myAudioToken;
    const rate = activeRun.rate || 1.0;

    // 統一封裝單句播音：只要中途觸發強制停止或切換題組，立刻回傳 false 中斷整個播音迴圈
    const speakStep = async (text, opts) => {
      if (isCancelled()) return false;
      const res = await window.ToeicTTS.speak(text, opts);
      return !(isCancelled() || (res && res.cancelled));
    };

    // 旁白聲音（固定清晰美式男聲播報題號與指示）
    const announcerVoice = window.ToeicTTS.selectVoice({ accent: 'en-US', gender: 'male' });

    if (group.part === 1) {
      const voiceMap = window.ToeicTTS.assignSpeakerVoices(
        group.speakers && group.speakers.length ? group.speakers : [{ id: 'N1', accent: 'en-US', gender: 'female' }]
      );
      const sp = Object.values(voiceMap)[0];
      const accentTag = window.ToeicTTS.accentLabel(sp.accent);

      for (const q of group.questions) {
        if (isCancelled()) return;
        setAudioStatus(`正在播放第 ${q.qNum} 題（選項不印出，請專心聽）`, accentTag);
        if (!(await speakStep(`Number ${q.qNum}. Look at the picture.`, { voice: announcerVoice, rate }))) return;

        const letters = ['A', 'B', 'C', 'D'];
        for (let i = 0; i < q.options.length; i++) {
          if (isCancelled()) return;
          setAudioStatus(`第 ${q.qNum} 題 — 播放選項 (${letters[i]})`, accentTag);
          if (!(await speakStep(`${letters[i]}. ${q.options[i]}`, {
            voice: sp.voice,
            accent: sp.accent,
            pitch: sp.pitch,
            rate
          }))) return;
          await window.ToeicUtils.sleep(550, isCancelled);
          if (isCancelled()) return;
        }

        if (isStrictExam) {
          await waitAnswerPause(PAUSE_SEC_PART12, `第 ${q.qNum} 題作答時間`, isCancelled);
          if (isCancelled()) return;
        }
      }
      if (!isCancelled()) setAudioStatus('本題播放完畢（練習模式可重播或查看聽力稿）', accentTag);
      return;
    }

    if (group.part === 2) {
      const defaultSp = [
        { id: 'Q', accent: window.ToeicTTS.pickExamAccent('mix'), gender: 'female' },
        { id: 'A', accent: window.ToeicTTS.pickExamAccent('mix'), gender: 'male' }
      ];
      const voiceMap = window.ToeicTTS.assignSpeakerVoices(
        group.speakers && group.speakers.length >= 2 ? group.speakers : defaultSp
      );
      const spList = Object.values(voiceMap);
      const spQ = spList[0];
      const spA = spList[1] || spList[0];

      for (const q of group.questions) {
        if (isCancelled()) return;
        setAudioStatus(`正在播放第 ${q.qNum} 題問句（只播不印）`, window.ToeicTTS.accentLabel(spQ.accent));
        if (!(await speakStep(`Number ${q.qNum}.`, { voice: announcerVoice, rate }))) return;
        if (!(await speakStep(q.prompt, {
          voice: spQ.voice,
          accent: spQ.accent,
          pitch: spQ.pitch,
          rate
        }))) return;
        await window.ToeicUtils.sleep(700, isCancelled);
        if (isCancelled()) return;

        const letters = ['A', 'B', 'C'];
        for (let i = 0; i < Math.min(3, q.options.length); i++) {
          if (isCancelled()) return;
          setAudioStatus(`第 ${q.qNum} 題 — 播放選項 (${letters[i]})`, window.ToeicTTS.accentLabel(spA.accent));
          if (!(await speakStep(`${letters[i]}. ${q.options[i]}`, {
            voice: spA.voice,
            accent: spA.accent,
            pitch: spA.pitch,
            rate
          }))) return;
          await window.ToeicUtils.sleep(500, isCancelled);
          if (isCancelled()) return;
        }

        if (isStrictExam) {
          await waitAnswerPause(PAUSE_SEC_PART12, `第 ${q.qNum} 題作答時間`, isCancelled);
          if (isCancelled()) return;
        }
      }
      if (!isCancelled()) setAudioStatus('本題播放完畢（練習模式可重播或查看聽力稿）', '');
      return;
    }

    // Part 3（兩人／三人對話）與 Part 4（單人獨白）
    const qs = group.questions || [];
    const firstNum = qs[0] ? qs[0].qNum : 1;
    const lastNum = qs[qs.length - 1] ? qs[qs.length - 1].qNum : firstNum;
    const kindWord = group.part === 3 ? 'conversation' : 'talk';
    const graphicPhrase = group.hasGraphic ? ' and graphic' : '';

    // 為每位說話者分配不重複的聲音與口音
    const speakerDefs = (group.speakers && group.speakers.length)
      ? group.speakers
      : [{ id: 'S1', accent: window.ToeicTTS.pickExamAccent('mix'), gender: 'female' }];
    const voiceMap = window.ToeicTTS.assignSpeakerVoices(speakerDefs);

    setAudioStatus(`播放題組前導：Questions ${firstNum}–${lastNum}`, '考場旁白');
    if (!(await speakStep(
      `Questions ${firstNum} through ${lastNum} refer to the following ${kindWord}${graphicPhrase}.`,
      { voice: announcerVoice, rate }
    ))) return;
    await window.ToeicUtils.sleep(600, isCancelled);
    if (isCancelled()) return;

    // 逐句播放對話或獨白
    const lines = group.script || [];
    for (let idx = 0; idx < lines.length; idx++) {
      if (isCancelled()) return;
      const line = lines[idx];
      const spInfo = voiceMap[line.speaker] || Object.values(voiceMap)[0];
      const tag = isStrictExam
        ? `${group.part === 3 ? '對話中' : '獨白中'}（第 ${idx + 1}/${lines.length} 句）`
        : `${line.speaker} · ${window.ToeicTTS.accentLabel(spInfo.accent)}`;

      setAudioStatus(`正在播放第 ${firstNum}–${lastNum} 題音訊…`, tag);
      if (!(await speakStep(line.text, {
        voice: spInfo.voice,
        accent: spInfo.accent,
        pitch: spInfo.pitch,
        rate
      }))) return;
      await window.ToeicUtils.sleep(320, isCancelled);
      if (isCancelled()) return;
    }

    // 對話／獨白播完後，依序朗讀每道題目並在正式模式留 8 秒作答空檔
    for (const q of qs) {
      if (isCancelled()) return;
      setAudioStatus(`朗讀第 ${q.qNum} 題問題…`, '考場旁白');
      if (!(await speakStep(`Number ${q.qNum}. ${q.question}`, {
        voice: announcerVoice,
        rate
      }))) return;

      if (isStrictExam) {
        await waitAnswerPause(PAUSE_SEC_PART34, `第 ${q.qNum} 題作答與預看時間`, isCancelled);
        if (isCancelled()) return;
      } else {
        await window.ToeicUtils.sleep(800, isCancelled);
        if (isCancelled()) return;
      }
    }

    if (!isCancelled()) {
      setAudioStatus(`第 ${firstNum}–${lastNum} 題組播放完畢`, '');
    }
  }

  /* =========================================================
   * 八、作答畫面渲染（嚴格區分 Part 1–2 隱藏選項 vs Part 3–7 顯示題目）
   * ========================================================= */

  async function renderCurrentGroup() {
    if (!activeRun) return;
    const group = activeRun.groups[activeRun.currentGroupIdx];
    if (!group) return;

    const isListening = group.part <= 4;
    const isStrictListening = activeRun.mode === 'exam' && activeRun.phase === 'listening';

    $('runner-part-label').textContent =
      `${PART_NAMES[group.part] || `Part ${group.part}`}` +
      (group.isThreeSpeakers ? ' · 三人對話' : '') +
      (group.hasGraphic ? ' · 圖表題' : '');

    // 聽力控制條顯示設定
    $('runner-audio-bar')?.classList.toggle('hidden', !isListening);
    $('runner-practice-controls')?.classList.toggle('hidden', isStrictListening || !isListening);

    // 導覽按鈕（正式考聽力階段鎖定不可跳題）
    const navControls = $('runner-nav-controls');
    if (navControls) {
      navControls.classList.toggle('hidden', isStrictListening);
    }
    const prevBtn = $('btn-prev-q');
    const nextBtn = $('btn-next-q');
    if (prevBtn) {
      const minIdx = activeRun.mode === 'exam' && activeRun.phase === 'reading'
        ? activeRun.groups.findIndex((g) => g.part >= 5)
        : 0;
      prevBtn.disabled = activeRun.currentGroupIdx <= minIdx;
    }
    if (nextBtn) {
      nextBtn.disabled = activeRun.currentGroupIdx >= activeRun.groups.length - 1;
    }

    const qNums = (group.questions || []).map((q) => q.qNum);
    const progText = qNums.length > 1
      ? `第 ${qNums[0]}–${qNums[qNums.length - 1]} 題（題組 ${activeRun.currentGroupIdx + 1} / ${activeRun.groups.length}）`
      : `第 ${qNums[0]} 題（${activeRun.currentGroupIdx + 1} / ${activeRun.groups.length}）`;
    if ($('runner-progress')) $('runner-progress').textContent = progText;

    // 組合題目主體 HTML
    const area = $('runner-question-area');
    let html = '';

    // 1. Part 1 照片或自訂圖表圖片（優先從本機 IndexedDB 載入，找不到則自動讀取 GitHub 的 ./images/ 資料夾）
    if (group.imageKey || group.imageUrl) {
      const media = group.imageKey
        ? await window.ToeicDB.get(window.ToeicDB.STORES.MEDIA_FILES, group.imageKey)
        : null;
      if (media && media.blob) {
        const imgUrl = URL.createObjectURL(media.blob);
        activeObjectUrls.push(imgUrl);
        html += `<img class="q-image" src="${imgUrl}" alt="題目圖片 ${window.ToeicUtils.escapeHtml(group.imageKey)}" />`;
      } else {
        const safeKey = window.ToeicUtils.escapeHtml(group.imageKey || '');
        const remoteSrc = group.imageUrl
          ? window.ToeicUtils.escapeHtml(group.imageUrl)
          : `./images/${encodeURIComponent(group.imageKey)}.jpg`;
        const fallbackHint = window.ToeicUtils.escapeHtml(
          group.imageHint || '可將圖片放入 GitHub 的 images 資料夾，或至「題庫 JSON 與 Part 1 圖片管理」上傳本機照片。'
        );
        html += `
          <div class="q-image-wrap">
            <img class="q-image" src="${remoteSrc}" data-key="${safeKey}" data-try="0" alt="題目圖片 ${safeKey}" />
            <div class="q-graphic hidden q-img-fallback">
              <strong>Part 1 照片區（找不到圖片 <code>${safeKey}</code>）</strong>
              <p class="muted mt-sm">${fallbackHint}</p>
            </div>
          </div>
        `;
      }
    } else if (group.part === 1 && group.imageHint) {
      html += `<div class="q-graphic">${window.ToeicUtils.escapeHtml(group.imageHint)}</div>`;
    }

    // 2. Part 3 / 4 圖表 HTML
    if (group.graphicHtml) {
      html += `<div class="q-graphic">${sanitizeGraphicHtml(group.graphicHtml)}</div>`;
    }

    // 3. Part 6 / 7 閱讀文章（Part 7 可有雙篇、三篇）
    if (Array.isArray(group.passages) && group.passages.length >= 2) {
      const esc = window.ToeicUtils.escapeHtml;
      const qNums = (group.questions || []).map((q) => q.qNum);
      const range = qNums.length > 1 ? `第 ${qNums[0]}–${qNums[qNums.length - 1]} 題` : `第 ${qNums[0]} 題`;
      const cnNum = ['', '', '兩', '三'][group.passages.length] || group.passages.length;
      const intro = group.instruction || `${range}請參考以下${cnNum}篇文章。`;
      html += `<div class="q-multi-intro">${esc(intro)}</div>`;
      group.passages.forEach((p, i) => {
        const label = p.label || `文章 ${i + 1}`;
        html += `<div class="q-passage q-passage-multi"><div class="q-passage-label">${esc(label)}</div>${esc(p.text)}</div>`;
      });
    } else if (group.passage) {
      if (Number(group.part) === 7 && group.instruction) {
        html += `<div class="q-multi-intro">${window.ToeicUtils.escapeHtml(group.instruction)}</div>`;
      }
      html += `<div class="q-passage">${window.ToeicUtils.escapeHtml(group.passage)}</div>`;
    }

    // 4. 各題選項區塊
    const letters = ['A', 'B', 'C', 'D'];
    (group.questions || []).forEach((q) => {
      const chosen = activeRun.answers[q.qNum] || '';
      const hideOptionText = group.part === 1 || group.part === 2;
      const optCount = group.part === 2 ? 3 : 4;

      let optionsHtml = '';
      for (let i = 0; i < optCount; i++) {
        const letter = letters[i];
        const checked = chosen === letter ? 'checked' : '';
        const textDisplay = hideOptionText
          ? `<strong>(${letter})</strong> <span class="muted">（依新制多益規則，選項僅播放不印出）</span>`
          : `<strong>(${letter})</strong> ${window.ToeicUtils.escapeHtml(q.options[i] || '')}`;

        optionsHtml += `
          <label class="option-label">
            <input type="radio" name="q_${q.qNum}" value="${letter}" data-qnum="${q.qNum}" ${checked} />
            <span>${textDisplay}</span>
          </label>
        `;
      }

      html += `
        <div class="q-block">
          <div><strong>第 ${q.qNum} 題</strong> ${!hideOptionText && q.question ? window.ToeicUtils.escapeHtml(q.question) : ''}</div>
          ${optionsHtml}
        </div>
      `;
    });

    // 5. 練習模式專屬：聽力稿與解析展開區
    if (activeRun.mode === 'practice' && activeRun.showScript && isListening) {
      let scriptHtml = '';
      if (group.part === 1) {
        scriptHtml = (group.questions || []).map((q) =>
          `<div><strong>第 ${q.qNum} 題選項原稿：</strong><br>` +
          q.options.map((o, idx) => `(${letters[idx]}) ${window.ToeicUtils.escapeHtml(o)}`).join('<br>') +
          `<div class="muted mt-sm">正解：${q.answer} ｜ ${window.ToeicUtils.escapeHtml(q.explanation || '')}</div></div>`
        ).join('<hr class="divider"/>');
      } else if (group.part === 2) {
        scriptHtml = (group.questions || []).map((q) =>
          `<div><strong>第 ${q.qNum} 題問句：</strong>${window.ToeicUtils.escapeHtml(q.prompt)}<br>` +
          q.options.slice(0, 3).map((o, idx) => `(${letters[idx]}) ${window.ToeicUtils.escapeHtml(o)}`).join('<br>') +
          `<div class="muted mt-sm">正解：${q.answer} ｜ ${window.ToeicUtils.escapeHtml(q.explanation || '')}</div></div>`
        ).join('<hr class="divider"/>');
      } else {
        const spMap = {};
        (group.speakers || []).forEach((s) => { spMap[s.id] = window.ToeicTTS.accentLabel(s.accent); });
        scriptHtml = (group.script || []).map((line) =>
          `<div><strong>${window.ToeicUtils.escapeHtml(line.speaker)}</strong> <span class="muted">(${spMap[line.speaker] || ''})</span>: ${window.ToeicUtils.escapeHtml(line.text)}</div>`
        ).join('');
        scriptHtml += '<hr class="divider"/>' + (group.questions || []).map((q) =>
          `<div class="muted">第 ${q.qNum} 題正解：<strong>${q.answer}</strong> ｜ ${window.ToeicUtils.escapeHtml(q.explanation || '')}</div>`
        ).join('');
      }
      html += `<div class="script-box"><strong>聽力逐字稿與解析（練習模式）</strong><div class="mt-sm">${scriptHtml}</div></div>`;
    }

    area.innerHTML = html;

    // 圖片載入失敗時依序嘗試 .png / .webp，全數失敗才顯示文字示意框
    area.querySelectorAll('.q-image-wrap img.q-image').forEach((img) => {
      img.addEventListener('error', () => {
        const key = img.dataset.key;
        const step = Number(img.dataset.try || 0);
        const exts = ['.png', '.webp', '.jpeg'];
        if (key && step < exts.length) {
          img.dataset.try = String(step + 1);
          img.src = `./images/${encodeURIComponent(key)}${exts[step]}`;
        } else {
          img.classList.add('hidden');
          img.parentElement?.querySelector('.q-img-fallback')?.classList.remove('hidden');
        }
      });
    });

    // 綁定選項作答監聽
    area.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        const qNum = Number(e.target.dataset.qnum);
        activeRun.answers[qNum] = e.target.value;
        renderNavGrid();
      });
    });

    renderNavGrid();
  }

  function renderNavGrid() {
    const grid = $('runner-nav-grid');
    if (!grid || !activeRun) return;

    const isStrictListening = activeRun.mode === 'exam' && activeRun.phase === 'listening';
    const minIdx = activeRun.mode === 'exam' && activeRun.phase === 'reading'
      ? activeRun.groups.findIndex((g) => g.part >= 5)
      : 0;

    let html = '';
    activeRun.groups.forEach((g, idx) => {
      const isCurrent = idx === activeRun.currentGroupIdx;
      const locked = isStrictListening || idx < minIdx;
      (g.questions || []).forEach((q) => {
        const answered = !!activeRun.answers[q.qNum];
        html += `<button type="button" class="nav-dot ${isCurrent ? 'current' : ''} ${answered ? 'answered' : ''}" data-gidx="${idx}" ${locked ? 'disabled' : ''}>${q.qNum}</button>`;
      });
    });
    grid.innerHTML = html;
  }

  /* =========================================================
   * 九、交卷評分、粗估分數與六大錯因標記
   * ========================================================= */

  async function submitActiveExam() {
    if (!activeRun) return;
    const runSnapshot = activeRun;
    stopActiveRun();

    const durationSec = Math.round((Date.now() - runSnapshot.startedAt) / 1000);
    const partStats = {};
    const wrongItems = [];
    const attemptedKeys = [];
    const isWrongBookRun = runSnapshot.setObj.setId === WRONGBOOK_SET_ID;

    let lCorrect = 0, lTotal = 0, rCorrect = 0, rTotal = 0;

    runSnapshot.groups.forEach((g) => {
      if (!partStats[g.part]) partStats[g.part] = { correct: 0, total: 0 };
      (g.questions || []).forEach((q) => {
        const srcSetId = q._srcSetId || runSnapshot.setObj.setId;
        const srcQNum = q._origQNum !== undefined ? q._origQNum : q.qNum;
        attemptedKeys.push(`${srcSetId}|${srcQNum}`);
        const myAns = runSnapshot.answers[q.qNum] || '未答';
        const isCorrect = myAns === q.answer;
        partStats[g.part].total++;
        if (g.part <= 4) lTotal++;
        else rTotal++;

        if (isCorrect) {
          partStats[g.part].correct++;
          if (g.part <= 4) lCorrect++;
          else rCorrect++;
        } else {
          wrongItems.push({
            qNum: srcQNum,
            setId: srcSetId,
            setTitle: q._srcSetTitle || runSnapshot.setObj.title,
            part: g.part,
            myAns,
            correctAns: q.answer,
            reasons: [],
            note: '',
            tags: q.tags || [],
            summary: q.question || q.prompt || `Part ${g.part} 第 ${srcQNum} 題`,
            explanation: q.explanation || ''
          });
        }
      });
    });

    const estListening = isWrongBookRun ? null : estimateSectionScore(lCorrect, lTotal);
    const estReading = isWrongBookRun ? null : estimateSectionScore(rCorrect, rTotal);
    const estTotal = (estListening !== null || estReading !== null)
      ? (estListening || 0) + (estReading || 0)
      : null;

    const record = {
      recordId: window.ToeicUtils.uid('exam'),
      date: window.ToeicUtils.todayStr(),
      createdAt: new Date().toISOString(),
      mode: runSnapshot.mode,
      setId: runSnapshot.setObj.setId,
      title: runSnapshot.setObj.title,
      durationSec,
      partStats,
      estListening,
      estReading,
      estTotal,
      wrongItems,
      attemptedKeys
    };

    await window.ToeicDB.put(window.ToeicDB.STORES.EXAM_RECORDS, record);
    window.dispatchEvent(new CustomEvent('toeic:exam-updated'));

    showResultPanel(record);
  }

  /* =========================================================
   * 九之二、錯題本（由所有交卷紀錄彙整；重做時答對會自動標為已答對）
   * ========================================================= */
  const WRONGBOOK_SET_ID = '__wrongbook__';
  let wbEntriesCache = [];

  async function buildWrongBookEntries() {
    const records = (await window.ToeicDB.getAll(window.ToeicDB.STORES.EXAM_RECORDS))
      .slice()
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    const map = new Map();
    records.forEach((rec) => {
      const wrongKeys = new Set();
      (rec.wrongItems || []).forEach((w) => {
        const setId = w.setId || rec.setId || '';
        const key = `${setId}|${w.qNum}`;
        wrongKeys.add(key);
        const e = map.get(key) || { key, setId, qNum: w.qNum, wrongCount: 0 };
        e.part = w.part;
        e.setTitle = w.setTitle || rec.title || '';
        e.summary = w.summary || '';
        e.explanation = w.explanation || '';
        e.correctAns = w.correctAns;
        e.lastMyAns = w.myAns;
        e.tags = w.tags || [];
        e.reasons = w.reasons || [];
        e.lastDate = rec.date || '';
        e.status = 'wrong';
        e.wrongCount += 1;
        map.set(key, e);
      });
      (rec.attemptedKeys || []).forEach((key) => {
        if (!wrongKeys.has(key) && map.has(key)) {
          const e = map.get(key);
          e.status = 'fixed';
          e.fixedDate = rec.date || '';
        }
      });
    });
    return Array.from(map.values()).sort((a, b) =>
      (a.part - b.part) || a.setId.localeCompare(b.setId) || (a.qNum - b.qNum));
  }

  function getWrongBookFiltered() {
    const partSel = $('wb-part-filter')?.value || 'all';
    const showSel = $('wb-show-select')?.value || 'wrong';
    return wbEntriesCache.filter((e) =>
      (partSel === 'all' || String(e.part) === partSel) &&
      (showSel === 'all' || e.status === showSel));
  }

  async function renderWrongBook() {
    const listEl = $('wb-list');
    if (!listEl) return;
    wbEntriesCache = await buildWrongBookEntries();
    const esc = window.ToeicUtils.escapeHtml;
    const nWrong = wbEntriesCache.filter((e) => e.status === 'wrong').length;
    const nFixed = wbEntriesCache.filter((e) => e.status === 'fixed').length;
    const sum = $('wb-summary');
    if (sum) sum.textContent = `還沒答對的錯題 ${nWrong} 題，重做後已答對 ${nFixed} 題。`;

    const rows = getWrongBookFiltered();
    if (rows.length === 0) {
      listEl.innerHTML = `<div class="alert alert-info">這個條件下沒有題目。做完模擬考或練習、交卷後，答錯的題會自動收進來。</div>`;
      return;
    }
    listEl.innerHTML = rows.map((e) => `
      <div class="card wrong-item">
        <div>
          <span class="badge badge-core">Part ${e.part}</span>
          <strong>第 ${e.qNum} 題</strong>
          <span class="muted">｜${esc(e.setTitle)}</span>
          ${e.status === 'fixed' ? '<span class="badge badge-green">重做已答對</span>' : `<span class="badge">錯過 ${e.wrongCount} 次</span>`}
        </div>
        <div class="mt-sm">${esc(e.summary)}</div>
        <div class="muted mt-sm">
          你上次的答案：<strong style="color:var(--red);">${esc(e.lastMyAns)}</strong>
          ｜正解：<strong style="color:var(--green);">${esc(e.correctAns)}</strong>
          ${e.reasons.length ? `｜錯因：${esc(e.reasons.join('、'))}` : ''}
        </div>
        ${e.explanation ? `<details class="mt-sm"><summary>看解析</summary><div class="muted">${esc(e.explanation)}</div></details>` : ''}
        ${wordPickButtonHtml(e.setId, e.qNum)}
      </div>
    `).join('');
  }

  /* ---------- 錯題單字一鍵加入複習（錯題本與交卷結果共用） ---------- */
  function wordPickButtonHtml(setId, qNum) {
    return `<div class="mt-sm"><button type="button" class="btn btn-outline btn-sm wb-pick-btn" data-set="${window.ToeicUtils.escapeHtml(setId || '')}" data-q="${Number(qNum)}">挑這題的單字加入複習</button><div class="wb-pick-area"></div></div>`;
  }

  function findOriginalQuestion(setId, qNum) {
    const setObj = questionSetsCache.find((s) => s.setId === setId);
    if (!setObj) return null;
    for (const g of setObj.groups || []) {
      const q = (g.questions || []).find((x) => x.qNum === qNum);
      if (q) return { g, q };
    }
    return null;
  }

  async function openWordPicker(btn) {
    const area = btn.parentElement.querySelector('.wb-pick-area');
    if (!area) return;
    if (area.dataset.open === '1') { area.innerHTML = ''; area.dataset.open = ''; return; }
    const found = findOriginalQuestion(btn.dataset.set, Number(btn.dataset.q));
    if (!found) { area.innerHTML = '<div class="muted mt-sm">找不到這題的原題庫。</div>'; return; }
    const { q } = found;
    const quoted = (String(q.explanation || '').match(/"([^"]+)"/g) || []).join(' ');
    const text = [q.prompt, q.question, ...(q.options || []), quoted].join(' ');
    const words = await window.ToeicVocab.matchWordsInText(text);
    const esc = window.ToeicUtils.escapeHtml;
    area.dataset.open = '1';
    if (words.length === 0) { area.innerHTML = '<div class="muted mt-sm">這題沒有單字庫裡的單字。</div>'; return; }
    const statusLabel = { new: '新字', learning: '學習中', mastered: '已熟記' };
    area.innerHTML = `
      <div class="muted mt-sm">點選不熟的單字（可多選），再按下面的按鈕：</div>
      <div class="wb-chip-row">
        ${words.map(({ rec }) => `<button type="button" class="wb-chip" data-id="${esc(rec.id)}">
          <strong>${esc(rec.word)}</strong> <span class="muted">${esc((rec.toeicMeaning || rec.zh || '').split(/[（(／/]/)[0])}</span>
          <small class="muted">${statusLabel[rec.status] || ''}</small></button>`).join('')}
      </div>
      <button type="button" class="btn btn-primary btn-sm mt-sm wb-pick-add" disabled>加入今天複習（0）</button>`;
  }

  function bindWordPicker() {
    document.addEventListener('click', async (ev) => {
      const pick = ev.target.closest('.wb-pick-btn');
      if (pick) { openWordPicker(pick); return; }
      const chip = ev.target.closest('.wb-chip');
      if (chip) {
        chip.classList.toggle('selected');
        const area = chip.closest('.wb-pick-area');
        const n = area.querySelectorAll('.wb-chip.selected').length;
        const addBtn = area.querySelector('.wb-pick-add');
        addBtn.disabled = n === 0;
        addBtn.textContent = `加入今天複習（${n}）`;
        return;
      }
      const add = ev.target.closest('.wb-pick-add');
      if (add) {
        const area = add.closest('.wb-pick-area');
        const sel = Array.from(area.querySelectorAll('.wb-chip.selected'));
        const n = await window.ToeicVocab.addWordsToReview(sel.map((c) => c.dataset.id));
        sel.forEach((c) => { c.classList.remove('selected'); c.classList.add('added'); c.disabled = true; });
        add.disabled = true;
        add.textContent = '加入今天複習（0）';
        window.ToeicUtils.toast(`已把 ${n} 個單字排進今天的閃卡複習`, 2600);
      }
    });
  }

  /** 依目前列出的錯題，從原題庫取出完整題目，組成一份臨時練習 */
  async function startWrongBookRedo() {
    const rows = getWrongBookFiltered().filter((e) => e.status === 'wrong' || ($('wb-show-select')?.value !== 'wrong'));
    if (rows.length === 0) {
      window.ToeicUtils.toast('目前沒有可重做的題目。');
      return;
    }
    const groupMap = new Map(); // key: setId|groupId
    let missing = 0;
    rows.forEach((e) => {
      const setObj = questionSetsCache.find((s) => s.setId === e.setId);
      const g = setObj && setObj.groups.find((gr) => (gr.questions || []).some((q) => q.qNum === e.qNum));
      if (!g) { missing++; return; }
      const gk = `${e.setId}|${g.groupId}`;
      if (!groupMap.has(gk)) {
        groupMap.set(gk, { setObj, g, qNums: new Set() });
      }
      groupMap.get(gk).qNums.add(e.qNum);
    });
    if (groupMap.size === 0) {
      window.ToeicUtils.toast('找不到這些題的原題庫（可能已被移除），無法重做。');
      return;
    }
    const ordered = Array.from(groupMap.values()).sort((a, b) =>
      (a.g.part - b.g.part) || a.setObj.setId.localeCompare(b.setObj.setId));
    let n = 0;
    const groups = ordered.map(({ setObj, g, qNums }) => {
      const qs = (g.questions || []).filter((q) => qNums.has(q.qNum)).map((q) => {
        n += 1;
        return Object.assign({}, q, {
          qNum: n,
          _origQNum: q.qNum,
          _srcSetId: setObj.setId,
          _srcSetTitle: setObj.title
        });
      });
      return Object.assign({}, g, {
        groupId: `${setObj.setId}__${g.groupId}`,
        questions: qs
      });
    });
    if (missing) window.ToeicUtils.toast(`有 ${missing} 題找不到原題庫，已略過。`, 3500);
    const rate = Number($('exam-rate-select')?.value) || 1.0;
    await startExamSession({
      setObj: { setId: WRONGBOOK_SET_ID, title: '錯題本重做', groups },
      groups,
      mode: 'practice',
      rate
    });
  }

  function showResultPanel(record) {
    lastGradedRecord = record;

    $('exam-runner')?.classList.add('hidden');
    $('exam-view-lobby')?.classList.add('hidden');
    $('exam-view-answersheet')?.classList.add('hidden');
    $('exam-view-wrongbook')?.classList.add('hidden');
    $('exam-result')?.classList.remove('hidden');

    $('result-listening-score').textContent = record.estListening !== null ? `${record.estListening} 分` : '未測驗';
    $('result-reading-score').textContent = record.estReading !== null ? `${record.estReading} 分` : '未測驗';
    $('result-total-score').textContent = record.estTotal !== null ? `${record.estTotal} 分` : '--';

    // 各 Part 正確率表格
    const tbody = $('result-part-table');
    if (tbody) {
      const parts = Object.keys(record.partStats).map(Number).sort((a, b) => a - b);
      tbody.innerHTML = parts.map((p) => {
        const st = record.partStats[p];
        const pct = st.total ? Math.round((st.correct / st.total) * 100) : 0;
        return `
          <tr>
            <td><strong>${PART_NAMES[p] || `Part ${p}`}</strong></td>
            <td>${st.correct} / ${st.total}</td>
            <td><strong>${pct}%</strong></td>
          </tr>
        `;
      }).join('');
    }

    // 錯題清單與六大錯因勾選
    const wrongListEl = $('result-wrong-list');
    if (wrongListEl) {
      if (!record.wrongItems || record.wrongItems.length === 0) {
        wrongListEl.innerHTML = `<div class="alert alert-info">太厲害了！本次作答全對，沒有錯題。</div>`;
      } else {
        wrongListEl.innerHTML = record.wrongItems.map((item, idx) => `
          <div class="wrong-item" data-widx="${idx}">
            <div>
              <span class="badge badge-core">Part ${item.part}</span>
              <strong>第 ${item.qNum} 題</strong>
              ｜你的答案：<strong style="color:var(--red);">${window.ToeicUtils.escapeHtml(item.myAns)}</strong>
              ｜正解：<strong style="color:var(--green);">${window.ToeicUtils.escapeHtml(item.correctAns)}</strong>
            </div>
            <div class="muted mt-sm">${window.ToeicUtils.escapeHtml(item.summary || '')}</div>
            ${item.explanation ? `<div class="muted">解析：${window.ToeicUtils.escapeHtml(item.explanation)}</div>` : ''}
            ${item.setId && item.setId !== 'official_book' ? wordPickButtonHtml(item.setId, item.qNum) : ''}
            <div class="reason-chips">
              ${ERROR_REASONS.map((r) => `
                <label class="reason-chip">
                  <input type="checkbox" class="err-reason-chk" data-widx="${idx}" value="${r}" ${(item.reasons || []).includes(r) ? 'checked' : ''} />
                  ${r}
                </label>
              `).join('')}
            </div>
          </div>
        `).join('');
      }
    }
  }

  async function saveMarkedErrorReasons() {
    if (!lastGradedRecord) return;
    const container = $('result-wrong-list');
    if (!container) return;

    lastGradedRecord.wrongItems.forEach((item, idx) => {
      const checked = container.querySelectorAll(`.err-reason-chk[data-widx="${idx}"]:checked`);
      item.reasons = Array.from(checked).map((el) => el.value);
    });

    await window.ToeicDB.put(window.ToeicDB.STORES.EXAM_RECORDS, lastGradedRecord);
    window.dispatchEvent(new CustomEvent('toeic:exam-updated'));
    window.ToeicUtils.toast('已儲存錯因標記！統計頁與首頁弱點分析已更新。');
  }

  /* =========================================================
   * 十、官方試題書 200 題答案卡模式（本機 MP3 存 IndexedDB）
   * ========================================================= */

  function buildAnswerSheetGrid() {
    const grid = $('as-bubble-grid');
    if (!grid) return;

    let html = '';
    for (let q = 1; q <= 200; q++) {
      const part = getPartByQuestionNumber(q);
      const opts = part === 2 ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D'];
      html += `
        <div class="bubble-row">
          <span class="bubble-num">${q}</span>
          ${opts.map((opt) => `<button type="button" class="bubble-btn" data-q="${q}" data-opt="${opt}">${opt}</button>`).join('')}
        </div>
      `;
    }
    grid.innerHTML = html;

    grid.addEventListener('click', (e) => {
      const btn = e.target.closest('.bubble-btn');
      if (!btn) return;
      const q = Number(btn.dataset.q);
      const opt = btn.dataset.opt;
      answerSheetState.answers[q] = opt;

      const row = btn.closest('.bubble-row');
      row.querySelectorAll('.bubble-btn').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
    });
  }

  function toggleAnswerSheetTimer() {
    const btn = $('btn-as-start-timer');
    const display = $('as-timer-display');
    if (answerSheetState.running) {
      clearInterval(answerSheetState.timerId);
      answerSheetState.running = false;
      if (btn) btn.textContent = '繼續 120 分鐘計時';
      return;
    }

    answerSheetState.running = true;
    if (btn) btn.textContent = '暫停計時';
    answerSheetState.timerId = setInterval(() => {
      answerSheetState.remainingSec--;
      if (display) display.textContent = formatTimer(answerSheetState.remainingSec);
      if (answerSheetState.remainingSec <= 0) {
        clearInterval(answerSheetState.timerId);
        answerSheetState.running = false;
        window.ToeicUtils.toast('120 分鐘時間到！請貼上標準答案並對答案。', 4000);
      }
    }, 1000);
  }

  async function gradeAnswerSheet() {
    const keyRaw = ($('as-answer-key')?.value || '').toUpperCase();
    // 只抽出 A/B/C/D 字母（自動忽略題號、空格、標點與換行）
    const keyLetters = keyRaw.match(/[ABCD]/g) || [];

    if (keyLetters.length === 0) {
      alert('請先在「標準答案」欄位貼上解答（例如：1.A 2.C 3.B... 或 ACBD...）。');
      return;
    }

    const totalGraded = Math.min(200, keyLetters.length);
    const partStats = {};
    const wrongItems = [];
    let lCorrect = 0, lTotal = 0, rCorrect = 0, rTotal = 0;

    for (let q = 1; q <= totalGraded; q++) {
      const part = getPartByQuestionNumber(q);
      const correctAns = keyLetters[q - 1];
      const myAns = answerSheetState.answers[q] || '未答';

      if (!partStats[part]) partStats[part] = { correct: 0, total: 0 };
      partStats[part].total++;
      if (part <= 4) lTotal++;
      else rTotal++;

      if (myAns === correctAns) {
        partStats[part].correct++;
        if (part <= 4) lCorrect++;
        else rCorrect++;
      } else {
        wrongItems.push({
          qNum: q,
          part,
          myAns,
          correctAns,
          reasons: [],
          note: '',
          tags: ['官方題本答案卡'],
          summary: `官方題本 Part ${part} 第 ${q} 題`,
          explanation: ''
        });
      }
    }

    if (answerSheetState.running) {
      clearInterval(answerSheetState.timerId);
      answerSheetState.running = false;
    }

    const estListening = estimateSectionScore(lCorrect, lTotal);
    const estReading = estimateSectionScore(rCorrect, rTotal);
    const estTotal = (estListening !== null || estReading !== null)
      ? (estListening || 0) + (estReading || 0)
      : null;

    const record = {
      recordId: window.ToeicUtils.uid('sheet'),
      date: window.ToeicUtils.todayStr(),
      createdAt: new Date().toISOString(),
      mode: 'answerSheet',
      setId: 'official_book',
      title: ($('as-title')?.value || '').trim() || `官方題本答案卡（${totalGraded} 題）`,
      durationSec: 120 * 60 - answerSheetState.remainingSec,
      partStats,
      estListening,
      estReading,
      estTotal,
      wrongItems
    };

    await window.ToeicDB.put(window.ToeicDB.STORES.EXAM_RECORDS, record);
    window.dispatchEvent(new CustomEvent('toeic:exam-updated'));
    showResultPanel(record);
  }

  /* =========================================================
   * 十一、子分頁切換與全部事件綁定
   * ========================================================= */

  async function switchExamSubView(viewName) {
    // 離開作答中或結果頁時確保語音停止
    if (activeRun) {
      const ok = await inAppConfirm({
        title: '離開測驗？',
        message: '測驗正在進行中，切換分頁將結束本次作答，確定嗎？',
        okText: '結束作答並切換',
        cancelText: '繼續作答',
        danger: true
      });
      if (!ok) return;
      if (activeRun) stopActiveRun();
    }
    $('exam-runner')?.classList.add('hidden');
    $('exam-result')?.classList.add('hidden');

    document.querySelectorAll('.subnav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.examView === viewName);
    });
    document.querySelectorAll('.exam-subview').forEach((el) => {
      el.classList.toggle('hidden', el.id !== `exam-view-${viewName}`);
    });
    if (viewName === 'wrongbook') renderWrongBook();
  }

  function bindEvents() {
    // 填入 AI 原創題庫提示詞
    if ($('ai-exam-prompt-text')) $('ai-exam-prompt-text').value = AI_EXAM_PROMPT;

    // 監聽語音離線狀態提示
    window.ToeicTTS.onStatusChange((status) => {
      const notice = $('exam-tts-notice');
      if (!notice) return;
      if (!status.isOnlineNatural && status.noticeText) {
        notice.textContent = status.noticeText;
        notice.classList.remove('hidden');
      } else {
        notice.classList.add('hidden');
      }
    });

    // 子導覽列切換
    document.querySelectorAll('.subnav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchExamSubView(btn.dataset.examView));
    });

    // 正式模式時隱藏「指定單一 Part」選單
    const updatePartFieldVisibility = () => {
      const isPractice = $('exam-mode-select')?.value === 'practice';
      $('exam-part-field')?.classList.toggle('hidden', !isPractice);
    };
    $('exam-mode-select')?.addEventListener('change', updatePartFieldVisibility);
    updatePartFieldVisibility();

    // 開考與載入體驗題組
    $('btn-start-exam')?.addEventListener('click', () => startExamSession());
    $('wb-part-filter')?.addEventListener('change', renderWrongBook);
    $('wb-show-select')?.addEventListener('change', renderWrongBook);
    $('btn-wb-redo')?.addEventListener('click', startWrongBookRedo);
    bindWordPicker();
    $('btn-load-sample-exam')?.addEventListener('click', async () => {
      const normalized = normalizeQuestionSet(SAMPLE_EXAM_SET);
      await window.ToeicDB.put(window.ToeicDB.STORES.QUESTION_SETS, normalized);
      await refreshBank();
      window.ToeicUtils.toast('已載入原創體驗模擬題組（涵蓋 Part 1–7，共 23 題）！', 3600);
    });

    // 作答區控制按鈕
    $('btn-submit-exam')?.addEventListener('click', async () => {
      const ok = await inAppConfirm({
        title: '交卷',
        message: '確定要立即交卷並計算成績嗎？',
        okText: '交卷',
        cancelText: '繼續作答'
      });
      if (ok && activeRun) submitActiveExam();
    });
    $('btn-abort-exam')?.addEventListener('click', async () => {
      const ok = await inAppConfirm({
        title: '放棄作答',
        message: '確定要放棄本次作答並返回大廳嗎？',
        okText: '放棄並返回',
        cancelText: '繼續作答',
        danger: true
      });
      if (ok) {
        stopActiveRun();
        switchExamSubView('lobby');
      }
    });

    $('btn-audio-replay')?.addEventListener('click', () => {
      if (!activeRun || activeRun.mode !== 'practice') return;
      window.ToeicTTS.unlock();
      // 強制停止任何正在播放或等待中的舊迴圈，直接從頭重播本題
      forceStopAudio();
      const g = activeRun.groups[activeRun.currentGroupIdx];
      if (g && g.part <= 4) {
        playSingleGroupAudio(g, activeRun.token);
      }
    });

    $('btn-audio-stop')?.addEventListener('click', () => {
      // 強制中斷語音與整個多句播音迴圈，不會再跳去唸下一句
      forceStopAudio();
      setAudioStatus('已強制停止語音播放', '');
    });

    $('btn-toggle-script')?.addEventListener('click', async () => {
      if (!activeRun || activeRun.mode !== 'practice') return;
      activeRun.showScript = !activeRun.showScript;
      await renderCurrentGroup();
    });

    // 共用切題邏輯：按下上一題組／下一題組／題號格時一律先強制停止音訊，避免連點造成重疊
    const switchPracticeGroup = async (targetIdx) => {
      if (!activeRun) return;
      if (targetIdx < 0 || targetIdx >= activeRun.groups.length) return;
      window.ToeicTTS.unlock();
      forceStopAudio();
      const runSnap = activeRun.token;
      const audioSnap = audioToken;
      activeRun.currentGroupIdx = targetIdx;
      activeRun.showScript = false;
      await renderCurrentGroup();
      // 若使用者在畫面切換期間又按了停止或快速切到另一題，則不啟動這一題的音訊
      if (!activeRun || activeRun.token !== runSnap || audioToken !== audioSnap) return;
      if (activeRun.mode === 'practice' && activeRun.groups[activeRun.currentGroupIdx].part <= 4) {
        playSingleGroupAudio(activeRun.groups[activeRun.currentGroupIdx], activeRun.token);
      }
    };

    $('btn-prev-q')?.addEventListener('click', () => {
      if (!activeRun || activeRun.currentGroupIdx <= 0) return;
      switchPracticeGroup(activeRun.currentGroupIdx - 1);
    });

    $('btn-next-q')?.addEventListener('click', () => {
      if (!activeRun || activeRun.currentGroupIdx >= activeRun.groups.length - 1) return;
      switchPracticeGroup(activeRun.currentGroupIdx + 1);
    });

    $('runner-nav-grid')?.addEventListener('click', (e) => {
      const dot = e.target.closest('.nav-dot');
      if (!dot || dot.disabled || !activeRun) return;
      switchPracticeGroup(Number(dot.dataset.gidx));
    });

    // 成績頁按鈕
    $('btn-save-error-reasons')?.addEventListener('click', saveMarkedErrorReasons);
    $('btn-close-result')?.addEventListener('click', () => switchExamSubView('lobby'));

    // 題庫 JSON 匯入與 AI 提示詞
    $('btn-toggle-exam-prompt')?.addEventListener('click', () => {
      $('ai-exam-prompt-box')?.classList.toggle('hidden');
    });

    $('btn-copy-exam-prompt')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(AI_EXAM_PROMPT);
        window.ToeicUtils.toast('已複製「AI 原創題庫 JSON 提示詞」！');
      } catch (e) {
        $('ai-exam-prompt-text')?.select();
        document.execCommand('copy');
        window.ToeicUtils.toast('已複製提示詞！');
      }
    });

    $('exam-json-input')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const normalized = normalizeQuestionSet(parsed);
        await window.ToeicDB.put(window.ToeicDB.STORES.QUESTION_SETS, normalized);
        await refreshBank();
        window.ToeicUtils.toast(`題庫「${normalized.title}」匯入成功（共 ${countQuestionsInSet(normalized)} 題）！`, 3800);
      } catch (err) {
        alert('題庫 JSON 匯入失敗：' + err.message);
      } finally {
        e.target.value = '';
      }
    });

    $('exam-bank-list')?.addEventListener('click', async (e) => {
      const delBtn = e.target.closest('.btn-del-set');
      if (!delBtn) return;
      const delId = delBtn.dataset.id;
      const delSet = questionSetsCache.find((x) => x.setId === delId);
      const ok = await inAppConfirm({
        title: '刪除題庫',
        message: `確定要刪除這組題庫嗎？${delSet ? '\n「' + delSet.title + '」' : ''}\n（作答紀錄不會被刪除）`,
        okText: '刪除',
        cancelText: '取消',
        danger: true
      });
      if (!ok) return;
      if (delSet && delSet.builtin) addBuiltinTombstone(delId); // 內建題庫被刪後不再自動補回
      await window.ToeicDB.delete(window.ToeicDB.STORES.QUESTION_SETS, delId);
      await refreshBank();
      window.ToeicUtils.toast('已刪除題庫');
    });

    // Part 1 圖片上傳與刪除（純本機 IndexedDB）
    $('part1-img-input')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const customKey = ($('part1-img-key')?.value || '').trim() || file.name.replace(/\.[^.]+$/, '');
      await window.ToeicDB.saveMediaFile(customKey, file.name, 'image', file);
      if ($('part1-img-key')) $('part1-img-key').value = '';
      await refreshMediaLists();
      window.ToeicUtils.toast(`已儲存圖片「${customKey}」到本機瀏覽器！`);
      e.target.value = '';
    });

    $('media-image-list')?.addEventListener('click', async (e) => {
      const delBtn = e.target.closest('.btn-del-media');
      if (!delBtn) return;
      await window.ToeicDB.delete(window.ToeicDB.STORES.MEDIA_FILES, delBtn.dataset.id);
      await refreshMediaLists();
      window.ToeicUtils.toast('已刪除本機圖片');
    });

    // 官方試題書答案卡：匯入本機 MP3、播放與批改
    $('as-mp3-input')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const saved = await window.ToeicDB.saveMediaFile(null, file.name, 'mp3', file);
      await refreshMediaLists();
      if ($('as-mp3-select')) {
        $('as-mp3-select').value = saved.mediaId;
        $('as-mp3-select').dispatchEvent(new Event('change'));
      }
      window.ToeicUtils.toast(`已將音檔「${file.name}」存入本機 IndexedDB（不會上傳網路）！`, 3800);
      e.target.value = '';
    });

    $('as-mp3-select')?.addEventListener('change', async (e) => {
      const player = $('as-audio-player');
      if (!player) return;
      if (answerSheetState.currentAudioUrl) {
        URL.revokeObjectURL(answerSheetState.currentAudioUrl);
        answerSheetState.currentAudioUrl = null;
      }
      const mediaId = e.target.value;
      if (!mediaId) {
        player.removeAttribute('src');
        player.load();
        return;
      }
      const media = await window.ToeicDB.get(window.ToeicDB.STORES.MEDIA_FILES, mediaId);
      if (media && media.blob) {
        const url = URL.createObjectURL(media.blob);
        answerSheetState.currentAudioUrl = url;
        player.src = url;
      }
    });

    $('btn-as-start-timer')?.addEventListener('click', toggleAnswerSheetTimer);
    $('btn-as-grade')?.addEventListener('click', gradeAnswerSheet);
  }

  async function init() {
    buildAnswerSheetGrid();
    bindEvents();
    await refreshBank();
    // v10：背景檢查內建題庫（不阻擋啟動；有新增或更新才重畫清單）
    ensureBuiltinQuestionSets().then((changed) => { if (changed) refreshBank(); });
  }

  /** 供 app.js 在雲端下載／還原備份後呼叫：重畫清單，並補回被覆蓋掉的內建題庫 */
  async function refreshBankAndBuiltin() {
    await refreshBank();
    if (await ensureBuiltinQuestionSets()) await refreshBank();
  }

  window.ToeicExam = {
    init,
    refreshBank: refreshBankAndBuiltin,
    markQuestionSetUserEdited,
    confirm: inAppConfirm,
    stopActiveRun,
    forceStopAudio,
    PART_NAMES,
    ERROR_REASONS,
    AI_EXAM_PROMPT
  };
})();
