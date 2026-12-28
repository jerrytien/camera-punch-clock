(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  // 設計稿的示意 QR 方塊座標（固定圖樣、掃不出任何內容，絕非真實 QR Code）
  var FAKE_QR_CELLS = [
    [139.8,152.0],[143.9,152.0],[152.0,152.0],[139.8,156.1],[143.9,156.1],[152.0,156.1],
    [139.8,160.2],[143.9,160.2],[156.1,160.2],[139.8,164.3],[156.1,164.3],[143.9,168.4],
    [152.0,168.4],[156.1,168.4],[139.8,172.5],[143.9,172.5],[152.0,172.5],[143.9,176.6],
    [152.0,176.6],[156.1,176.6],[139.8,180.7],[152.0,180.7],[111.1,184.8],[123.4,184.8],
    [143.9,184.8],[152.0,184.8],[156.1,184.8],[164.3,184.8],[172.5,184.8],[107.0,188.9],
    [143.9,188.9],[164.3,188.9],[168.4,188.9],[176.6,188.9],[184.8,188.9],[188.9,188.9],
    [107.0,193.0],[115.2,193.0],[119.3,193.0],[123.4,193.0],[131.6,193.0],[156.1,193.0],
    [160.2,193.0],[164.3,193.0],[176.6,193.0],[180.7,193.0],[184.8,193.0],[188.9,193.0],
    [115.2,197.0],[119.3,197.0],[123.4,197.0],[127.5,197.0],[156.1,197.0],[176.6,197.0],
    [180.7,197.0],[184.8,197.0],[107.0,201.1],[111.1,201.1],[115.2,201.1],[119.3,201.1],
    [123.4,201.1],[127.5,201.1],[131.6,201.1],[135.7,201.1],[139.8,201.1],[143.9,201.1],
    [148.0,201.1],[160.2,201.1],[164.3,201.1],[168.4,201.1],[172.5,201.1],[176.6,201.1],
    [143.9,205.2],[148.0,205.2],[152.0,205.2],[156.1,205.2],[164.3,205.2],[168.4,205.2],
    [180.7,205.2],[188.9,205.2],[156.1,209.3],[160.2,209.3],[164.3,209.3],[180.7,209.3],
    [184.8,209.3],[160.2,213.4],[168.4,213.4],[172.5,213.4],[176.6,213.4],[180.7,213.4],
    [184.8,213.4],[160.2,217.5],[164.3,217.5],[168.4,217.5],[172.5,217.5],[176.6,217.5],
    [152.0,221.6],[176.6,221.6],[184.8,221.6],[143.9,225.7],[148.0,225.7],[160.2,225.7],
    [164.3,225.7],[168.4,225.7],[180.7,225.7],[143.9,229.8],[152.0,229.8],[156.1,229.8],
    [188.9,229.8],[139.8,233.9],[143.9,233.9],[148.0,233.9],[156.1,233.9],[160.2,233.9],
    [164.3,233.9],[172.5,233.9]
  ];

  var wallGradSeq = 0;

  function svgEl(tag, attrs, children) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'text') node.textContent = attrs[k];
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, String(attrs[k]));
      });
    }
    if (Array.isArray(children)) {
      children.forEach(function (c) {
        if (c) node.appendChild(c);
      });
    }
    return node;
  }

  function createPosterWallSvg(viewBox, withScanCorners) {
    wallGradSeq += 1;
    var gradId = 'wl-' + wallGradSeq;
    var qrGroupChildren = [
      svgEl('rect', { x: 107.0, y: 152.0, width: 28.7, height: 28.7, fill: '#073F36' }),
      svgEl('rect', { x: 111.1, y: 156.1, width: 20.5, height: 20.5, fill: '#fff' }),
      svgEl('rect', { x: 115.2, y: 160.2, width: 12.3, height: 12.3, fill: '#073F36' }),
      svgEl('rect', { x: 164.3, y: 152.0, width: 28.7, height: 28.7, fill: '#073F36' }),
      svgEl('rect', { x: 168.4, y: 156.1, width: 20.5, height: 20.5, fill: '#fff' }),
      svgEl('rect', { x: 172.5, y: 160.2, width: 12.3, height: 12.3, fill: '#073F36' }),
      svgEl('rect', { x: 107.0, y: 209.3, width: 28.7, height: 28.7, fill: '#073F36' }),
      svgEl('rect', { x: 111.1, y: 213.4, width: 20.5, height: 20.5, fill: '#fff' }),
      svgEl('rect', { x: 115.2, y: 217.5, width: 12.3, height: 12.3, fill: '#073F36' })
    ];
    FAKE_QR_CELLS.forEach(function (pt) {
      qrGroupChildren.push(svgEl('rect', { x: pt[0], y: pt[1], width: 4.1, height: 4.1 }));
    });

    var kids = [
      svgEl('defs', null, [
        svgEl('radialGradient', { id: gradId, cx: '50%', cy: '45%', r: '70%' }, [
          svgEl('stop', { offset: '0', 'stop-color': '#FAF7ED' }),
          svgEl('stop', { offset: '1', 'stop-color': '#C1CFC4' })
        ])
      ]),
      svgEl('rect', { x: -400, y: -400, width: 1100, height: 1300, fill: '#E7EBDF' }),
      svgEl('rect', { class: 'wall-shade', x: -400, y: -400, width: 1100, height: 1300, fill: 'url(#' + gradId + ')' }),
      svgEl('rect', { x: 59, y: 65, width: 190, height: 290, rx: 4, fill: 'rgba(7,45,38,.12)' }),
      svgEl('rect', { x: 55, y: 60, width: 190, height: 290, rx: 4, fill: '#fff' }),
      svgEl('rect', { x: 60, y: 52, width: 34, height: 13, fill: 'rgba(255,224,138,.75)', transform: 'rotate(-12 77 58)' }),
      svgEl('rect', { x: 206, y: 52, width: 34, height: 13, fill: 'rgba(255,224,138,.75)', transform: 'rotate(10 223 58)' }),
      // 標誌左緣在 4.8，固定中英文標題右緣在 355.2，整列以白紙中心 x=150 對齊。
      svgEl('g', { transform: 'translate(150 82) scale(0.45) translate(-180 -32)', fill: '#073F36' }, [
        document.querySelector('.rhythm-mark').cloneNode(true),
        svgEl('text', { x: 74, y: 50, textLength: 281.2, lengthAdjust: 'spacingAndGlyphs', 'font-size': 50, 'font-weight': 900, 'letter-spacing': 6, text: '時序' }, [
          svgEl('tspan', { 'font-size': 32, 'font-weight': 700, 'letter-spacing': 0, text: ' In Rhythm' })
        ])
      ]),
      svgEl('path', { d: 'M96 106h20 M184 106h20', stroke: '#739186', 'stroke-width': 0.8 }),
      svgEl('text', { x: 150, y: 109, 'text-anchor': 'middle', 'font-size': 7.5, 'font-weight': 600, 'letter-spacing': 2.5, fill: '#36594F', text: '手機打卡系統' }),
      svgEl('rect', { x: 84, y: 117, width: 132, height: 15, rx: 7.5, fill: '#FAF7ED', stroke: '#073F36', 'stroke-width': 0.8 }),
      svgEl('text', { x: 150, y: 127.6, 'text-anchor': 'middle', 'font-size': 7.2, 'font-weight': 700, fill: '#073F36', 'font-family': 'PingFang TC,Noto Sans TC,sans-serif', text: '○○國小｜現場打卡 QR Code' }),
      svgEl('rect', { x: 100, y: 145, width: 100, height: 100, rx: 6, fill: '#fff', stroke: '#073F36', 'stroke-width': 1.2 }),
      svgEl('g', { fill: '#36594F' }, qrGroupChildren),
      svgEl('text', { x: 150, y: 258, 'text-anchor': 'middle', 'font-size': 7, fill: '#4B655C', 'font-family': 'PingFang TC,Noto Sans TC,sans-serif', text: '（示意，不是真的 QR Code）' }),
      svgEl('path', { d: 'M72 274h156', stroke: '#073F36', 'stroke-width': 1 }),
      svgEl('text', { x: 72, y: 290, 'font-size': 8, 'font-weight': 700, fill: '#073F36', 'font-family': 'PingFang TC,Noto Sans TC,sans-serif', text: '打卡怎麼用' }),
      svgEl('g', { fill: '#C1CFC4' }, [
        svgEl('rect', { x: 72, y: 297, width: 150, height: 3.5, rx: 1.5 }),
        svgEl('rect', { x: 72, y: 307, width: 132, height: 3.5, rx: 1.5 }),
        svgEl('rect', { x: 72, y: 317, width: 141, height: 3.5, rx: 1.5 })
      ]),
      svgEl('g', { fill: '#E7EBDF' }, [
        svgEl('rect', { x: 72, y: 329, width: 156, height: 2.5, rx: 1 }),
        svgEl('rect', { x: 72, y: 336, width: 120, height: 2.5, rx: 1 })
      ])
    ];

    if (withScanCorners) {
      kids.push(
        svgEl('path', { d: 'M86 155V136h19 M195 136h19v19 M214 237v19h-19 M105 256H86v-19', fill: 'none', stroke: 'rgba(0,0,0,.28)', 'stroke-width': 6, 'stroke-linecap': 'round' }),
        svgEl('path', { d: 'M86 155V136h19 M195 136h19v19 M214 237v19h-19 M105 256H86v-19', fill: 'none', stroke: '#fff', 'stroke-width': 4, 'stroke-linecap': 'round' })
      );
    }

    return svgEl('svg', {
      class: 'wall',
      viewBox: viewBox || '0 0 300 400',
      preserveAspectRatio: 'xMidYMid slice',
      'aria-hidden': 'true'
    }, kids);
  }

  function renderNativeCameraIllustration(targetEl, showLinkBanner) {
    targetEl.className = 'screen';
    targetEl.textContent = '';

    var cam = document.createElement('div');
    cam.className = 'cam';

    var top = document.createElement('div');
    top.className = 'cam-top';
    var sp1 = document.createElement('span');
    sp1.textContent = '⚡︎';
    var sp2 = document.createElement('span');
    sp2.textContent = '1×';
    top.appendChild(sp1);
    top.appendChild(sp2);

    var view = document.createElement('div');
    view.className = 'cam-view';
    view.appendChild(createPosterWallSvg('0 0 300 400', true));

    if (showLinkBanner) {
      var link = document.createElement('div');
      link.className = 'cam-link';
      var b = document.createElement('b');
      b.textContent = '時序';
      var s = document.createElement('span');
      s.textContent = '點一下打開網址';
      link.appendChild(b);
      link.appendChild(s);
      view.appendChild(link);
    }

    var bar = document.createElement('div');
    bar.className = 'cam-bar';
    var m1 = document.createElement('span');
    m1.textContent = '相片';
    var m2 = document.createElement('b');
    m2.textContent = '拍照';
    var m3 = document.createElement('span');
    m3.textContent = '錄影';
    bar.appendChild(m1);
    bar.appendChild(m2);
    bar.appendChild(m3);

    cam.appendChild(top);
    cam.appendChild(view);
    cam.appendChild(bar);
    targetEl.appendChild(cam);
  }

  // ===== 虛構假資料（與設計稿一致） =====
  var DEMO_ROSTER = [
    { staff_id: 'D1', name: '陳小華', tag: '' },
    { staff_id: 'D2', name: '王小明', tag: '' },
    { staff_id: 'D3', name: '林大文', tag: '已綁定' },
    { staff_id: 'D4', name: '張美美', tag: '申請中' },
    { staff_id: 'D5', name: '黃志明', tag: '' }
  ];

  var DEMO_STATUS_NORMAL = {
    ok: true,
    bound: true,
    staff: { name: '王小明' },
    today: {
      date: '2026-12-11',
      weekday: '五',
      isWorking: true,
      shift: { name: '早班', startTime: '07:30', endTime: '16:30' },
      clockIn: '07:52',
      clockOut: ''
    }
  };

  var DEMO_STATUS_SWAP = {
    ok: true,
    bound: true,
    staff: { name: '王小明' },
    pendingSwap: {
      requestedAtShort: '12/11 10:24',
      deviceDesc: 'Android · Chrome'
    },
    today: {
      date: '2026-12-11',
      weekday: '五',
      isWorking: true,
      shift: { name: '早班', startTime: '07:30', endTime: '16:30' },
      clockIn: '07:52',
      clockOut: ''
    }
  };

  var DEMO_STATUS_NO_PUNCH = {
    ok: true,
    bound: true,
    staff: { name: '王小明' },
    today: {
      date: '2026-12-11',
      weekday: '五',
      isWorking: true,
      shift: { name: '早班', startTime: '07:30', endTime: '16:30' },
      clockIn: '',
      clockOut: ''
    }
  };

  var DEMO_STATUS_APPLY = {
    ok: true,
    bound: true,
    staffName: '王小明',
    staff: { name: '王小明' },
    backfillHint: 'apply',
    backfillMonth: '2026-12',
    today: {
      date: '2026-12-16',
      weekday: '三',
      isWorking: true,
      shift: { name: '早班', startTime: '07:30', endTime: '16:30' },
      clockIn: '07:55',
      clockOut: ''
    }
  };

  var DEMO_STATUS_OVERDUE = {
    ok: true,
    bound: true,
    staffName: '王小明',
    staff: { name: '王小明' },
    backfillHint: 'overdue',
    backfillMonth: '2026-12',
    today: {
      date: '2026-12-16',
      weekday: '三',
      isWorking: true,
      shift: { name: '早班', startTime: '07:30', endTime: '16:30' },
      clockIn: '07:55',
      clockOut: ''
    }
  };

  var DEMO_CARD = {
    staffName: '王小明',
    year: 2026,
    month: 12,
    yearMonth: '2026-12',
    minMonth: '2025-12',
    maxMonth: '2026-12',
    omittedTopNote: '（1、2 日省略）',
    days: [
      { date: '2026-12-03', dayPadded: '03', weekday: '四', rowStyle: 'leave', leaveType: '特休', shiftCode: '', inDisplay: '', outDisplay: '', note: '特休' },
      { date: '2026-12-04', dayPadded: '04', weekday: '五', shiftCode: '早', inDisplay: '07:55', outDisplay: '15:42', outRed: true, note: '早退', noteRed: true },
      { date: '2026-12-05', dayPadded: '05', weekday: '六', rowStyle: 'off', shiftCode: '', inDisplay: '', outDisplay: '', note: '' },
      { date: '2026-12-06', dayPadded: '06', weekday: '日', rowStyle: 'off', shiftCode: '', inDisplay: '', outDisplay: '', note: '' },
      { date: '2026-12-07', dayPadded: '07', weekday: '一', shiftCode: '早', inDisplay: '07:50*', outDisplay: '16:33', note: '補登' },
      { date: '2026-12-08', dayPadded: '08', weekday: '二', shiftCode: '早', inDisplay: '07:51', outDisplay: '—', outRed: true, note: '缺卡 逾期', noteRed: true },
      { date: '2026-12-09', dayPadded: '09', weekday: '三', shiftCode: '早', inDisplay: '08:12', inRed: true, outDisplay: '16:35*', note: '遲到 補登', noteRed: true },
      { date: '2026-12-10', dayPadded: '10', weekday: '四', rowStyle: 'hol', shiftCode: '', inDisplay: '', outDisplay: '', note: '假日' },
      { date: '2026-12-11', dayPadded: '11', weekday: '五', shiftCode: '早', inDisplay: '', inSlot: { canApply: true }, outDisplay: '16:32', note: '缺卡', noteRed: true },
      { date: '2026-12-12', dayPadded: '12', weekday: '六', rowStyle: 'off', shiftCode: '', inDisplay: '', outDisplay: '', note: '' },
      { date: '2026-12-13', dayPadded: '13', weekday: '日', rowStyle: 'off', shiftCode: '', inDisplay: '', outDisplay: '', note: '' },
      { date: '2026-12-14', dayPadded: '14', weekday: '一', shiftCode: '早', inDisplay: '07:49', outDisplay: '', outSlot: { pendingRequest: { id: 'BF-DEMO-1', time: '16:35', reasonType: '忘記打卡', submittedAt: '2026-12-15 08:10' } }, note: '缺卡', noteRed: true },
      { date: '2026-12-15', dayPadded: '15', weekday: '二', shiftCode: '早', inDisplay: '07:52', outDisplay: '', outSlot: { canApply: true }, note: '缺卡', noteRed: true },
      { date: '2026-12-16', dayPadded: '16', weekday: '三', shiftCode: '早', inDisplay: '07:55', outDisplay: '', note: '' }
    ],
    omittedNote: '（17 日以後省略）',
    rejectedRequests: [
      { date: '2026-12-11', dateShort: '12/11', weekday: '五', kind: '上班', rejectReason: '時間填錯，請重新填寫' }
    ],
    stats: {
      expectedDays: 10,
      attendedDays: 10,
      leaveDays: 1,
      leaveBreakdown: [{ type: '特休', days: 1 }],
      lateCount: 1,
      earlyCount: 1,
      missingCount: 4
    },
    makeupFootnotes: [
      '管理者 12/8 09:10（12/7 上班），原因：忘記打卡',
      '員工申請、總務處核准 12/10 09:15（12/9 下班），原因：忘記打卡'
    ]
  };

  var DEMO_CARD_51 = {
    staffName: '王小明',
    year: 2026,
    month: 12,
    yearMonth: '2026-12',
    minMonth: '2025-12',
    maxMonth: '2026-12',
    compact: true,
    omittedTopNote: '（1–13 日省略）',
    days: [
      { date: '2026-12-14', dayPadded: '14', weekday: '一', shiftCode: '早', inDisplay: '07:49', outDisplay: '16:34', note: '' },
      { date: '2026-12-15', dayPadded: '15', weekday: '二', shiftCode: '早', inDisplay: '07:52', outDisplay: '', outSlot: { canApply: true }, note: '缺卡', noteRed: true },
      { date: '2026-12-16', dayPadded: '16', weekday: '三', shiftCode: '早', inDisplay: '07:55', outDisplay: '', note: '' }
    ]
  };

  var DEMO_CARD_53 = {
    staffName: '王小明',
    year: 2026,
    month: 12,
    yearMonth: '2026-12',
    minMonth: '2025-12',
    maxMonth: '2026-12',
    compact: true,
    omittedTopNote: '（1–13 日省略）',
    days: [
      { date: '2026-12-14', dayPadded: '14', weekday: '一', shiftCode: '早', inDisplay: '07:49', outDisplay: '16:34', note: '' },
      { date: '2026-12-15', dayPadded: '15', weekday: '二', shiftCode: '早', inDisplay: '07:52', outDisplay: '', outSlot: { pendingRequest: { id: 'BF-DEMO-2', time: '16:35', reasonType: '忘記打卡', submittedAt: '2026-12-16 08:00' } }, note: '缺卡', noteRed: true },
      { date: '2026-12-16', dayPadded: '16', weekday: '三', shiftCode: '早', inDisplay: '07:55', outDisplay: '', note: '' }
    ]
  };

  // ===== 單一對照表：所有章節項目與穩定 ID（編號由此表自動計算，交叉參照自動同步） =====
  var CHAPTER_ITEMS = [
    // 第 1 章：開始使用（1-1～1-4）
    {
      id: 'bind-cam',
      chapter: 1,
      container: 'c1-steps',
      title: '用手機相機掃牆上的 QR Code',
      when: '第一次使用。',
      todo: '請在學校裡，打開手機內建的相機，對準牆上的 QR Code，點跳出來的「時序」網址。第一次會問能不能使用你的位置，請按「允許」。',
      nativeCam: { showLinkBanner: true }
    },
    {
      id: 'bind-p4',
      chapter: 1,
      container: 'c1-steps',
      title: '按「現在綁定」',
      when: '這支手機還沒綁定時，會先看到這個畫面。',
      todo: '看完說明，按「現在綁定」。系統不會讀取你的照片、通訊錄或手機號碼。',
      spec: { screen: 'P4', entryMode: 'url' }
    },
    {
      id: 'bind-p5',
      chapter: 1,
      container: 'c1-steps',
      title: '點你的名字，送出申請',
      when: '按了「現在綁定」之後。',
      todo: '在名單裡點你的名字，再按「送出申請」。',
      adminTip: '名單只會列出「啟用」的人員；找不到名字，請到後台「人員與手機」新增，或改成啟用。',
      spec: { screen: 'P5', entryMode: 'url', roster: DEMO_ROSTER, selectedStaffId: 'D2' }
    },
    {
      id: 'bind-p6',
      chapter: 1,
      container: 'c1-steps',
      title: '等管理者核准',
      when: '送出申請之後。',
      todo: '這次打卡已經記下來了。管理者核准後就完成綁定，之後掃了就打卡。',
      adminTip: '請到後台「今天」頁的待處理核准綁定申請。',
      spec: {
        screen: 'P6',
        entryMode: 'url',
        data: { mode: 'new_request', staffName: '王小明', punchType: '上班', time: '07:52', punchRecorded: true }
      }
    },

    // 第 2 章：每天打卡（2-1～2-3）
    {
      id: 'daily-cam-aim',
      chapter: 2,
      container: 'c2-steps',
      title: '打開相機，對準 QR Code',
      when: '每天上班、下班。',
      todo: '不用打開任何 App，用手機內建的相機就可以。',
      nativeCam: { showLinkBanner: false }
    },
    {
      id: 'daily-cam-tap',
      chapter: 2,
      container: 'c2-steps',
      title: '點跳出來的網址',
      when: '相機認出 QR Code 後。',
      todo: '點畫面上的「時序」網址，接著會自動確認位置、打卡，不用再按別的。如果問能不能使用你的位置，請按「允許」。',
      nativeCam: { showLinkBanner: true }
    },
    {
      id: 'daily-ok',
      chapter: 2,
      container: 'c2-steps',
      title: '看到綠色就完成',
      when: '打卡成功。',
      todo: '看到深綠色畫面和大勾勾就好了，直接關掉。看到紅色，請看第 3 章。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '上班打卡完成', punchType: '上班', time: '07:52', staffName: '王小明', date: '2026-12-11', weekday: '五', distance: 23 }
      }
    },

    // 第 3 章：打卡成功（3-01～3-06）
    {
      id: 'ok-in',
      chapter: 3,
      container: 'c3-ok',
      title: '上班打卡完成',
      when: '上班掃 QR Code，一切正常。',
      todo: '看到深綠色畫面和大勾勾就完成了，直接關掉就好。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '上班打卡完成', punchType: '上班', time: '07:52', staffName: '王小明', date: '2026-12-11', weekday: '五', distance: 23 }
      }
    },
    {
      id: 'ok-out',
      chapter: 3,
      container: 'c3-ok',
      title: '下班打卡完成',
      when: '下班掃 QR Code，一切正常。',
      todo: '看到深綠色畫面和大勾勾就完成了。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '下班打卡完成', punchType: '下班', time: '16:35', staffName: '王小明', date: '2026-12-11', weekday: '五', distance: 23 }
      }
    },
    {
      id: 'ok-late',
      chapter: 3,
      container: 'c3-ok',
      title: '上班遲到',
      when: '你比班別開始時間晚打上班卡。',
      todo: '打卡已經成功，只是標出晚了幾分鐘。有原因的話請跟管理者說。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '上班打卡完成', punchType: '上班', time: '08:12', staffName: '王小明', date: '2026-12-11', weekday: '五', lateMinutes: 12, distance: 23 }
      }
    },
    {
      id: 'ok-early',
      chapter: 3,
      container: 'c3-ok',
      title: '下班早退',
      when: '下班卡比班別早，會寫早了多久。',
      todo: '還沒要下班可以不用理它，下班時再打一次，系統以最後一次為準。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '下班打卡完成', punchType: '下班', time: '15:42', staffName: '王小明', date: '2026-12-11', weekday: '五', earlyMinutes: 18, showEarlyHint: false, distance: 23 }
      }
    },
    {
      id: 'ok-early-rescan',
      chapter: 3,
      container: 'c3-ok',
      title: '太早又打一次卡',
      when: '早上打過上班卡，又再掃一次。系統會先問「要再打一次卡嗎？」，按「不打了」就不會記錄；按「還是要打卡」才會看到這個畫面。',
      todo: '還沒要下班：下班時再打一次卡就好。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '下班打卡完成', punchType: '下班', time: '08:15', staffName: '王小明', date: '2026-12-11', weekday: '五', earlyMinutes: 525, showEarlyHint: true, clockInTime: '08:00', distance: 23 }
      }
    },
    {
      id: 'ok-dup',
      chapter: 3,
      container: 'c3-ok',
      title: '重複打卡',
      when: '你在很短的時間內又掃了一次。10 分鐘內又掃，系統會先問你要不要打。',
      todo: '不用擔心，系統只算一次。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '上班打卡完成', punchType: '上班', time: '07:55', staffName: '王小明', date: '2026-12-11', weekday: '五', isDuplicate: true, duplicateOfTime: '07:52', distance: 23 }
      }
    },
    {
      id: 'ok-unsched',
      chapter: 3,
      container: 'c3-ok',
      title: '今天沒有排班',
      when: '班表上你今天沒有排班，但你打了卡。',
      todo: '已經記下來並通知管理者，你不用再做什麼。',
      adminTip: '請到後台「排班」幫他指定今天的班別；指定後「今天」頁的提醒會自動消失。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: { title: '上班打卡完成', punchType: '上班', time: '07:52', staffName: '王小明', date: '2026-12-11', weekday: '五', isUnscheduled: true, distance: 23 }
      }
    },

    // 第 3 章：打卡失敗（3-07～3-14）
    {
      id: 'fail-qr',
      chapter: 3,
      container: 'c3-bad',
      title: 'QR Code 已停用',
      when: '你掃到舊的、或已經換掉的 QR Code。',
      todo: '請掃牆上最新的那張。如果牆上就是這張，請告訴管理者。',
      adminTip: '如果牆上貼的就是這張，代表 QR Code 已經作廢，請到後台「地點與 QR Code」重新列印海報貼上。',
      spec: { screen: 'P3', entryMode: 'url', data: { code: 'QR_INVALID' } }
    },
    {
      id: 'fail-loc-ios',
      chapter: 3,
      container: 'c3-bad',
      title: '定位權限被關（iPhone）',
      when: '你的 iPhone 或 Safari 不讓網頁知道位置。',
      todo: '照畫面上的兩層設定一步一步打開，打開後按「我已開啟，再試一次」。如果還是不行，按鈕會變成「重新掃描」，照畫面說明再掃一次 QR Code。',
      spec: {
        screen: 'P3',
        entryMode: 'url',
        overrides: { isIOS: true, isStandalone: false },
        data: { code: 'NO_LOCATION_PERMISSION', permissionState: 'unknown', isRetry: false }
      }
    },
    {
      id: 'fail-loc-android',
      chapter: 3,
      container: 'c3-bad',
      title: '定位權限被關（Android）',
      when: '你的 Android 手機或 Chrome 不讓網頁知道位置。',
      todo: '照畫面上的兩層設定一步一步打開，打開後按「我已開啟，再試一次」。如果還是不行，按鈕會變成「重新掃描」，照畫面說明再掃一次 QR Code。',
      spec: {
        screen: 'P3',
        entryMode: 'url',
        overrides: { isIOS: false, isStandalone: false },
        data: { code: 'NO_LOCATION_PERMISSION', permissionState: 'unknown', isRetry: false }
      }
    },
    {
      id: 'fail-loc-acc',
      chapter: 3,
      container: 'c3-bad',
      title: '定位訊號不夠準',
      when: '你在室內深處或沒開 Wi-Fi，位置抓得不準。',
      todo: '走到窗邊或室外，打開 Wi-Fi（不用連上網路也可以），並確認手機已開啟「精確位置」，再按「再定位一次」。',
      spec: { screen: 'P3', entryMode: 'url', canRetryQr: true, data: { code: 'LOW_ACCURACY', accuracy: 620 } }
    },
    {
      id: 'fail-loc-timeout',
      chapter: 3,
      container: 'c3-bad',
      title: '暫時取不到位置',
      when: '手機 15 秒內都抓不到位置。',
      todo: '打開 Wi-Fi、走到窗邊或室外，再按「再定位一次」。',
      spec: { screen: 'P3', entryMode: 'url', canRetryQr: true, data: { code: 'LOCATION_TIMEOUT' } }
    },
    {
      id: 'fail-out-range',
      chapter: 3,
      container: 'c3-bad',
      title: '不在範圍內',
      when: '你現在不在學校附近。',
      todo: '到學校後再掃一次。如果你明明在學校卻看到這個畫面，請告訴管理者。',
      adminTip: '同仁人在學校卻一直出現，可能是手機定位飄掉；可以先請他走到窗邊再試，必要時在後台「今天」頁點他的名字進打卡卡片，點那一天按補登。',
      spec: { screen: 'P3', entryMode: 'url', data: { code: 'OUT_OF_RANGE', data: { distanceText: '2.4 公里' } } }
    },
    {
      id: 'fail-network',
      chapter: 3,
      container: 'c3-bad',
      title: '沒有網路，沒送出',
      when: '打卡時手機沒有網路，打卡還沒送出去。',
      todo: '確認行動數據或 Wi-Fi 有開，再按「重新送出」。',
      spec: { screen: 'P3', entryMode: 'url', data: { code: 'NETWORK' } }
    },
    {
      id: 'fail-unknown',
      chapter: 3,
      noOverride: '3-13b',
      container: 'c3-bad',
      title: '不確定有沒有打上',
      when: '打卡送出後才斷線，或系統太久沒回應。這時可能已經打上了。',
      todo: '先按「看我的打卡卡片」，看有沒有這一次；沒有再重打一次。手機還在等候核准的話，請告訴管理者幫忙確認，先不要重掃。',
      spec: { screen: 'P3', entryMode: 'url', data: { code: 'UNKNOWN' } }
    },
    {
      id: 'fail-disabled',
      chapter: 3,
      container: 'c3-bad',
      title: '手機已停用',
      when: '你已經換到另一支手機，又用舊手機打卡。',
      todo: '請用新手機打卡。如果要改回用這支手機，按「重新申請綁定」，等管理者核准。',
      adminTip: '同仁按「重新申請綁定」後，會出現在後台「今天」頁右邊的待處理，確認是本人再核准。',
      spec: { screen: 'P3', entryMode: 'url', data: { code: 'DEVICE_DISABLED' } }
    },

    // 第 3 章：綁定與換手機（3-15～3-19）
    {
      id: 'bind-not-bound',
      chapter: 3,
      container: 'c3-bind',
      title: '這支手機還沒綁定',
      when: '你第一次用這支手機打卡。',
      todo: '按「現在綁定」，下一步選你的名字。',
      spec: { screen: 'P4', entryMode: 'url' }
    },
    {
      id: 'bind-pick-name',
      chapter: 3,
      container: 'c3-bind',
      title: '選你的名字',
      when: '你在上一頁按了「現在綁定」。',
      todo: '點你的名字，再按「送出申請」。名字旁邊寫「申請中」，代表已經送過了；寫「已綁定」，代表這個名字已經綁了別支手機，換手機請看第 5 章。',
      spec: { screen: 'P5', entryMode: 'url', roster: DEMO_ROSTER, selectedStaffId: 'D2' }
    },
    {
      id: 'bind-already-pending',
      chapter: 3,
      container: 'c3-bind',
      title: '已有申請等候中',
      when: '你的名字已經送過綁定申請，還沒核准，又再送一次。',
      todo: '不用再送，等管理者核准就好。等太久的話，請告訴管理者。',
      adminTip: '同仁的申請在後台「今天」頁的待處理，核准或拒絕後他才能再申請。',
      spec: { screen: 'P3', entryMode: 'url', data: { code: 'ALREADY_PENDING' } }
    },
    {
      id: 'bind-waiting',
      chapter: 3,
      container: 'c3-bind',
      title: '等待管理者核准',
      when: '你送出綁定申請後，或核准前打卡。',
      todo: '打卡已經記下來了，管理者核准後自動生效，不用重打。如果你在上班後、還沒到下班時段就換手機，通常只會送出申請，不會新增打卡。',
      adminTip: '請到後台「今天」頁的待處理核准；核准後，他之前的待核准打卡會一起生效。',
      spec: {
        screen: 'P6',
        entryMode: 'url',
        data: { mode: 'new_request', staffName: '王小明', punchType: '上班', time: '07:52', punchRecorded: true }
      }
    },
    {
      id: 'bind-swap-banner',
      chapter: 3,
      container: 'c3-bind',
      title: '更換手機提醒（紫色）',
      when: '有人申請把你的打卡改到另一支手機，舊手機會看到這個提醒。',
      todo: '如果是你自己換手機，等管理者核准就好。如果不是你，請立刻告訴管理者。',
      adminTip: '核准前請先打電話跟本人確認是不是他換手機；不是本人就按「拒絕」。',
      spec: {
        screen: 'P1',
        entryMode: 'app',
        statusData: DEMO_STATUS_SWAP,
        useWallViewfinder: true
      }
    },

    // 第 3 章：其他畫面（3-20～3-22）
    {
      id: 'other-app-cam',
      chapter: 3,
      container: 'c3-other',
      title: 'App 內相機',
      when: '你從主畫面 App 打開，或按了「再掃一次」。',
      todo: '把牆上的 QR Code 放進白框裡，會自動掃描。',
      spec: {
        screen: 'P1',
        entryMode: 'app',
        statusData: DEMO_STATUS_NORMAL,
        useWallViewfinder: true
      }
    },
    {
      id: 'other-cam-denied',
      chapter: 3,
      container: 'c3-other',
      title: '相機權限被關（App 內相機）',
      when: '你用主畫面 App 或「再掃一次」時，手機不讓網頁使用相機（範本是 iPhone 版）。',
      todo: '照畫面上的步驟打開相機權限，再按「我已開啟，再試一次」。也可以直接改用手機內建相機掃描，一樣能打卡。',
      spec: {
        screen: 'P1',
        entryMode: 'app',
        statusData: DEMO_STATUS_NO_PUNCH,
        overrides: { isIOS: true, cameraDenied: true }
      }
    },
    {
      id: 'other-my-card',
      chapter: 3,
      container: 'c3-other',
      title: '我的打卡卡片',
      when: '你按了「我的打卡卡片」。',
      todo: '看你這個月和之前的打卡，怎麼看請見第 4 章。',
      spec: { screen: 'P8', entryMode: 'url', data: DEMO_CARD }
    },

    // 第 3 章：漏打卡提醒（3-23～3-25）
    {
      id: 'fill-remind-apply',
      chapter: 3,
      container: 'c3-fill',
      title: '提醒：你有漏打的卡',
      when: '有漏打的卡，而且還在申請期限內。只在 App 掃描畫面出現。',
      todo: '點黃色提醒條打開打卡卡片，按紅框「＋補登」申請（見第 5 章）。',
      spec: {
        screen: 'P1',
        entryMode: 'app',
        statusData: DEMO_STATUS_APPLY,
        useWallViewfinder: true
      }
    },
    {
      id: 'fill-remind-overdue',
      chapter: 3,
      container: 'c3-fill',
      title: '提醒：你有逾期未補的卡',
      when: '漏打的卡超過申請期限，還沒補。',
      todo: '請到總務處登記。',
      spec: {
        screen: 'P1',
        entryMode: 'app',
        statusData: DEMO_STATUS_OVERDUE,
        useWallViewfinder: true
      }
    },
    {
      id: 'fill-late-first',
      chapter: 3,
      container: 'c3-fill',
      title: '下班打卡完成，多一個淺黃提示框',
      when: '今天第一次打卡時，已經過了上班時段，系統記成下班卡。',
      todo: '如果你是下午才到，記得到「我的打卡卡片」線上申請補上班時間。',
      spec: {
        screen: 'P2',
        entryMode: 'url',
        data: {
          title: '下班打卡完成',
          punchType: '下班',
          time: '13:05',
          staffName: '王小明',
          date: '2026-12-16',
          weekday: '三',
          earlyMinutes: 205,
          showLateFirstHint: true,
          distance: 23
        }
      }
    },

    // 第 4 章：我的打卡卡片（4-1）
    {
      id: 'card-main',
      chapter: 4,
      container: 'c4-card',
      title: '我的打卡卡片',
      when: '在打卡結果畫面，或 App 首頁，按「我的打卡卡片」。',
      todo: '用「上月」「下月」切換，最多可以看到 12 個月前。只看得到你自己的；手機核准後才能看。',
      spec: { screen: 'P8', entryMode: 'url', data: DEMO_CARD }
    },

    // 第 5 章：線上申請補登（5-1～5-4）
    {
      id: 'bf-step-tap',
      chapter: 5,
      container: 'c5-steps',
      title: '點紅框「＋補登」',
      when: '打開「我的打卡卡片」，漏打的那一格是紅框。',
      todo: '點那一格。',
      spec: { screen: 'P8', entryMode: 'url', data: DEMO_CARD_51 }
    },
    {
      id: 'bf-step-form',
      chapter: 5,
      container: 'c5-steps',
      title: '填時間和原因',
      when: '點了紅框之後。',
      todo: '時間一開始是空白的，請填實際到校或離校的時間。原因四選一，選「其他」要打字（最多 50 字）。按「送出申請」。（圖中是填好的樣子。）',
      spec: {
        screen: 'BF_APPLY',
        entryMode: 'url',
        data: { dateLabel: '12/15（二）下班', time: '16:35', selectedReason: '忘記打卡' }
      }
    },
    {
      id: 'bf-step-wait',
      chapter: 5,
      container: 'c5-steps',
      title: '等總務處核准',
      when: '送出之後，那一格變成黃色「待」。',
      todo: '不用再做什麼。核准前仍算缺卡；核准後時間後面加 *。沒核准的話，卡片下方會寫理由。',
      spec: {
        screen: 'P8',
        entryMode: 'url',
        p8ToastMsg: '已送出，等總務處核准',
        data: DEMO_CARD_53
      }
    },
    {
      id: 'bf-step-withdraw',
      chapter: 5,
      container: 'c5-steps',
      title: '填錯了可以撤回',
      when: '還沒核准前，點黃色「待」的那一格。',
      todo: '按「撤回申請」，再按一次「確定撤回」。撤回後可以重新申請（期限內）。（圖中是按過「撤回申請」之後的畫面。）',
      spec: {
        screen: 'BF_PENDING',
        entryMode: 'url',
        data: { dateLabel: '12/15（二）下班', time: '16:35', reason: '忘記打卡', submittedAt: '12/16 08:00' }
      }
    }
  ];

  // 依章節自動計算編號（第 3 章補零為 3-01～3-25，含 3-13b；其餘為 1-1、2-1、4-1、5-1）
  var chapterCounts = {};
  var idToNo = {};
  CHAPTER_ITEMS.forEach(function (item) {
    if (item.noOverride) {
      item.no = item.noOverride;
      idToNo[item.id] = item.no;
      return;
    }
    var ch = item.chapter;
    chapterCounts[ch] = (chapterCounts[ch] || 0) + 1;
    var seq = chapterCounts[ch];
    var numStr = ch === 3 && seq < 10 ? '0' + seq : String(seq);
    item.no = ch + '-' + numStr;
    idToNo[item.id] = item.no;
  });

  function buildItemElement(item) {
    var article = document.createElement('article');
    article.className = 'item';
    article.id = 'i' + item.no;
    article.setAttribute('data-item-id', item.id);

    var txt = document.createElement('div');
    txt.className = 'item-txt';

    var head = document.createElement('div');
    head.className = 'item-h';
    var noSpan = document.createElement('span');
    noSpan.className = 'no';
    noSpan.textContent = item.no;
    var h4 = document.createElement('h4');
    h4.textContent = item.title;
    head.appendChild(noSpan);
    head.appendChild(h4);
    txt.appendChild(head);

    var dl = document.createElement('dl');
    var dt1 = document.createElement('dt');
    dt1.textContent = '什麼時候會看到';
    var dd1 = document.createElement('dd');
    dd1.textContent = item.when;
    var dt2 = document.createElement('dt');
    dt2.textContent = '你可以這樣做';
    var dd2 = document.createElement('dd');
    dd2.textContent = item.todo;
    dl.appendChild(dt1);
    dl.appendChild(dd1);
    dl.appendChild(dt2);
    dl.appendChild(dd2);
    txt.appendChild(dl);

    if (item.adminTip) {
      var tip = document.createElement('div');
      tip.className = 'admin-tip';
      var badge = document.createElement('span');
      badge.className = 'at-badge';
      badge.textContent = '管理者';
      var p = document.createElement('p');
      p.textContent = item.adminTip;
      tip.appendChild(badge);
      tip.appendChild(p);
      txt.appendChild(tip);
    }

    var phWrap = document.createElement('div');
    phWrap.className = 'item-ph';
    var ph = document.createElement('div');
    ph.className = 'ph';

    var band = document.createElement('div');
    band.className = 'ph-band';
    var phBadge = document.createElement('span');
    phBadge.className = 'ph-badge';
    phBadge.textContent = '範本';
    band.appendChild(phBadge);
    band.appendChild(document.createTextNode('假資料・不是真的打卡結果'));

    var screenEl = document.createElement('div');
    screenEl.className = 'screen';

    if (item.nativeCam) {
      renderNativeCameraIllustration(screenEl, !!item.nativeCam.showLinkBanner);
    } else if (item.spec && window.PunchClockManual && typeof window.PunchClockManual.renderScreen === 'function') {
      var renderSpec = Object.assign({}, item.spec);
      if (renderSpec.useWallViewfinder) {
        renderSpec.overrides = Object.assign({}, renderSpec.overrides || {}, {
          viewfinderSlot: createPosterWallSvg('73 115 154 154', false)
        });
      }
      window.PunchClockManual.renderScreen(screenEl, renderSpec);
      var theme = screenEl.getAttribute('data-theme') || '';
      if (theme) ph.classList.add('theme-' + theme);
    }

    var foot = document.createElement('div');
    foot.className = 'ph-foot';
    foot.textContent = '範本・假資料';

    ph.appendChild(band);
    ph.appendChild(screenEl);
    ph.appendChild(foot);
    phWrap.appendChild(ph);

    article.appendChild(txt);
    article.appendChild(phWrap);

    var searchPieces = [item.no, item.title, item.when, item.todo, screenEl.textContent || ''];
    article.setAttribute('data-text', searchPieces.join(' '));

    return article;
  }

  function syncPrintPhoneHeights() {
    var wraps = document.querySelectorAll('.item-ph');
    for (var i = 0; i < wraps.length; i++) {
      var ph = wraps[i].querySelector('.ph');
      if (!ph) continue;
      var h = Math.ceil(Math.max(ph.offsetHeight || 0, ph.scrollHeight || 0));
      if (h > 0) {
        // 長手機圖（超過 min-height 760px，如 3-22、4-1）在實機 Chrome/Safari 列印字體行高會略增，
        // 預留 80px（未縮放，縮放後約 9.7mm）避免 overflow:hidden 削到底邊框
        var padded = h > 760 ? h + 80 : h;
        wraps[i].style.setProperty('--ph-h', padded + 'px');
      }
    }
  }

  function renderAllItems() {
    var rowHosts = {};
    CHAPTER_ITEMS.forEach(function (item) {
      var host = document.getElementById(item.container);
      if (!host) return;
      var node = buildItemElement(item);
      if (item.container === 'c4-card') {
        host.parentNode.replaceChild(node, host);
      } else {
        // 每兩項包成一個 .print-row（螢幕上 display:contents 零影響；列印時為獨立區塊，避免 Safari 切半）
        var state = rowHosts[item.container];
        if (!state || state.count >= 2) {
          var row = document.createElement('div');
          row.className = 'print-row';
          host.appendChild(row);
          state = { row: row, count: 0 };
          rowHosts[item.container] = state;
        }
        state.row.appendChild(node);
        state.count += 1;
      }
    });

    // 填入所有交叉參照編號（單一來源，增減項目自動同步）
    var refs = document.querySelectorAll('[data-ref]');
    for (var i = 0; i < refs.length; i++) {
      var refId = refs[i].getAttribute('data-ref');
      if (refId && idToNo[refId]) {
        refs[i].textContent = idToNo[refId];
      }
    }

    syncPrintPhoneHeights();
  }

  function filterItems(query) {
    var v = String(query || '').trim();
    var mainEl = document.getElementById('main');
    if (mainEl) mainEl.classList.toggle('searching', !!v);

    var items = document.querySelectorAll('.item');
    var visibleCount = 0;
    for (var i = 0; i < items.length; i++) {
      var text = items[i].getAttribute('data-text') || '';
      var hide = !!(v && text.indexOf(v) < 0);
      items[i].hidden = hide;
      if (!hide) visibleCount += 1;
    }

    var groups = document.querySelectorAll('.grp, .chap');
    for (var j = 0; j < groups.length; j++) {
      var hasVisible = !!groups[j].querySelector('.item:not([hidden])');
      groups[j].hidden = !!(v && !hasVisible);
    }

    var emptyEl = document.getElementById('empty');
    if (emptyEl) emptyEl.hidden = !v || visibleCount > 0;
    return visibleCount;
  }

  function initManualPage() {
    if (new URLSearchParams(window.location.search).get('from') === 'admin') {
      document.body.classList.add('admin');
    }

    renderAllItems();

    var q = document.getElementById('q');
    if (q) {
      q.addEventListener('input', function () {
        filterItems(q.value);
      });
    }

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('beforeprint', syncPrintPhoneHeights);
    }
    if (typeof window.matchMedia === 'function') {
      var printMql = window.matchMedia('print');
      var onPrintMediaChange = function (e) {
        if (e && e.matches) syncPrintPhoneHeights();
      };
      if (printMql && typeof printMql.addEventListener === 'function') {
        printMql.addEventListener('change', onPrintMediaChange);
      } else if (printMql && typeof printMql.addListener === 'function') {
        printMql.addListener(onPrintMediaChange);
      }
    }
  }

  window.PunchClockManualPage = {
    items: CHAPTER_ITEMS,
    idToNo: idToNo,
    filterItems: filterItems
  };

  initManualPage();
})();
