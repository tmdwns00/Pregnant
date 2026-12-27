// solvers.html / solvers.js — 해결사 모집 랜딩과 사전 등록 폼 (크로미움, 휴대폰 화면 390px 기준)
'use strict';
const { suite, test, before, after, assert } = require('./harness');
const { openBrowser } = require('./browser');
const { read } = require('./load');

async function fill(page, v = {}) {
  const d = { name: '김해결', contact: '010-1234-5678', tools: ['formula'], age: true, agree: true, link: '', ...v };
  await page.fill('#f-name', d.name);
  await page.fill('#f-contact', d.contact);
  for (const t of d.tools) await page.check(`#f-tools input[value="${t}"]`);
  if (d.link) await page.fill('#f-link', d.link);
  if (d.answer) await page.fill('#f-answer', d.answer);
  if (d.age) await page.check('#f-age');
  if (d.agree) await page.check('#f-agree');
}
const submit = async (page) => { await page.click('#form [type=submit]'); await page.waitForTimeout(50); return page.textContent('#f-err'); };

suite('solvers.html · 화면', () => {
  before(async () => { const b = await openBrowser(); return { b }; });
  after(async ({ b }) => b && b.close());

  test('콘솔 오류 없이 열린다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    assert.deepEqual(p.errors, []);
  });
  test('문제 유형 5개와 도구 8개(+기타)가 data.js에서 그려진다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    assert.equal(await p.locator('#types .type').count(), 5);
    assert.equal(await p.locator('#tool-chips .chip').count(), 8);
    assert.equal(await p.locator('#f-tools input').count(), 9);
  });
  test('수익 계산기: 합치기 기본값 25만 원 × 4건 → 90만 원', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    assert.equal(await p.textContent('#c-net'), '900,000원');
  });
  test('수익 계산기: 건수를 바꾸면 다시 계산한다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    await p.fill('#c-count', '10');
    await p.dispatchEvent('#c-count', 'input');
    assert.equal(await p.textContent('#c-net'), '2,250,000원');
  });
  test('확정된 창립 혜택 4개가 보이고 "(안)" 표시는 없다 (F1)', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    const t = await p.textContent('#founding');
    assert.doesNotMatch(t, /\(안\) 확정 전/);
    for (const k of ['첫 5건 수수료 5%', '창립 해결사', '첫 주', '1:1 제안 피드백']) assert.ok(t.includes(k), k);
  });
  test('개인정보 "내용 보기"를 누르면 수집 항목·목적·보유 기간이 보인다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    await p.click('#privacy-toggle');
    const t = await p.textContent('#privacy');
    for (const k of ['수집 항목', '이용 목적', '보유 기간']) assert.ok(t.includes(k), k);
    assert.equal(await p.isChecked('#f-agree'), false, '내용 보기를 눌렀는데 동의가 체크되면 안 된다');
  });
  test('휴대폰 화면(360px)에서 가로 스크롤이 생기지 않는다', async ({ b }) => {
    const p = await b.page({ viewport: { width: 360, height: 780 } }); await p.goto(b.base + '/solvers.html');
    const w = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(w[0] <= w[1], `scrollWidth ${w[0]} > ${w[1]}`);
  });
  test('신청 폼이 보이면 하단 고정 버튼을 숨긴다', async ({ b }) => {
    const p = await b.page(); await p.goto(b.base + '/solvers.html');
    await p.locator('#apply').scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    assert.ok(await p.evaluate(() => document.querySelector('.sticky-cta').classList.contains('hide')));
  });
});

suite('solvers.html · 사전 등록 (브라우저 저장 모드)', () => {
  before(async () => { const b = await openBrowser(); return { b }; });
  after(async ({ b }) => b && b.close());
  const fresh = async (b) => { const p = await b.page(); await p.goto(b.base + '/solvers.html'); return p; };

  test('이름이 없으면 막는다', async ({ b }) => { const p = await fresh(b); await fill(p, { name: '' }); assert.match(await submit(p), /이름/); });
  test('연락처 형식이 틀리면 막는다', async ({ b }) => { const p = await fresh(b); await fill(p, { contact: '1234' }); assert.match(await submit(p), /연락처|이메일/); });
  test('도구를 안 고르면 막는다', async ({ b }) => { const p = await fresh(b); await fill(p, { tools: [] }); assert.match(await submit(p), /도구/); });
  test('링크가 http로 시작하지 않으면 막는다', async ({ b }) => { const p = await fresh(b); await fill(p, { link: 'blog.naver.com/me' }); assert.match(await submit(p), /링크/); });
  test('만 14세 확인을 안 하면 막는다 (D5)', async ({ b }) => { const p = await fresh(b); await fill(p, { age: false }); assert.match(await submit(p), /만 14세/); });
  test('동의하지 않으면 막는다', async ({ b }) => { const p = await fresh(b); await fill(p, { agree: false }); assert.match(await submit(p), /동의/); });
  test('올바르게 내면 완료 화면과 연락 방법(문자)을 보여준다', async ({ b }) => {
    const p = await fresh(b); await fill(p); await submit(p);
    assert.ok(await p.isVisible('#done'));
    assert.match(await p.textContent('#done-msg'), /김해결님.*문자/);
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('howabout.solver-signups')));
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].tools, ['formula']);
  });
  test('같은 번호를 하이픈 없이 다시 내면 중복으로 막는다', async ({ b }) => {
    const p = await fresh(b); await fill(p); await submit(p);
    await p.reload(); await fill(p, { contact: '01012345678' });
    assert.match(await submit(p), /이미 등록/);
  });
  test('같은 이메일을 대소문자만 바꿔 내면 중복으로 막는다 (서버와 같은 기준)', async ({ b }) => {
    const p = await fresh(b); await fill(p, { contact: 'Me@Example.com' }); await submit(p);
    await p.reload(); await fill(p, { contact: 'me@example.com' });
    assert.match(await submit(p), /이미 등록/);
  });
  test('띄어 쓴 휴대폰 번호(010 1234 5678)도 받는다', async ({ b }) => {
    const p = await fresh(b); await fill(p, { contact: '010 1234 5678' }); await submit(p);
    assert.ok(await p.isVisible('#done'), await p.textContent('#f-err'));
  });
  test('완료 화면의 "해결사 화면 미리 써보기"는 해결사 화면으로 연다', async ({ b }) => {
    const p = await fresh(b); await fill(p); await submit(p);
    await p.click('#done a');
    await p.waitForSelector('.seg-btn.on');
    assert.equal(await p.textContent('.seg-btn.on'), '해결사');
  });
  test('운영자 CSV는 수식으로 실행될 값 앞에 \'를 붙인다', async ({ b }) => {
    const p = await fresh(b); await fill(p, { name: '=HYPERLINK("http://x")', answer: '+1+1' }); await submit(p);
    await p.goto(b.base + '/solvers.html?admin');
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#csv')]);
    const csv = require('node:fs').readFileSync(await dl.path(), 'utf8');
    assert.ok(csv.includes('"\'=HYPERLINK'), csv);
    assert.ok(csv.includes('"\'+1+1"'), csv);
  });
});

