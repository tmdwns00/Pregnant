// apps-script/Code.gs — 사전 등록 서버 검증. Apps Script 서비스(시트·캐시·잠금·메일)는 흉내 객체로 바꾼다.
'use strict';
const vm = require('node:vm');
const { suite, test, assert } = require('./harness');
const { read, loadBrowser } = require('./load');

// 구글 시트 흉내. sheetsLike=true면 실제 시트처럼 숫자로만 된 문자열을 숫자로 바꿔 저장한다
// (예: "01012345678" → 1012345678). 앞에 '가 붙은 값은 '를 떼고 글자로 저장한다.
function makeEnv({ sheetsLike = false, hasSheet = true, lockOk = true, notify = '' } = {}) {
  const rows = [['신청 시각', '이름', '연락처', '도구', '유형', '경력', '시간', '링크', '답변', '상태', '메모', '알게 된 경로', '유입 링크']];
  const store = (v) => {
    if (!sheetsLike || typeof v !== 'string') return v;
    if (v.startsWith("'")) return v.slice(1);
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  };
  const sheet = {
    appendRow: (r) => rows.push(r.map(store)),
    getLastRow: () => rows.length,
    getRange: (r, c, nr, nc) => ({ getValues: () => rows.slice(r - 1, r - 1 + nr).map((x) => x.slice(c - 1, c - 1 + nc)) }),
  };
  const cache = new Map();
  const mails = [];
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => (hasSheet && n === '신청' ? sheet : null) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => lockOk, releaseLock: () => {} }) },
    MailApp: { sendEmail: (...a) => mails.push(a) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
  });
  vm.runInContext(read('apps-script/Code.gs'), ctx, { filename: 'Code.gs' });
  if (notify) vm.runInContext(`NOTIFY_EMAIL = ${JSON.stringify(notify)}`, ctx);
  const post = (obj) => JSON.parse(ctx.doPost({ postData: { contents: typeof obj === 'string' ? obj : JSON.stringify(obj) } }).body);
  return { ctx, rows, post, mails, cache };
}
const ok = (over = {}) => ({ name: '김해결', contact: '010-1234-5678', tools: ['formula'], types: ['merge'], exp: '1~3년', hours: '5~10시간', link: '', answer: '', age14: true, agree: true, website: '', ...over });

suite('Code.gs · 정상 저장', () => {
  test('doGet은 배포 확인용 응답을 준다', () => {
    const { ctx } = makeEnv();
    assert.deepEqual(JSON.parse(ctx.doGet().body), { ok: true, service: 'howabout-solvers' });
  });
  test('올바른 신청은 13칸 한 줄로 저장되고 (B2로 경로 2칸 추가) 상태는 "검토 전"', () => {
    const e = makeEnv();
    assert.deepEqual(e.post(ok()), { ok: true });
    assert.equal(e.rows.length, 2);
    const r = e.rows[1];
    assert.equal(r.length, 13);
    assert.equal(r[1], '김해결');
    assert.equal(r[3], '엑셀 수식');
    assert.equal(r[4], '여러 파일 합치기');
    assert.equal(r[9], '검토 전');
  });
  test('하이픈 없는 휴대폰 번호도 받는다', () => assert.equal(makeEnv().post(ok({ contact: '01012345678' })).ok, true));
  test('띄어 쓴 휴대폰 번호도 받고, 하이픈 번호와 같은 연락처로 본다', () => {
    const e = makeEnv();
    assert.equal(e.post(ok({ contact: '010 1234 5678' })).ok, true);
    assert.equal(e.post(ok({ contact: '010-1234-5678' })).error, 'duplicate');
  });
  test('이메일 연락처도 받는다', () => assert.equal(makeEnv().post(ok({ contact: 'me@example.com' })).ok, true));
  test('알림 메일 주소가 비어 있으면 메일을 보내지 않는다', () => {
    const e = makeEnv(); e.post(ok()); assert.equal(e.mails.length, 0);
  });
  test('알림 메일에는 이름·연락처 등 신청 내용이 들어가지 않는다 (D4)', () => {
    const e = makeEnv({ notify: 'ops@example.com' });
    assert.equal(e.post(ok({ name: '김알림', contact: '010-9876-5432' })).ok, true);
    assert.equal(e.mails.length, 1);
    const [to, subject, body] = e.mails[0];
    assert.equal(to, 'ops@example.com');
    const all = subject + '\n' + body;
    for (const k of ['김알림', '9876', '5432']) assert.ok(!all.includes(k), k);
    assert.match(subject, /새 해결사 신청 1건/);
  });
  test('중복 신청은 알림 메일을 보내지 않는다', () => {
    const e = makeEnv({ notify: 'ops@example.com' });
    e.post(ok()); e.post(ok());
    assert.equal(e.mails.length, 1);
  });
});

