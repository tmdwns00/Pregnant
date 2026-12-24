// sheet.js — CSV 읽기, 자동 진단, 개인정보 감지·가리기, 공유용 데이터에 원본이 새지 않는지
'use strict';
const { suite, test, assert } = require('./harness');
const { loadBrowser, fakeFile } = require('./load');

const W = loadBrowser(['sheet.js']);
const SH = W.HA_SHEET;
// vm에서 만든 배열은 realm이 달라 deepEqual 전에 평범한 값으로 바꾼다
const plain = (x) => JSON.parse(JSON.stringify(x));
const csv = (name, text) => SH.read(fakeFile(name, text)).then(plain);
const A = (rows) => SH.analyze(rows, rows.length);
const col = (a, name) => a.columns.find((c) => c.name === name);
const issue = (a, kind, colName) => a.issues.find((i) => i.kind === kind && (!colName || i.col === colName));

suite('sheet.js · CSV 읽기', () => {
  test('UTF-8 CSV를 행·열로 나눈다', async () => {
    const r = await csv('a.csv', '이름,금액\n김민지,1000\n이서준,2000\n');
    assert.deepEqual(r.rows, [['이름', '금액'], ['김민지', '1000'], ['이서준', '2000']]);
  });
  test('맨 앞 BOM을 지운다 (엑셀이 저장한 UTF-8 CSV)', async () => {
    const r = await csv('a.csv', '\uFEFF이름,금액\n김,1\n');
    assert.equal(r.rows[0][0], '이름');
  });
  test('EUC-KR CSV(한국어 엑셀 기본 저장)를 자동으로 읽는다', async () => {
    // "이름,금액\n김,1\n" 을 EUC-KR 바이트로
    const bytes = Buffer.from([0xC0, 0xCC, 0xB8, 0xA7, 0x2C, 0xB1, 0xDD, 0xBE, 0xD7, 0x0A, 0xB1, 0xE8, 0x2C, 0x31, 0x0A]);
    const r = plain(await SH.read(fakeFile('a.csv', bytes)));
    assert.deepEqual(r.rows, [['이름', '금액'], ['김', '1']]);
  });
  test('따옴표 안의 쉼표는 나누지 않는다', async () => {
    const r = await csv('a.csv', '상품,금액\n"사과, 배",1000\n');
    assert.deepEqual(r.rows[1], ['사과, 배', '1000']);
  });
  test('따옴표 두 개("")는 따옴표 하나로 읽는다', async () => {
    const r = await csv('a.csv', 'a,b\n"그는 ""네""라고",1\n');
    assert.equal(r.rows[1][0], '그는 "네"라고');
  });
  test('따옴표 안의 줄바꿈은 한 칸으로 읽는다', async () => {
    const r = await csv('a.csv', '메모,b\n"첫 줄\n둘째 줄",1\n');
    assert.equal(r.rows.length, 2);
    assert.equal(r.rows[1][0], '첫 줄\n둘째 줄');
  });
  test('CRLF 줄바꿈을 읽는다', async () => {
    const r = await csv('a.csv', 'a,b\r\n1,2\r\n3,4\r\n');
    assert.deepEqual(r.rows, [['a', 'b'], ['1', '2'], ['3', '4']]);
  });
  test('완전히 빈 줄은 버린다', async () => {
    const r = await csv('a.csv', 'a,b\n\n1,2\n,\n3,4\n');
    assert.equal(r.rows.length, 3);
  });
  test('.txt도 CSV로 읽는다', async () => {
    const r = await csv('a.txt', 'a,b\n1,2\n');
    assert.equal(r.rows.length, 2);
  });
  test('.xls는 다시 저장하라는 안내로 거절한다', async () => {
    await assert.rejects(csv('a.xls', 'x'), /\.xlsx로 다시 저장/);
  });
  test('지원하지 않는 확장자는 거절한다', async () => {
    await assert.rejects(csv('a.pdf', 'x'), /\.xlsx 또는 \.csv/);
  });
  test('2,000행까지만 진단에 쓰고 전체 행 수는 따로 센다', async () => {
    const lines = ['a,b', ...Array.from({ length: 2500 }, (_, i) => `${i},${i * 2}`)];
    const r = await csv('a.csv', lines.join('\n'));
    assert.equal(r.rows.length, 2001);
    assert.equal(r.totalRows, 2501);
    const a = SH.analyze(r.rows, r.totalRows);
    assert.equal(a.rows, 2500);
    assert.equal(a.sampled, 2000);
  });
});