suite('solvers.html · 사전 등록 (구글 시트 연결 모드)', () => {
  const ENDPOINT = 'https://script.google.com/macros/s/TEST/exec';
  before(async () => {
    const b = await openBrowser();
    const html = read('solvers.html').replace('<meta name="ha-sheet-endpoint" content="">', `<meta name="ha-sheet-endpoint" content="${ENDPOINT}">`);
    const open = async (reply, qs = '') => {
      const p = await b.page();
      p.sent = [];
      await p.route('**/solvers.html*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
      await p.route(ENDPOINT, async (r) => {
        p.sent.push(JSON.parse(r.request().postData()));
        if (reply === 'abort') return r.abort();
        await new Promise((res) => setTimeout(res, 150));
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify(reply), headers: { 'access-control-allow-origin': '*' } });
      });
      await p.goto(b.base + '/solvers.html' + qs);
      return p;
    };
    return { b, open };
  });
  after(async ({ b }) => b && b.close());

  test('시트 연결 안내 문구로 바뀐다', async ({ open }) => {
    const p = await open({ ok: true });
    assert.match(await p.textContent('#f-note'), /운영팀만 볼 수 있는 시트/);
  });
  test('보내는 값: 도구 id, agree:true, 숨은 칸 website', async ({ open }) => {
    const p = await open({ ok: true }); await fill(p, { tools: ['pq', 'gas'] }); await submit(p);
    await p.waitForSelector('#done:not([hidden])');
    assert.equal(p.sent.length, 1);
    assert.deepEqual(p.sent[0].tools, ['pq', 'gas']);
    assert.equal(p.sent[0].agree, true);
    assert.equal(p.sent[0].age14, true);
    assert.equal(p.sent[0].website, '');
    assert.equal(p.sent[0].source, '');
    assert.equal(p.sent[0].ref, '');
  });
  test('유입 경로: 고른 "알게 된 경로"와 링크의 ?from= 값을 함께 보낸다 (B2)', async ({ open }) => {
    const p = await open({ ok: true }, '?from=Cafe-Excel_01'); await fill(p);
    await p.selectOption('#f-source', '커뮤니티·카페'); await submit(p);
    await p.waitForSelector('#done:not([hidden])');
    assert.equal(p.sent[0].source, '커뮤니티·카페');
    assert.equal(p.sent[0].ref, 'cafe-excel_01');
  });
  test('유입 경로: 형식이 다른 ?from= 값은 버린다', async ({ open }) => {
    const p = await open({ ok: true }, '?from=' + encodeURIComponent('<script>x')); await fill(p); await submit(p);
    await p.waitForSelector('#done:not([hidden])');
    assert.equal(p.sent[0].ref, '');
  });
  test('보내는 동안 버튼을 막아 두 번 제출되지 않는다', async ({ open }) => {
    const p = await open({ ok: true }); await fill(p);
    await p.click('#form [type=submit]');
    assert.equal(await p.isDisabled('#form [type=submit]'), true);
    await p.waitForSelector('#done:not([hidden])');
    assert.equal(p.sent.length, 1);
  });
  test('서버가 거절하면 서버 메시지를 보여주고 버튼을 되살린다', async ({ open }) => {
    const p = await open({ ok: false, error: 'duplicate', message: '이미 등록된 연락처예요' }); await fill(p);
    await p.click('#form [type=submit]');
    await p.waitForFunction(() => document.querySelector('#f-err').textContent);
    assert.equal(await p.textContent('#f-err'), '이미 등록된 연락처예요');
    await p.waitForFunction(() => !document.querySelector('#form [type=submit]').disabled);
    assert.equal(await p.textContent('#form [type=submit]'), '사전 등록하기');
  });
  test('네트워크가 끊기면 다시 시도 안내', async ({ open }) => {
    const p = await open('abort'); await fill(p);
    await p.click('#form [type=submit]');
    await p.waitForFunction(() => document.querySelector('#f-err').textContent);
    assert.match(await p.textContent('#f-err'), /네트워크/);
  });
});
