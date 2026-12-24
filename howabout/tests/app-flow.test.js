// index.html / app.js — 의뢰인 문제 등록 흐름 (크로미움, 휴대폰 화면 390px)
'use strict';
const { suite, test, before, after, assert } = require('./harness');
const { openBrowser } = require('./browser');

const CSV = [
  '판매일,메뉴,금액,결제자,연락처,이메일',
  '2025-11-01,아메리카노,"9,000원",김민지,010-1234-5678,minji@a.com',
  '2025.11.01,라떼,"5,000원",이서준,010-2222-3333,sj@b.com',
  '2025-11-02,케이크,"6,500원",박하늘,010-4444-5555,hn@c.com',
  '2025-11-02,케이크,"6,500원",박하늘,010-4444-5555,hn@c.com',
].join('\n');
const RAW = ['김민지', '1234-5678', 'minji@', '2222-3333', '이서준'];

const toastText = (p) => p.waitForTimeout(80).then(() => p.textContent('#toast'));
const next = (p) => p.click('#next');
async function start(b) {
  const p = await b.page();
  await p.goto(b.base + '/index.html#/new');
  return p;
}
async function toFileStep(p) {
  await p.click('[data-type="merge"]');
  await p.fill('#symptom', '매달 지점 3곳 매출 파일을 손으로 합치는 데 하루가 걸려요. 열 순서도 달라요.');
  await next(p);
}
const upload = (p, name = 'sales.csv', body = CSV) => p.setInputFiles('#file', { name, mimeType: 'text/csv', buffer: Buffer.from(body) });

suite('app.js · 문제 올리기', () => {
  before(async () => ({ b: await openBrowser() }));
  after(async ({ b }) => b && b.close());

  test('첫 화면이 콘솔 오류 없이 열린다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/index.html');
    assert.ok(await p.isVisible('text=문제 올리기'));
    assert.deepEqual(p.errors, []);
  });
  test('유형을 고르지 않으면 다음으로 못 간다', async ({ b }) => {
    const p = await start(b); await next(p);
    assert.match(await toastText(p), /유형/);
  });
  test('상황을 10자 미만으로 쓰면 다음으로 못 간다', async ({ b }) => {
    const p = await start(b); await p.click('[data-type="merge"]'); await p.fill('#symptom', '합치기');
    await next(p);
    assert.match(await toastText(p), /조금 더/);
  });
  test('파일을 올리면 진단 결과와 가린 미리보기를 보여준다', async ({ b }) => {
    const p = await start(b); await toFileStep(p); await upload(p);
    await p.waitForSelector('#sheet-out .issues');
    const t = await p.textContent('#sheet-out');
    assert.match(t, /완전히 같은 행이 1개/);
    assert.match(t, /'금액' 열이/);
    assert.match(t, /날짜 형식이 2가지/);
    for (const r of RAW) assert.ok(!t.includes(r), `미리보기에 원본 "${r}"`);
  });
  test('브라우저 저장소에 원본 개인정보가 남지 않는다', async ({ b }) => {
    const p = await start(b); await toFileStep(p); await upload(p);
    await p.waitForSelector('#sheet-out .issues');
    const all = await p.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('\n'));
    for (const r of RAW) assert.ok(!all.includes(r), `localStorage에 원본 "${r}"`);
  });
  test('열 이름을 눌러 가리기를 끄고 다시 켤 수 있다', async ({ b }) => {
    const p = await start(b); await toFileStep(p); await upload(p);
    await p.waitForSelector('[data-mask]');
    const phoneBtn = p.locator('[data-mask="4"]');
    await phoneBtn.click();
    assert.ok((await p.textContent('#sheet-out table')).includes('010-1234-5678'));
    await p.locator('[data-mask="4"]').click();
    assert.ok(!(await p.textContent('#sheet-out table')).includes('010-1234-5678'));
  });
  test('.xls 파일은 다시 저장하라는 안내가 보인다', async ({ b }) => {
    const p = await start(b); await toFileStep(p); await upload(p, 'old.xls', 'x');
    await p.waitForSelector('#sheet-out .error');
    assert.match(await p.textContent('#sheet-out'), /\.xlsx로 다시 저장/);
  });
  test('완료 기준이 없으면 예산 단계로 못 간다', async ({ b }) => {
    const p = await start(b); await toFileStep(p);
    await next(p); await next(p); await next(p); // 파일 없이 → 질문 → 방향 → 목표
    await p.fill('[data-ci="0"]', ''); await p.fill('[data-ci="1"]', '');
    await next(p);
    assert.match(await toastText(p), /완료 기준/);
  });
  test('예산 최소가 최대보다 크면 막는다', async ({ b }) => {
    const p = await start(b); await toFileStep(p);
    await next(p); await next(p); await next(p);
    await p.fill('[data-ci="0"]', '합계가 원본과 같다'); await next(p);
    await p.fill('#bmin', '500000'); await p.fill('#bmax', '100000');
    await p.click('[data-dl="1주 안"]');
    await next(p);
    assert.match(await toastText(p), /예산/);
  });
  test('끝까지 채우면 문제가 올라가고 상세 화면으로 간다', async ({ b }) => {
    const p = await start(b); await toFileStep(p); await upload(p);
    await p.waitForSelector('#sheet-out .issues');
    await next(p); // 질문
    for (const q of ['tool', 'size', 'freq', 'users', 'files', 'same']) await p.locator(`button[data-q="${q}"]`).first().click();
    await next(p); // 방향
    await p.locator('[data-like]').first().click();
    await next(p); // 목표
    await p.fill('#goal', '버튼 한 번이면 지점 합계가 나왔으면 좋겠어요');
    await p.locator('[data-hint]').nth(0).click();
    await p.locator('[data-hint]').nth(1).click();
    await next(p); // 예산
    await p.click('[data-dl="2주 안"]');
    await next(p); // 확인
    assert.match(await p.textContent('#view'), /명확도 100%/);
    await next(p);
    await p.waitForFunction(() => location.hash.startsWith('#/p/') && document.querySelector('#view h1') && !/문제 카드 확인/.test(document.querySelector('#view h1').textContent));
    assert.match(await p.textContent('#view h1'), /매달 지점 3곳/);
    assert.deepEqual(p.errors, []);
  });
  test('모든 단계가 휴대폰 화면(360px)에서 가로로 넘치지 않는다', async ({ b }) => {
    const p = await b.page({ viewport: { width: 360, height: 780 } });
    await p.goto(b.base + '/index.html#/new');
    await toFileStep(p); await upload(p);
    await p.waitForSelector('#sheet-out .issues');
    const over = [];
    for (let i = 1; i <= 6; i++) {
      const w = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      if (w[0] > w[1]) over.push(`${i + 1}단계 ${w[0]}px`);
      if (i === 4) await p.fill('[data-ci="0"]', '합계가 원본과 같다');
      if (i === 5) await p.click('[data-dl="2주 안"]');
      if (i < 6) await next(p);
    }
    assert.deepEqual(over, []);
  });
  test('해결사로 바꾸면 해결사 화면과 사전 등록 링크가 보인다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/index.html');
    await p.click('[data-role="solver"]');
    assert.ok(await p.isVisible('a[href="solvers.html"]'));
  });
});