suite('sheet.js · 자동 진단', () => {
  test('완전히 같은 행 개수를 센다', () => {
    const a = A([['a', 'b'], ['1', 'x'], ['1', 'x'], ['1', 'x'], ['2', 'y']]);
    assert.equal(a.dup, 2);
    assert.match(issue(a, 'dup').text, /2개/);
  });
  test('앞뒤 공백만 다른 행도 같은 행으로 센다', () => {
    const a = A([['a', 'b'], ['1', 'x'], ['1 ', ' x']]);
    assert.equal(a.dup, 1);
  });
  test('중복이 없으면 중복 문제를 내지 않는다', () => {
    const a = A([['a'], ['1'], ['2'], ['3']]);
    assert.equal(a.dup, 0);
    assert.equal(issue(a, 'dup'), undefined);
  });
  test('"원"이 붙은 금액 열 → 계산 안 됨(unit)', () => {
    const a = A([['금액'], ['9,000원'], ['5,000원'], ['6,500원']]);
    assert.ok(issue(a, 'unit', '금액'));
  });
  test('숫자 열에 "-"·"없음"이 섞임 → mixed, 개수 표시', () => {
    const a = A([['수량'], ['1'], ['2'], ['3'], ['-'], ['없음']]);
    const i = issue(a, 'mixed', '수량');
    assert.ok(i);
    assert.match(i.text, /2개/);
  });
  test('날짜 형식이 섞이면 형식 종류를 알려준다', () => {
    const a = A([['판매일'], ['2025-11-01'], ['2025.11.02'], ['2025/11/03']]);
    const i = issue(a, 'date', '판매일');
    assert.ok(i);
    assert.match(i.text, /3가지/);
  });
  test('날짜 형식이 하나면 문제 없이 날짜 열로 본다', () => {
    const a = A([['판매일'], ['2025-11-01'], ['2025-11-02']]);
    assert.equal(issue(a, 'date'), undefined);
    assert.equal(col(a, '판매일').type, 'date');
  });
  test('숫자만 있는 열은 숫자 열로 본다', () => {
    const a = A([['수량'], ['1'], ['2,000'], ['3.5']]);
    assert.equal(col(a, '수량').type, 'number');
  });
  test('20% 이상 빈 열은 알려주고, 통째로 빈 열은 넘어간다', () => {
    const a = A([['a', 'b', 'c'], ['1', '', ''], ['2', 'x', ''], ['3', '', ''], ['4', 'y', '']]);
    assert.ok(issue(a, 'blank', 'b'));
    assert.equal(issue(a, 'blank', 'c'), undefined);
  });
  test('앞뒤 공백 값이 2개 이상이면 알려준다', () => {
    const a = A([['고객'], ['김 '], [' 이'], ['박']]);
    assert.ok(issue(a, 'space', '고객'));
  });
  test('빈 열 이름은 "열N"으로 채운다', () => {
    const a = A([['a', ''], ['1', '2']]);
    assert.equal(a.columns[1].name, '열2');
  });
  test('문제 목록은 최대 8개', () => {
    const header = Array.from({ length: 12 }, (_, i) => `금액${i}`);
    const rows = [header, ...Array.from({ length: 4 }, () => header.map(() => '1,000원'))];
    rows.push(rows[1].slice());
    assert.ok(A(rows).issues.length <= 8);
  });
  test('빈 칸 비율(%)을 계산한다', () => {
    const a = A([['a', 'b'], ['1', ''], ['2', '3']]);
    assert.equal(a.blankRate, 25);
  });
  test('완전히 빈 행은 중복으로 세지 않는다', () => {
    // xlsx에는 서식만 있는 빈 행이 흔하다. CSV는 읽을 때 빈 줄을 버리므로 같은 기준이어야 한다.
    const a = A([['a', 'b'], ['1', '2'], ['', ''], ['', ''], ['3', '4']]);
    assert.equal(a.dup, 0);
  });
});

suite('sheet.js · 개인정보 감지 (열 이름)', () => {
  const kindOf = (h, vals = ['가나다', '라마바']) => col(A([[h], ...vals.map((v) => [v])]), h).pii;
  const cases = [
    ['이름', 'name'], ['성명', 'name'], ['고객명', 'name'], ['주문자', 'name'], ['수령인', 'name'],
    ['결제자', 'name'], ['고객 이름', 'name'], ['입금자명', 'name'], ['받는사람', 'name'], ['예약자', 'name'], ['보호자명', 'name'], ['학생 이름', 'name'],
    ['연락처', 'phone'], ['휴대폰 번호', 'phone'], ['보호자 연락처', 'phone'], ['학부모 연락처', 'phone'],
    ['이메일', 'email'], ['주소', 'addr'], ['배송지 주소', 'addr'], ['계좌번호', 'account'], ['주민등록번호', 'rrn'],
  ];
  for (const [h, k] of cases) test(`'${h}' → ${k}`, () => assert.equal(kindOf(h), k));
  test('상품명·메뉴·금액·주문번호·상품 이름은 개인정보로 보지 않는다', () => {
    for (const h of ['상품명', '메뉴', '금액', '주문번호', '상품 이름', '메뉴 이름']) assert.equal(kindOf(h, ['사과', '배']), null, h);
  });
});

