/**
 * 하우어바웃 해결사 사전 등록 → 구글 시트 저장
 *
 * 설치: 구글 시트 '하우어바웃 해결사 사전 등록'에서 확장 프로그램 → Apps Script를 열고
 *       이 파일 내용을 Code.gs에 붙여넣은 뒤, 배포 → 새 배포 → 유형 "웹 앱",
 *       실행 사용자 "나", 액세스 권한 "모든 사용자"로 배포합니다.
 *       나온 웹 앱 URL(…/exec)을 solvers.html의 <meta name="ha-sheet-endpoint">에 넣으세요.
 *
 * 받는 값(JSON, text/plain 본문): name, contact, tools[], types[], exp, hours, link, answer, source, ref, age14, agree, website(빈 값이어야 함)
 * 시트 열 순서: 신청 시각, 이름, 연락처, 도구, 유형, 경력, 가능 시간, 링크, 답변, 상태, 메모, 알게 된 경로, 유입 링크
 * 돌려주는 값: { ok: true } 또는 { ok: false, error: 'invalid' | 'duplicate' | 'busy' | 'server', message }
 */

var SHEET_NAME = '신청';
var MAX_PER_MINUTE = 30;          // 전체 신청 속도 제한 (봇 대량 등록 방지)
var NOTIFY_EMAIL = '';            // 서비스 전용 이메일을 넣으면 새 신청 알림을 받아요 (본문에 개인정보 없음, 처음 한 번 메일 권한 승인 필요)

function doPost(e) {
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    // 봇 함정: 사람에게 보이지 않는 칸이 채워져 있으면 저장하지 않고 성공처럼 응답
    if (data.website) return json_({ ok: true });

    var v = clean_(data);
    var problem = validate_(v, data);
    if (problem) return json_({ ok: false, error: 'invalid', message: problem });

    var cache = CacheService.getScriptCache();
    var bucket = 'rate:' + Math.floor(Date.now() / 60000);
    var count = Number(cache.get(bucket) || 0);
    if (count >= MAX_PER_MINUTE) return json_({ ok: false, error: 'busy', message: '잠시 후 다시 시도해 주세요' });
    cache.put(bucket, String(count + 1), 120);

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return json_({ ok: false, error: 'busy', message: '잠시 후 다시 시도해 주세요' });
    try {
      var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
      if (!sheet) return json_({ ok: false, error: 'server', message: "'" + SHEET_NAME + "' 탭을 찾을 수 없어요" });

      var key = contactKey_(v.contact);
      var last = sheet.getLastRow();
      if (last >= 2) {
        var contacts = sheet.getRange(2, 3, last - 1, 1).getValues();
        for (var i = 0; i < contacts.length; i++) {
          if (contactKey_(String(contacts[i][0])) === key) return json_({ ok: false, error: 'duplicate', message: '이미 등록된 연락처예요' });
        }
      }
      sheet.appendRow([
        new Date(), safe_(v.name), contactCell_(v.contact), safe_(v.tools.join(', ')), safe_(v.types.join(', ')),
        safe_(v.exp), safe_(v.hours), safe_(v.link), safe_(v.answer), '검토 전', '', v.source, v.ref,
      ]);
    } finally {
      lock.releaseLock();
    }

    if (NOTIFY_EMAIL) {
      // D4: 메일함에 개인정보 사본이 남지 않도록 이름·연락처·도구 등 신청 내용은 넣지 않는다
      MailApp.sendEmail(NOTIFY_EMAIL, '[하우어바웃] 새 해결사 신청 1건',
        "새 사전 등록이 1건 들어왔어요.\n내용은 시트의 '" + SHEET_NAME + "' 탭에서 확인하고, 7일 안에 선정 결과를 연락해주세요.");
    }
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: 'server', message: '저장하지 못했어요' });
  }
}

// 배포 확인용: 브라우저로 웹 앱 URL을 열면 {"ok":true,"service":"howabout-solvers"}가 보입니다
function doGet() {
  return json_({ ok: true, service: 'howabout-solvers' });
}