suite('Code.gs · 입력 검증', () => {
  const bad = (over) => makeEnv().post(ok(over));
  test('만 14세 확인이 없으면 거절 (D5)', () => assert.equal(bad({ age14: undefined }).error, 'invalid'));
  test('만 14세 확인 값이 문자열 "true"면 거절', () => assert.equal(bad({ age14: 'true' }).error, 'invalid'));
  test('동의가 없으면 거절', () => assert.equal(bad({ agree: undefined }).error, 'invalid'));
  test('동의 값이 문자열 "true"면 거절 (정확히 true만)', () => assert.equal(bad({ agree: 'true' }).error, 'invalid'));
  test('이름이 비면 거절', () => assert.equal(bad({ name: '   ' }).error, 'invalid'));
  test('연락처 형식이 틀리면 거절', () => {
    for (const c of ['1234', '010-12-34', 'me@', '02-123-4567']) assert.equal(bad({ contact: c }).error, 'invalid', c);
  });
  test('도구가 없으면 거절', () => assert.equal(bad({ tools: [] }).error, 'invalid'));
  test('알 수 없는 도구만 있으면 거절', () => assert.equal(bad({ tools: ['hack', '<script>'] }).error, 'invalid'));
  test('링크가 http(s)가 아니면 거절', () => {
    for (const l of ['javascript:alert(1)', 'blog.naver.com/x', 'https://a b']) assert.equal(bad({ link: l }).error, 'invalid', l);
  });
  test('본문이 JSON이 아니면 서버 오류로 응답', () => assert.equal(makeEnv().post('{not json').error, 'server'));
});

suite('Code.gs · 값 정리', () => {
  const saved = (over) => { const e = makeEnv(); e.post(ok(over)); return e.rows[1]; };
  test('알 수 없는 도구·유형은 버리고 아는 것만 저장', () => {
    const r = saved({ tools: ['pq', 'x'], types: ['clean', 'zzz'] });
    assert.equal(r[3], '파워쿼리');
    assert.equal(r[4], '중복·오류 정리');
  });
  test('중복 도구는 한 번만', () => assert.equal(saved({ tools: ['pq', 'pq'] })[3], '파워쿼리'));
  test('선택지에 없는 경력·시간은 빈 값', () => {
    const r = saved({ exp: '100년', hours: '<b>' });
    assert.equal(r[5], ''); assert.equal(r[6], '');
  });
  test('이름 30자, 답변 500자로 자른다', () => {
    const r = saved({ name: '가'.repeat(40), answer: '나'.repeat(600) });
    assert.equal(r[1].length, 30); assert.equal(r[8].length, 500);
  });
  test('이름의 제어 문자는 지운다', () => assert.equal(saved({ name: '김\u0000해\u0007결' })[1], '김 해 결'));
});

suite('Code.gs · 수식 실행 방지', () => {
  const saved = (over) => { const e = makeEnv(); e.post(ok(over)); return e.rows[1]; };
  test('=로 시작하는 이름 앞에 \'를 붙인다', () => assert.equal(saved({ name: '=HYPERLINK("x")' })[1], '\'=HYPERLINK("x")'));
  test('+ · - · @ 로 시작하는 답변도 막는다', () => {
    for (const a of ['+cmd', '-1+1', '@SUM(A1)']) assert.ok(saved({ answer: a })[8].startsWith("'"), a);
  });
  test('공백 뒤에 숨긴 =도 막는다', () => assert.ok(saved({ answer: '   =1+1' })[8].startsWith("'")));
});

