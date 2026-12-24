// sheet.js — .xlsx 읽기 (DOMParser·DecompressionStream이 필요해 크로미움에서 실행)
'use strict';
const { suite, test, before, after, assert } = require('./harness');
const { openBrowser, makeXlsx } = require('./browser');

const readIn = (page, buf, name = 'a.xlsx') => page.evaluate(async ([bytes, name]) => {
  const f = new File([new Uint8Array(bytes)], name);
  try {
    const r = await window.HA_SHEET.read(f);
    return { ...r, a: window.HA_SHEET.analyze(r.rows, r.totalRows) };
  } catch (e) { return { error: e.message }; }
}, [[...buf], name]);

suite('sheet.js · xlsx 읽기 (브라우저)', () => {
  before(async () => {
    const b = await openBrowser();
    const page = await b.page();
    await page.goto(b.base + '/index.html');
    return { b, page };
  });
  after(async ({ b }) => b && b.close());

  test('글자·숫자 칸과 시트 이름을 읽는다', async ({ page }) => {
    const r = await readIn(page, makeXlsx([['메뉴', '금액'], ['라떼', 5000], ['케이크', 6500]]));
    assert.equal(r.error, undefined);
    assert.deepEqual(r.sheetNames, ['매출']);
    assert.deepEqual(r.rows, [['메뉴', '금액'], ['라떼', '5000'], ['케이크', '6500']]);
    assert.equal(r.a.columns[1].type, 'number');
  });
  test('개인정보 열을 xlsx에서도 감지한다', async ({ page }) => {
    const r = await readIn(page, makeXlsx([['고객명', '연락처'], ['김민지', '010-1234-5678'], ['이서준', '010-2222-3333']]));
    assert.deepEqual(r.a.columns.map((c) => c.pii), ['name', 'phone']);
  });
  test('서식만 있는 빈 행을 중복 행으로 세지 않는다', async ({ page }) => {
    const r = await readIn(page, makeXlsx([['메뉴', '금액'], ['라떼', 5000], ['케이크', 6500]], { emptyRows: [3, 4, 5] }));
    assert.equal(r.a.dup, 0, JSON.stringify(r.a.issues));
  });
  test('서식만 있는 빈 행은 빈 칸 비율에도 넣지 않는다', async ({ page }) => {
    const r = await readIn(page, makeXlsx([['메뉴', '금액'], ['라떼', 5000], ['케이크', 6500]], { emptyRows: [3, 4, 5] }));
    assert.equal(r.a.blankRate, 0);
  });
  test('깨진 파일은 읽을 수 없다는 안내를 준다', async ({ page }) => {
    const r = await readIn(page, Buffer.from('이건 엑셀이 아님'));
    assert.match(r.error, /엑셀 파일 구조/);
  });
});