var TOOL_NAMES = { formula: '엑셀 수식', pivot: '피벗 테이블', pq: '파워쿼리', vba: 'VBA 매크로', gsheet: '구글 시트 함수', gas: '앱스스크립트', python: '파이썬', looker: '루커 스튜디오', etc: '기타' };
var TYPE_NAMES = { merge: '여러 파일 합치기', clean: '중복·오류 정리', formula: '수식·자동 계산', report: '보고서·대시보드', stock: '재고·주문 관리 시트' };
var EXP = ['', '1년 미만', '1~3년', '3~7년', '7년 이상'];
var HOURS = ['', '5시간 미만', '5~10시간', '10~20시간', '20시간 이상 (전업)'];
var SOURCES = ['', '지인 소개', '커뮤니티·카페', '블로그·SNS', '검색', '재능마켓·구인 글', '기타']; // B2 알게 된 경로

function clean_(d) {
  var str = function (x, n) { return String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n); };
  var list = function (x, names) {
    return (Array.isArray(x) ? x : []).map(String).filter(function (k) { return names.hasOwnProperty(k); })
      .filter(function (k, i, a) { return a.indexOf(k) === i; }).map(function (k) { return names[k]; });
  };
  return {
    name: str(d.name, 30), contact: str(d.contact, 60),
    tools: list(d.tools, TOOL_NAMES), types: list(d.types, TYPE_NAMES),
    exp: EXP.indexOf(str(d.exp, 20)) >= 0 ? str(d.exp, 20) : '',
    hours: HOURS.indexOf(str(d.hours, 30)) >= 0 ? str(d.hours, 30) : '',
    link: str(d.link, 200), answer: String(d.answer == null ? '' : d.answer).trim().slice(0, 500),
    source: SOURCES.indexOf(str(d.source, 20)) >= 0 ? str(d.source, 20) : '',
    ref: /^[a-z0-9_-]{1,30}$/i.test(str(d.ref, 31)) ? str(d.ref, 31).toLowerCase() : '', // B2 ?from= 값. 형식이 다르면 버린다
  };
}

function validate_(v, raw) {
  if (raw.age14 !== true) return '만 14세 이상만 등록할 수 있어요'; // D5: 법정대리인 동의 대상(만 14세 미만)은 받지 않는다
  if (raw.agree !== true) return '개인정보 수집·이용 동의가 필요해요';
  if (!v.name) return '이름 또는 활동명을 적어주세요';
  var email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.contact);
  var phone = /^01\d[- ]?\d{3,4}[- ]?\d{4}$/.test(v.contact); // 010 1234 5678처럼 띄어 써도 받는다 (solvers.js와 같은 기준)
  if (!email && !phone) return '이메일 또는 휴대폰 번호를 확인해주세요';
  if (!v.tools.length) return '다룰 수 있는 도구를 하나 이상 골라주세요';
  if (v.link && !/^https?:\/\/\S+$/.test(v.link)) return '링크는 http:// 또는 https://로 시작해야 해요';
  return '';
}

// 010-1234-5678 과 01012345678 을 같은 연락처로, 이메일은 대소문자 무시
function contactKey_(c) {
  c = String(c || '').replace(/^'/, '').trim().toLowerCase();
  if (c.indexOf('@') >= 0) return c;
  c = c.replace(/\D/g, '');
  return /^1\d{8,9}$/.test(c) ? '0' + c : c; // 시트가 숫자로 바꿔 맨 앞 0이 빠진 휴대폰 번호
}

// 휴대폰 번호는 글자로 저장한다. 그냥 넣으면 시트가 01012345678을 숫자 1012345678로 바꿔 맨 앞 0이 사라진다
function contactCell_(c) {
  return c.indexOf('@') >= 0 ? safe_(c) : "'" + c;
}

// 시트에서 수식으로 실행되지 않게 = + - @ 로 시작하는 값 앞에 ' 를 붙인다
function safe_(s) {
  s = String(s == null ? '' : s);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
