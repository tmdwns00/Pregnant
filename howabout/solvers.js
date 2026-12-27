// 하우어바웃 해결사 모집 랜딩 — 서비스 데이터(data.js)를 그대로 써서 문제 유형·도구·수수료를 보여준다
(() => {
  'use strict';
  const D = window.HA_DATA;
  const KEY = 'howabout.solver-signups';
  // 구글 시트 연결: solvers.html의 <meta name="ha-sheet-endpoint" content="…/exec">에 Apps Script 웹 앱 URL을 넣으면 켜진다
  const ENDPOINT = (document.querySelector('meta[name="ha-sheet-endpoint"]')?.content || '').trim();
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const man = (n) => (n >= 10000 ? (Math.round(n / 1000) / 10).toLocaleString('ko-KR') + '만' : n.toLocaleString('ko-KR')) + '원';
  const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';
  const pct = (r) => Math.round(r * 100) + '%';

  // ▼ 창립 해결사 혜택 — 사업 결정이 필요한 초안. 확정 전에는 draft: true로 두면 "(안)"으로 표시된다.
  // F1 확정 (2026-12-25): 첫 5건 5% + 배지 + 첫 주 우선 공개 + 1:1 제안 피드백
  const FOUNDING = {
    draft: false,
    title: '창립 해결사 혜택',
    items: [
      ['첫 5건 수수료 5%', `기본 ${pct(D.FEE_RATE)} 대신, 베타 시작 후 6개월 안에`],
      ['"창립 해결사" 배지', '제안 목록에 완료 건수·평점과 함께 표시'],
      ['베타 첫 주 문제 먼저 보기', '등록한 유형의 문제를 먼저 알림'],
      ['운영팀 1:1 제안 피드백', '첫 제안 3건까지'],
    ],
    note: '선정된 창립 해결사(베타 첫 그룹)에게 적용돼요.',
  };

  // 문제 유형
  $('#types').innerHTML = D.types.map((t) => `
    <div class="type">
      <span class="big">${t.icon}</span>
      <h3>${esc(t.name)}</h3>
      <p class="muted sm">${esc(t.desc)}</p>
      <p class="quote">"${esc(t.examples[0])}"</p>
      <p class="sm"><b>${man(t.base[0])} ~ ${man(t.base[1])}</b> <span class="muted">예상 범위(가정)</span></p>
    </div>`).join('');

  // 도구
  const toolChip = (t, input) => input
    ? `<label class="chip"><input type="checkbox" name="tools" value="${t.id}"> ${esc(t.name)}</label>`
    : `<span class="chip ${t.easy ? 'easy' : ''}">${esc(t.name)}</span>`;
  $('#tool-chips').innerHTML = D.tools.map((t) => toolChip(t, false)).join('');
  $('#f-tools').innerHTML = D.tools.map((t) => toolChip(t, true)).join('') + '<label class="chip"><input type="checkbox" name="tools" value="etc"> 기타</label>';
  $('#f-types').innerHTML = D.types.map((t) => `<label class="chip"><input type="checkbox" name="types" value="${t.id}"> ${t.icon} ${esc(t.short)}</label>`).join('');
  document.querySelectorAll('.chip input').forEach((i) => i.addEventListener('change', () => i.parentElement.classList.toggle('on', i.checked)));

  // 수익 계산
  document.querySelectorAll('.fee-rate').forEach((e) => { e.textContent = pct(D.FEE_RATE); });
  const sel = $('#c-type'), cnt = $('#c-count'), price = $('#c-price');
  sel.innerHTML = D.types.map((t) => `<option value="${t.id}">${t.icon} ${esc(t.name)}</option>`).join('');
  const setPriceFromType = () => {
    const t = D.types.find((x) => x.id === sel.value);
    price.value = Math.round((t.base[0] + t.base[1]) / 2 / 10000) * 10000;
  };
  const calc = () => {
    const n = +cnt.value, p = +price.value;
    const gross = n * p, fee = gross * D.FEE_RATE;
    $('#c-count-v').textContent = n + '건';
    $('#c-price-v').textContent = man(p);
    $('#c-net').textContent = won(gross - fee);
    $('#c-detail').textContent = `${man(p)} × ${n}건 = ${won(gross)} − 수수료 ${won(fee)}`;
    $('#c-fee').textContent = pct(D.FEE_RATE);
  };
  sel.addEventListener('change', () => { setPriceFromType(); calc(); });
  cnt.addEventListener('input', calc); price.addEventListener('input', calc);
  setPriceFromType(); calc();

  $('#founding').innerHTML = `
    <h3>🌱 ${esc(FOUNDING.title)}${FOUNDING.draft ? ' <span class="badge warn">(안) 확정 전</span>' : ''}</h3>
    <div class="grid3 founding-items">${FOUNDING.items.map(([a, b]) => `<div><b>${esc(a)}</b><p class="muted sm">${esc(b)}</p></div>`).join('')}</div>
    ${FOUNDING.draft ? '<p class="muted sm">사전 등록자 대상 혜택은 오픈 전에 확정해 안내드려요.</p>' : `<p class="muted sm">${esc(FOUNDING.note)}</p>`}`;

  if (ENDPOINT) $('#f-note').textContent = '신청 내용은 하우어바웃 운영팀만 볼 수 있는 시트에 저장돼요.';

  // 개인정보 안내
  $('#privacy-toggle').addEventListener('click', () => { const p = $('#privacy'); p.hidden = !p.hidden; });

  // 유입 경로 (B2): 공유 링크에 붙인 ?from=채널명 을 읽는다. 영문·숫자·-·_ 30자까지만 받고 나머지는 버린다
  const REF = ((p) => (/^[a-z0-9_-]{1,30}$/i.test(p) ? p.toLowerCase() : ''))(new URLSearchParams(location.search).get('from') || '');

  // 신청
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } };
  $('#form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const v = {
      name: f.name.value.trim(), contact: f.contact.value.trim(),
      tools: [...f.querySelectorAll('[name=tools]:checked')].map((i) => i.value),
      types: [...f.querySelectorAll('[name=types]:checked')].map((i) => i.value),
      exp: f.exp.value, hours: f.hours.value, link: f.link.value.trim(), answer: f.answer.value.trim(),
      source: f.source.value, ref: REF,
    };
    const err = (m, el) => { $('#f-err').textContent = m; if (el) el.focus(); return false; };
    if (!v.name) return err('이름 또는 활동명을 적어주세요', f.name);
    const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.contact);
    const isPhone = /^01\d[- ]?\d{3,4}[- ]?\d{4}$/.test(v.contact); // 010 1234 5678처럼 띄어 써도 받는다
    if (!isEmail && !isPhone) return err('이메일 또는 휴대폰 번호를 확인해주세요', f.contact);
    if (!v.tools.length) return err('다룰 수 있는 도구를 하나 이상 골라주세요');
    if (v.link && !/^https?:\/\//.test(v.link)) return err('링크는 http:// 또는 https://로 시작해야 해요', f.link);
    if (!$('#f-age').checked) return err('만 14세 이상만 등록할 수 있어요', $('#f-age')); // D5
    if (!$('#f-agree').checked) return err('개인정보 수집·이용에 동의해주세요', $('#f-agree'));
    $('#f-err').textContent = '';
    const done = () => {
      f.hidden = true;
      $('#done').hidden = false;
      $('#done-msg').textContent = `${v.name}님, 검토 후 7일 안에 ${isEmail ? '이메일' : '문자'}로 선정 결과를 연락드릴게요.${v.answer ? ' 남겨주신 제안도 잘 읽어볼게요.' : ''}`;
      $('#done').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    const keep = (sent) => { const l = load(); l.push({ ...v, at: new Date().toISOString(), sent }); localStorage.setItem(KEY, JSON.stringify(l)); };

    // 구글 시트 연결 전(프로토타입): 이 브라우저에만 저장
    if (!ENDPOINT) {
      const key = (c) => (c.includes('@') ? c.toLowerCase() : c.replace(/\D/g, '')); // Code.gs contactKey_와 같은 기준
      if (load().some((x) => key(x.contact) === key(v.contact))) return err('이미 등록된 연락처예요');
      keep(false); done(); return;
    }

    // 구글 시트로 전송 (Apps Script 웹 앱). text/plain 본문이라 사전 요청(CORS preflight) 없이 보낼 수 있다.
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true; btn.textContent = '보내는 중…';
    fetch(ENDPOINT, { method: 'POST', body: JSON.stringify({ ...v, age14: true, agree: true, website: f.website.value }) })
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) { keep(true); done(); return; }
        err(res.message || '저장하지 못했어요. 잠시 후 다시 시도해 주세요');
      })
      .catch(() => err('네트워크 문제로 보내지 못했어요. 잠시 후 다시 시도해 주세요'))
      .finally(() => { btn.disabled = false; btn.textContent = '사전 등록하기'; });
  });

  // 운영자용: ?admin 으로 열면 이 브라우저에 저장된 신청 목록과 CSV 내보내기
  if (new URLSearchParams(location.search).has('admin')) {
    const nameOf = (id) => (D.tools.find((t) => t.id === id) || D.types.find((t) => t.id === id) || { name: id === 'etc' ? '기타' : id }).name;
    const list = load().map((r) => ({ ...r, tools: r.tools.map(nameOf), types: r.types.map(nameOf) }));
    const box = document.createElement('section');
    box.className = 'wrap section admin';
    const cols = ['at', 'name', 'contact', 'tools', 'types', 'exp', 'hours', 'link', 'answer', 'source', 'ref'];
    box.innerHTML = `<h2>신청 목록 (운영자용) <span class="muted">${list.length}</span></h2>
      <button class="btn sm" id="csv">CSV 내려받기</button>
      <div class="tablewrap"><table class="sheet"><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>
      ${list.map((r) => `<tr>${cols.map((c) => `<td>${esc(Array.isArray(r[c]) ? r[c].join(', ') : r[c])}</td>`).join('')}</tr>`).join('')}</table></div>`;
    document.querySelector('main').prepend(box);
    $('#csv').addEventListener('click', () => {
      // 엑셀에서 열 때 수식으로 실행되지 않도록 = + - @ 로 시작하는 값 앞에 ' 를 붙인다
      const cell = (x) => { let s = String(Array.isArray(x) ? x.join(', ') : x ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
      const csv = '\uFEFF' + [cols.join(','), ...list.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'howabout-solvers.csv';
      a.click();
    });
  }
})();

// 모바일: 신청 폼이 보이면 하단 고정 버튼을 숨긴다
(() => {
  const bar = document.querySelector('.sticky-cta');
  const apply = document.querySelector('#apply');
  if (!('IntersectionObserver' in window) || !bar || !apply) return;
  new IntersectionObserver(([e]) => bar.classList.toggle('hide', e.isIntersecting), { threshold: 0.05 }).observe(apply);
})();
