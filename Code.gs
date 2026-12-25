/**
 * TypeQuest 中英文打字練習 - Google Apps Script 排行榜後端 (Code.gs)
 *
 * 【Google 試算表結構】
 * 工作表名稱：TypingRecords
 * 欄位：timestamp | name | class_info | mode | book_name | speed | error_rate | errors | duration_sec | qualify_reason
 *
 * （若工作表尚未建立，程式首次執行時會自動建立工作表與標題列）
 *
 * 【部署為網頁應用程式步驟】
 * 1. 開啟您的「中英打排行榜」Google 試算表 → 點選上方選單「擴充功能」→「Apps Script」。
 * 2. 將本檔案程式碼完整貼入編輯器中並儲存（Ctrl+S）。
 * 3. 點選右上角「部署」→「新增部署作業」。
 * 4. 類型選擇「網頁應用程式」：
 *    - 執行身分：我（您的 Google 帳號）
 *    - 誰可以存取：所有人
 * 5. 點選「部署」並完成授權後，複製「網頁應用程式網址（Web app URL）」。
 * 6. 將該網址貼回 chi-eng/script.js 上方的 `const GAS_URL = "...";` 以及 chi-eng/leaderboard.html 的 `CHI_ENG_GAS_URL`。
 */

const SHEET_TYPING = 'TypingRecords';
const HEADERS_TYPING = [
  'timestamp',
  'name',
  'class_info',
  'mode',
  'book_name',
  'speed',
  'error_rate',
  'errors',
  'duration_sec',
  'qualify_reason'
];

function setup() {
  getOrCreateSheet_(SHEET_TYPING, HEADERS_TYPING);
}

function getOrCreateSheet_(sheetName, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatTs_(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
  }
  return String(value || '');
}

/**
 * GET 端點：支援直接測試存活，以及 ?action=getLeaderboard 讀取排行榜
 */
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';
    if (action === 'getLeaderboard') {
      return jsonResponse_(buildLeaderboard_());
    }
    return jsonResponse_({
      status: 'ok',
      message: 'TypeQuest 中英打排行榜 API 運作中'
    });
  } catch (err) {
    return jsonResponse_({
      status: 'error',
      message: '伺服器處理失敗：' + (err && err.message ? err.message : String(err))
    });
  }
}

/**
 * POST 主入口（前端以 text/plain;charset=utf-8 傳送 JSON 字串以避免 CORS preflight）
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ status: 'error', message: '未收到請求資料' });
    }
    const data = JSON.parse(e.postData.contents);
    const action = String(data.action || '').trim();

    switch (action) {
      case 'saveTypingScore':
        return jsonResponse_(handleSaveTypingScore_(data));
      case 'getLeaderboard':
        return jsonResponse_(buildLeaderboard_());
      default:
        return jsonResponse_({ status: 'error', message: '未知的 action：' + action });
    }
  } catch (err) {
    return jsonResponse_({
      status: 'error',
      message: '伺服器處理失敗：' + (err && err.message ? err.message : String(err))
    });
  }
}

/**
 * 1. 寫入打字上榜成績（僅允許完成整篇打字或滿 10 分鐘測驗的成績）
 */
