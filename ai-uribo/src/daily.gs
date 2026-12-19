/**
 * 日次まとめ（利用者 × 日の一覧）
 *
 * 【なぜ要るか】
 * センサーの通知は1回ごとに1行ずつ貯まるので、4か月で2,000行を超える。
 * 行は増えているのに、「この人は、この日、薬箱を朝と夕に開けたのか」には誰も答えられない。
 * 貯まっているだけで、積み上がってはいない状態だった（2026-12-19に判明）。
 *
 * そこで、生ログを「利用者ごと・1日ごとに1行」へ畳んだ一覧を、毎朝つくり直す。
 * 人が何もしなくても1日1行ずつ増え、あとから人の回答や推定が入れば同じ行に数が載る。
 *
 * 【この一覧の位置づけ】
 * ・正本ではない。S4（実績ログ）から何度でも作り直せる写し
 * ・氏名は載せない（user_code だけ。照合は S9_対応表）
 * ・「開けた」はセンサーの事実。「飲んだ」とは書かない（それを確かめるのは人）
 */

/** 日次まとめのシート名 @type {string} */
var DAILY_SHEET_NAME = 'S14_日次まとめ';

/** 日次まとめの見出し @type {Array.<string>} */
var DAILY_HEADERS = ['対象日', '拠点', 'user_code', '薬箱を開けた回数',
  '朝（5〜10時）', '昼（10〜15時）', '夕（15〜20時）', '夜（20〜翌5時）',
  '開けた時刻', '人が答えた記録', '機械の推定（未確認）', '更新日時'];

/**
 * 薬箱の生ログ1行が「開いた」を表していれば、その時刻（HH:mm）を返す。
 * 閉じた・閉じている・開いたまま、のときは空文字。
 * @param {Object} r S4の行
 * @return {string} HH:mm または空文字
 */
function boxOpenTime_(r) {
  var v = String(r['値'] || '').trim();
  if (!/^(開閉：|状態:)open/.test(v)) return '';
  var m = v.match(/（(\d{1,2}:\d{2})/);
  var t = m ? m[1] : (String(toDateTimeStr_(r['取込日時']) || '').split(' ')[1] || '');
  return t.length === 4 ? '0' + t : t;
}

/**
 * ある利用者の1日ぶんの薬箱ログから、「開けた時刻」の並びを作る。
 *
 * 通知（開閉：open）は開けた瞬間に1回届くので、そのまま1回と数える。
 * 定時の状態確認（状態:open）は「いま開いている」を返すだけで、開けっぱなしなら
 * 1時間ごとに何度でも返る。通知が届いている日は通知だけを数え、
 * 通知が1件も無い日に限って、状態確認を「少なくとも1回は開いた」として1回だけ数える。
 * @param {Array.<Object>} rows その利用者・その日の raw_switchbot の行
 * @return {Array.<string>} 開けた時刻（HH:mm）の配列
 */
function boxOpenTimes_(rows) {
  var byHook = [];
  var byPoll = [];
  var seen = {};
  rows.forEach(function (r) {
    var t = boxOpenTime_(r);
    if (!t || seen[t]) return;
    seen[t] = true;
    (/^状態:/.test(String(r['値'] || '').trim()) ? byPoll : byHook).push(t);
  });
  return byHook.length ? byHook : byPoll.slice(0, 1);
}

/**
 * 時刻（HH:mm）を、朝・昼・夕・夜の区分（0〜3）にする。
 * @param {string} hhmm 時刻
 * @return {number} 0=朝 1=昼 2=夕 3=夜
 */
function daySlot_(hhmm) {
  var h = parseInt(String(hhmm).split(':')[0], 10);
  if (h >= 5 && h < 10) return 0;
  if (h >= 10 && h < 15) return 1;
  if (h >= 15 && h < 20) return 2;
  return 3;
}

/**
 * S4から、利用者×日の行を組み立てる。
 * @return {Array.<Array>} DAILY_HEADERS の並びの行（新しい日が上）
 */