suite('sheet.js · 개인정보 감지 (값 형태)', () => {
  test('열 이름이 없어도 전화번호 값이면 감지', () => {
    const a = A([['열A'], ['010-1234-5678'], ['01098765432'], ['010-1111-2222']]);
    assert.equal(a.columns[0].pii, 'phone');
  });
  test('열 이름이 없어도 이메일 값이면 감지', () => {
    const a = A([['열A'], ['a@b.com'], ['c@d.kr'], ['e@f.net']]);
    assert.equal(a.columns[0].pii, 'email');
  });
  test('주민번호 값 형태 감지', () => {
    const a = A([['열A'], ['900101-1234567'], ['8505052345678']]);
    assert.equal(a.columns[0].pii, 'rrn');
  });
  test('주문번호처럼 0으로 시작하지 않는 긴 숫자는 전화번호로 보지 않는다', () => {
    const a = A([['번호'], ['2024110100012'], ['2024110100013'], ['2024110100014']]);
    assert.equal(a.columns[0].pii, null);
  });
});

suite('sheet.js · 가리기(mask)', () => {
  const m = SH.mask;
  const leftDigits = (s) => (String(s).match(/\d/g) || []).length;
  test('010-1234-5678 → 010-****-5678', () => assert.equal(m('phone', '010-1234-5678'), '010-****-5678'));
  test('01012345678 → 010-****-5678', () => assert.equal(m('phone', '01012345678'), '010-****-5678'));
  test('02-123-4567 → 02-****-4567', () => assert.equal(m('phone', '02-123-4567'), '02-****-4567'));
  test('띄어 쓴 번호(010 1234 5678)도 가운데를 가린다', () => {
    const r = m('phone', '010 1234 5678');
    assert.ok(!r.includes('1234'), r);
  });
  test('국가번호 형식(+82 10-1234-5678)도 가운데를 가린다', () => {
    const r = m('phone', '+82 10-1234-5678');
    assert.ok(!r.includes('1234'), r);
  });
  test('괄호 지역번호(02)123-4567도 가운데를 가린다', () => {
    const r = m('phone', '(02)123-4567');
    assert.ok(!r.includes('123-'), r);
  });
  test('이메일은 첫 글자와 도메인만 남긴다', () => assert.equal(m('email', 'minji@shop.co.kr'), 'm***@shop.co.kr'));
  test('주민번호는 전부 가린다', () => assert.equal(leftDigits(m('rrn', '900101-1234567')), 0));
  test('이름은 첫 글자만 남긴다', () => {
    assert.equal(m('name', '김민지'), '김**');
    assert.equal(m('name', '김민'), '김*');
  });
  test('주소는 시·구까지만 남긴다', () => assert.equal(m('addr', '서울시 강남구 테헤란로 1 101호'), '서울시 강남구 ***'));
  test('계좌번호는 앞 3자리만 남긴다', () => assert.ok(leftDigits(m('account', '110-123-456789')) <= 3));
  test('빈 값은 그대로 둔다', () => assert.equal(m('phone', ''), ''));
});

suite('sheet.js · 공유용 데이터(shareable)에 원본이 남지 않는지', () => {
  const rows = [
    ['주문일', '결제자', '연락처', '이메일', '금액'],
    ['2025-11-01', '김민지', '010-1234-5678', 'minji@a.com', '9,000원'],
    ['2025-11-02', '이서준', '010-2222-3333', 'sj@b.com', '5,000원'],
    ['2025-11-03', '박하늘', '010-4444-5555', 'hn@c.com', '6,500원'],
  ];
  test('미리보기에서 개인정보 열을 가린다', () => {
    const s = SH.shareable(A(rows), 'x.csv');
    const txt = JSON.stringify(s.preview);
    for (const raw of ['1234-5678', 'minji@', '민지']) assert.ok(!txt.includes(raw), raw);
  });
  test('미리보기는 5줄까지만 담는다', () => {
    const many = [rows[0], ...Array.from({ length: 20 }, (_, i) => ['2025-11-01', `고객${i}`, `010-0000-${String(1000 + i)}`, `u${i}@a.com`, '1원'])];
    assert.equal(SH.shareable(A(many), 'x.csv').preview.length, 5);
  });
  test('전화번호 열 형식이 섞여도 진단 문구에 원본 번호가 들어가지 않는다', () => {
    const r = [['연락처', '금액'], ['01012345678', '1'], ['01022223333', '2'], ['01044445555', '3'], ['010-6666-7777', '4']];
    const txt = JSON.stringify(SH.shareable(A(r), 'x.csv'));
    assert.ok(!txt.includes('6666'), txt.slice(0, 400));
  });
  test('계좌번호 열 형식이 섞여도 진단 문구에 원본이 들어가지 않는다', () => {
    const r = [['계좌번호'], ['110123456789'], ['110987654321'], ['3333012345678'], ['110-555-666777']];
    const txt = JSON.stringify(SH.shareable(A(r), 'x.csv'));
    assert.ok(!txt.includes('555'), txt.slice(0, 400));
  });
  test('가리기를 끈 열은 원본을 보여준다 (의뢰인 선택)', () => {
    const a = A(rows);
    a.columns[2].masked = false;
    assert.ok(JSON.stringify(SH.shareable(a, 'x.csv').preview).includes('010-1234-5678'));
  });
  test('열 정보에 가림 여부와 종류가 남는다', () => {
    const s = SH.shareable(A(rows), 'x.csv');
    assert.deepEqual(plain(s.columns).filter((c) => c.masked).map((c) => c.pii), ['name', 'phone', 'email']);
  });
});