suite('Code.gs · 중복·스팸', () => {
  test('숨은 칸(website)이 채워지면 저장하지 않고 성공처럼 응답', () => {
    const e = makeEnv();
    assert.deepEqual(e.post(ok({ website: 'http://spam' })), { ok: true });
    assert.equal(e.rows.length, 1);
  });
  test('010-1234-5678과 01012345678은 같은 연락처로 막는다', () => {
    const e = makeEnv();
    e.post(ok());
    assert.equal(e.post(ok({ contact: '01012345678', name: '다른 사람' })).error, 'duplicate');
  });
  test('이메일은 대소문자를 무시하고 막는다', () => {
    const e = makeEnv();
    e.post(ok({ contact: 'Me@Example.com' }));
    assert.equal(e.post(ok({ contact: 'me@example.com' })).error, 'duplicate');
  });
  test('분당 30건을 넘으면 잠시 후 다시 시도', () => {
    const e = makeEnv();
    for (let i = 0; i < 30; i++) assert.equal(e.post(ok({ contact: `u${i}@a.com` })).ok, true);
    assert.equal(e.post(ok({ contact: 'last@a.com' })).error, 'busy');
  });
  test('잠금을 얻지 못하면 잠시 후 다시 시도', () => assert.equal(makeEnv({ lockOk: false }).post(ok()).error, 'busy'));
  test("'신청' 탭이 없으면 서버 오류", () => assert.equal(makeEnv({ hasSheet: false }).post(ok()).error, 'server'));
});

suite('Code.gs · 실제 구글 시트 동작 흉내 (숫자 자동 변환)', () => {
  test('하이픈 없는 휴대폰 번호의 맨 앞 0이 시트에서 사라지지 않는다', () => {
    const e = makeEnv({ sheetsLike: true });
    e.post(ok({ contact: '01012345678' }));
    assert.equal(String(e.rows[1][2]), '01012345678');
  });
  test('시트가 번호를 숫자로 바꿔도 중복 연락처를 막는다', () => {
    const e = makeEnv({ sheetsLike: true });
    e.post(ok({ contact: '01012345678' }));
    assert.equal(e.post(ok({ contact: '010-1234-5678' })).error, 'duplicate');
  });
});

suite('Code.gs ↔ 랜딩 폼 선택지 일치', () => {
  const e = makeEnv();
  const W = loadBrowser(['data.js']);
  const html = read('solvers.html');
  const opts = (id) => [...html.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`))[1].matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]).filter((x) => x !== '선택');
  test('data.js의 모든 도구 id를 서버가 안다', () => {
    for (const t of W.HA_DATA.tools) assert.ok(vm.runInContext(`TOOL_NAMES.hasOwnProperty(${JSON.stringify(t.id)})`, e.ctx), t.id);
  });
  test('data.js의 모든 유형 id를 서버가 안다', () => {
    for (const t of W.HA_DATA.types) assert.ok(vm.runInContext(`TYPE_NAMES.hasOwnProperty(${JSON.stringify(t.id)})`, e.ctx), t.id);
  });
  test('폼의 경력 선택지가 서버 목록과 같다', () => {
    assert.deepEqual(opts('f-exp'), JSON.parse(vm.runInContext('JSON.stringify(EXP.slice(1))', e.ctx)));
  });
  test('폼의 가능 시간 선택지가 서버 목록과 같다', () => {
    assert.deepEqual(opts('f-hours'), JSON.parse(vm.runInContext('JSON.stringify(HOURS.slice(1))', e.ctx)));
  });
});

suite('Code.gs · 유입 경로 (B2)', () => {
  const saved = (over) => { const e = makeEnv(); e.post(ok(over)); return e.rows[1]; };
  test('알게 된 경로와 유입 링크를 상태·메모 뒤 12·13번째 열에 저장한다', () => {
    const r = saved({ source: '검색', ref: 'Blog-01' });
    assert.equal(r[9], '검토 전');
    assert.equal(r[11], '검색');
    assert.equal(r[12], 'blog-01');
  });
  test('목록에 없는 경로 값은 버린다', () => assert.equal(saved({ source: '=HYPERLINK("x")' })[11], ''));
  test('형식이 다른 유입 링크 값은 버린다', () => {
    assert.equal(saved({ ref: '=cmd|x' })[12], '');
    assert.equal(saved({ ref: 'a'.repeat(31) })[12], '');
  });
  test('경로를 안 보내도 신청은 저장된다 (선택 항목)', () => {
    const e = makeEnv(); const res = e.post(ok());
    assert.equal(res.ok, true); assert.equal(e.rows[1][11], ''); assert.equal(e.rows[1][12], '');
  });
});