function handleSaveTypingScore_(data) {
  const name = String(data.name || '').trim().substring(0, 20);
  const classInfo = String(data.class_info || '').trim().substring(0, 20);
  const mode = String(data.mode || '').trim() === 'en' ? 'en' : 'zh';
  const bookName = String(data.book_name || '未指定題庫').trim().substring(0, 80);
  const speed = Number(data.speed);
  const errorRate = Number(data.error_rate) || 0;
  const errors = Number(data.errors) || 0;
  const durationSec = Math.round(Number(data.duration_sec) || 0);
  const qualifyReason = String(data.qualify_reason || '').trim();

  if (!name) {
    return { status: 'error', message: '請輸入您的大名才能登錄排行榜' };
  }
  if (isNaN(speed) || speed <= 0 || speed > 500) {
    return { status: 'error', message: '打字速度數值無效，無法登錄' };
  }
  if (qualifyReason !== 'completed' && qualifyReason !== '10min') {
    return { status: 'error', message: '需完成整篇打字或滿 10 分鐘測驗才能上榜' };
  }
  if (qualifyReason === '10min' && durationSec < 595) {
    return { status: 'error', message: '測驗時間未滿 10 分鐘，無法以滿時資格上榜' };
  }
  if (mode === 'zh' && errorRate >= 10) {
    return { status: 'error', message: '中文模式錯誤率需低於 10% 才能登錄排行榜' };
  }

  const timestamp = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = getOrCreateSheet_(SHEET_TYPING, HEADERS_TYPING);
    sheet.appendRow([
      timestamp,
      name,
      classInfo,
      mode,
      bookName,
      Number(speed.toFixed(1)),
      Number(errorRate.toFixed(1)),
      errors,
      durationSec,
      qualifyReason
    ]);

    const board = buildLeaderboard_();
    const list = board.byMode[mode] || [];
    const studentKey = (classInfo + '|' + name).toLowerCase();
    const rankIdx = list.findIndex(function(item) {
      return ((item.class_info || '') + '|' + item.name).toLowerCase() === studentKey;
    });

    return {
      status: 'success',
      timestamp: timestamp,
      rank: rankIdx >= 0 ? rankIdx + 1 : null,
      inTop10: rankIdx >= 0,
      leaderboard: board
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 2. 計算中/英文各前 10 名與各題庫前 10 名（每人同類別取個人最高速）
 */
function buildLeaderboard_() {
  const sheet = getOrCreateSheet_(SHEET_TYPING, HEADERS_TYPING);
  const rows = sheet.getDataRange().getValues();
  const modeBest = { zh: {}, en: {} };
  const bookBest = {};

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const name = String(r[1] || '').trim();
    if (!name) continue;

    const classInfo = String(r[2] || '').trim();
    const mode = String(r[3] || '').trim() === 'en' ? 'en' : 'zh';
    const bookName = String(r[4] || '未指定題庫').trim();
    const speed = Number(r[5]) || 0;
    const errorRate = Number(r[6]) || 0;
    const errors = Number(r[7]) || 0;
    const durationSec = Number(r[8]) || 0;
    const qualifyReason = String(r[9] || 'completed').trim();
    const timestamp = formatTs_(r[0]);

    if (speed <= 0) continue;

    const entry = {
      timestamp: timestamp,
      name: name,
      class_info: classInfo,
      mode: mode,
      book_name: bookName,
      speed: Number(speed.toFixed(1)),
      error_rate: Number(errorRate.toFixed(1)),
      errors: errors,
      duration_sec: durationSec,
      qualify_reason: qualifyReason
    };

    const studentKey = (classInfo + '|' + name).toLowerCase();

    // 各模式（中文/英文）個人最高紀錄
    const curModeBest = modeBest[mode][studentKey];
    if (!curModeBest || isBetterTyping_(entry, curModeBest)) {
      modeBest[mode][studentKey] = entry;
    }

    // 各題庫個人最高紀錄
    const bookKey = mode + '::' + bookName;
    if (!bookBest[bookKey]) bookBest[bookKey] = {};
    const curBookBest = bookBest[bookKey][studentKey];
    if (!curBookBest || isBetterTyping_(entry, curBookBest)) {
      bookBest[bookKey][studentKey] = entry;
    }
  }

  const sortTop10 = function(mapObj) {
    return Object.keys(mapObj)
      .map(function(k) { return mapObj[k]; })
      .sort(compareTypingDesc_)
      .slice(0, 10);
  };

  const byBook = {};
  const books = [];
  Object.keys(bookBest).sort().forEach(function(bk) {
    const topList = sortTop10(bookBest[bk]);
    if (topList.length > 0) {
      byBook[bk] = topList;
      books.push({
        key: bk,
        mode: topList[0].mode,
        book_name: topList[0].book_name,
        count: Object.keys(bookBest[bk]).length
      });
    }
  });

  return {
    status: 'success',
    updatedAt: Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss'),
    byMode: {
      zh: sortTop10(modeBest.zh),
      en: sortTop10(modeBest.en)
    },
    byBook: byBook,
    books: books
  };
}

function isBetterTyping_(a, b) {
  if (a.speed !== b.speed) return a.speed > b.speed;
  if (a.error_rate !== b.error_rate) return a.error_rate < b.error_rate;
  return a.timestamp < b.timestamp;
}

function compareTypingDesc_(a, b) {
  if (b.speed !== a.speed) return b.speed - a.speed;
  if (a.error_rate !== b.error_rate) return a.error_rate - b.error_rate;
  return a.timestamp < b.timestamp ? -1 : (a.timestamp > b.timestamp ? 1 : 0);
}