function buildDailyRows_() {
  var users = {};
  findRows(SHEETS.USER).forEach(function (u) { users[String(u['user_code'])] = u; });
  var autoIds = AUTOFILL_SOURCES.map(function (s) { return s.id; });

  var days = {};
  findRows(SHEETS.LOG_IMPORT).forEach(function (r) {
    var code = String(r['対象'] || '');
    if (!users[code]) return;                       // 利用者ごとの記録だけを載せる
    var date = toDateStr_(r['発生日']);
    if (!date) return;
    var key = date + '\t' + code;
    var d = days[key];
    if (!d) d = days[key] = { date: date, code: code, box: [], times: [], human: 0, estimated: 0 };

    var type = String(r['対象種別']);
    if (type === 'raw_switchbot' && String(r['項目名']) === '服薬') {
      d.box.push(r);
    } else if (type === 'support') {
      if (String(r['確度']) === CERTAINTY.ESTIMATED) d.estimated++;
      else if (autoIds.indexOf(String(r['取込元'])) < 0) d.human++;
    }
  });

  var now = nowStr_();
  return Object.keys(days).map(function (k) {
    days[k].times = boxOpenTimes_(days[k].box);
    return days[k];
  })
    .filter(function (d) { return d.times.length || d.human || d.estimated; })
    .sort(function (a, b) {
      return a.date === b.date ? (a.code < b.code ? -1 : 1) : (a.date < b.date ? 1 : -1);
    })
    .map(function (d) {
      var slots = ['', '', '', ''];
      d.times.forEach(function (t) { slots[daySlot_(t)] = '○'; });
      return [d.date, String(users[d.code]['拠点'] || ''), d.code, d.times.length,
        slots[0], slots[1], slots[2], slots[3], d.times.join('・'), d.human, d.estimated, now];
    });
}

/**
 * 日次まとめを作り直す。
 *
 * S4に残っている日ぶんは作り直し、S4から保管へ移された古い日ぶんは、今ある行をそのまま残す
 * （作り直しのたびに古い日が消えていく、という静かな欠落を防ぐ）。
 * @return {string} 実行サマリ
 */
function rebuildDailySummary() {
  var proc = 'rebuildDailySummary';
  var rows = buildDailyRows_();
  var width = DAILY_HEADERS.length;
  var book = book_();
  var sh = book.getSheetByName(DAILY_SHEET_NAME);
  if (!sh) {
    sh = book.insertSheet(DAILY_SHEET_NAME);
    sh.getRange(1, 1, 1, width).setValues([DAILY_HEADERS]).setFontWeight('bold').setBackground('#EFEFEF');
    sh.setFrozenRows(1);
    sh.getRange(1, 1).setNote('利用者ごと・1日ごとの一覧。毎朝のバッチがS4_実績ログ取込から作り直します。'
      + '「開けた」はセンサーが検知した事実で、「服薬した」という意味ではありません。'
      + '氏名は載せません（S9_対応表で照合してください）');
  }

  // S4に残っているいちばん古い日より前の行は、作り直せないので残す
  var oldest = rows.length ? rows[rows.length - 1][0] : '';
  var keep = [];
  var last = sh.getLastRow();
  if (last > 1) {
    sh.getRange(2, 1, last - 1, width).getValues().forEach(function (r) {
      var d = toDateStr_(r[0]);
      if (d && oldest && d < oldest) keep.push(r);
    });
    sh.getRange(2, 1, last - 1, width).clearContent();
  }

  var all = rows.concat(keep);
  if (all.length) sh.getRange(2, 1, all.length, width).setValues(all);
  invalidateCache_(DAILY_SHEET_NAME);

  var summary = '日次まとめ ' + all.length + '行（作り直し ' + rows.length + '行 / 保管済みの日 ' + keep.length + '行）';
  logInfo(proc, summary);
  return summary;
}

/**
 * 直近の「積み上がり」を数える（週次ダイジェスト・自己点検用）。
 * @param {string} fromDate 開始日 YYYY-MM-DD
 * @param {string} toDate 終了日 YYYY-MM-DD
 * @return {{days:number, opens:number, human:number, estimated:number}} 記録のある利用者×日の数・開放回数・人の記録・推定
 */
function countDailyAccumulation_(fromDate, toDate) {
  var from = toDateStr_(fromDate);
  var to = toDateStr_(toDate);
  var out = { days: 0, opens: 0, human: 0, estimated: 0 };
  buildDailyRows_().forEach(function (r) {
    if (r[0] < from || r[0] > to) return;
    out.days++;
    out.opens += Number(r[3]) || 0;
    out.human += Number(r[9]) || 0;
    out.estimated += Number(r[10]) || 0;
  });
  return out;
}

/**
 * メニューから日次まとめを作り直す。
 * @return {void}
 */
function menuRebuildDaily_() {
  var ui = SpreadsheetApp.getUi();
  ui.alert('日次まとめ', rebuildDailySummary() + '\n\n「' + DAILY_SHEET_NAME + '」シートをご覧ください。', ui.ButtonSet.OK);
}
