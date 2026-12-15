/**
 * 卡卡打卡｜P2 打卡問候語挑句純函式（SPEC v1.46 §6.5）
 * - 純函式、不碰 DOM、不看手機時鐘，僅依 API 回傳的 date（yyyy-MM-dd）與 weekday 挑句。
 * - 共 15 句，每句不超過 16 字，不含「週末愉快」「早安」「午安」。
 * - 下班卡 earlyMinutes > 0 或欄位缺漏／日期格式不對時，回傳空字串。
 */
(function (root) {
  'use strict';

  var GREETING_POOL = {
    clockIn: {
      general: [
        '上班了，祝福今天工作順利',
        '新的一天，一起慢慢來',
        '今天也請多照顧自己',
        '記得多喝水，祝今天順利',
        '祝今天一切平安'
      ],
      weekday: {
        一: '新的一週開始囉，慢慢來',
        三: '一週過一半了，祝今天順順利利',
        五: '今天週五，祝今天一切順利'
      }
    },
    clockOut: {
      general: [
        '下班了，今天辛苦了，下班路上小心',
        '今天辛苦了，回家好好休息',
        '下班了，晚上好好放鬆',
        '辛苦了，記得好好吃頓飯',
        '今天謝謝你，路上小心'
      ],
      weekday: {
        一: '第一天辛苦了，回家好好休息',
        三: '一週過一半了，辛苦了'
      }
    }
  };

  function parseDateToEpochDays(dateStr) {
    if (typeof dateStr !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!m) return null;
    var y = parseInt(m[1], 10);
    var mo = parseInt(m[2], 10);
    var d = parseInt(m[3], 10);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var utcMs = Date.UTC(y, mo - 1, d);
    var dt = new Date(utcMs);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
      return null;
    }
    return Math.floor(utcMs / 86400000);
  }

  function normalizeWeekday(weekday) {
    if (typeof weekday !== 'string') return '';
    var cleaned = weekday.trim().replace(/^(?:星期|週)/, '');
    if (/^[一二三四五六日]$/.test(cleaned)) return cleaned;
    return '';
  }

  function pickPunchGreeting(opts) {
    if (!opts || typeof opts !== 'object') return '';
    var punchType = String(opts.punchType || '').trim();
    if (punchType !== '上班' && punchType !== '下班') return '';
    if (punchType === '下班' && Number(opts.earlyMinutes) > 0) return '';

    var days = parseDateToEpochDays(opts.date);
    if (days === null) return '';

    var wd = normalizeWeekday(opts.weekday);
    if (!wd) return '';

    var group = punchType === '上班' ? GREETING_POOL.clockIn : GREETING_POOL.clockOut;
    var candidates = group.general.slice();
    if (Object.prototype.hasOwnProperty.call(group.weekday, wd)) {
      candidates.push(group.weekday[wd]);
    }
    if (candidates.length === 0) return '';

    var idx = ((days % candidates.length) + candidates.length) % candidates.length;
    return candidates[idx];
  }

  var api = {
    GREETING_POOL: GREETING_POOL,
    pickPunchGreeting: pickPunchGreeting
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.PunchClockGreeting = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
