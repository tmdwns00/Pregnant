(() => {
  'use strict';
  const D = window.HA_DATA;
  const KEY = 'howabout.v1';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';
  const man = (n) => (n >= 10000 ? (Math.round(n / 1000) / 10).toLocaleString('ko-KR') + '만' : n.toLocaleString('ko-KR')) + '원';
  const ago = (iso) => {
    const m = Math.max(1, Math.round((Date.now() - new Date(iso)) / 60000));
    if (m < 60) return m + '분 전';
    if (m < 1440) return Math.round(m / 60) + '시간 전';
    return Math.round(m / 1440) + '일 전';
  };
  const uid = (p) => p + Math.random().toString(36).slice(2, 8);
  const cat = (id) => D.categories.find((c) => c.id === id);
  const user = (id) => D.users[id] || { name: '알 수 없음' };

  // ---------- 저장 ----------
  let S = load();
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.problems) return s;
    } catch (e) { /* 새로 시작 */ }
    return { role: 'requester', ...D.seed(), draft: null };
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(S)); }

  const view = $('#view');
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ---------- 계산 ----------
  // 질문 답에 따라 비슷한 문제의 거래 범위를 추정 (프로토타입용 가정치)
  function estimate(p) {
    const c = cat(p.category);
    let k = 1;
    c.questions.forEach((q) => {
      const a = p.answers?.[q.id];
      if (q.weight && q.weight[a]) k *= q.weight[a];
      if (q.weightPer && Array.isArray(a)) k *= 1 + q.weightPer * Math.max(0, a.length - 1);
    });
    const r = (n) => Math.round((n * k) / 10000) * 10000;
    return [r(c.base[0]), r(c.base[1])];
  }

  // 문제 명확도: 해결사가 바로 제안할 수 있을 만큼 정리됐는지
  function clarity(p) {
    const c = cat(p.category);
    const checks = [
      [(p.symptom || '').trim().length >= 30, '지금 겪는 상황을 30자 이상 적기'],
      [c ? c.questions.every((q) => q.type === 'text' && /선택/.test(q.q) || hasAnswer(p.answers?.[q.id])) : false, '상황 질문에 모두 답하기'],
      [(p.goal || '').trim().length >= 10, '해결되면 어떤 모습인지 적기'],
      [(p.criteria || []).filter(Boolean).length >= 2, '완료 기준 2개 이상'],
      [Array.isArray(p.budget) && p.budget[1] > 0, '예산 범위 정하기'],
      [!!p.deadline, '기한 정하기'],
    ];
    const done = checks.filter((x) => x[0]).length;
    return { score: Math.round((done / checks.length) * 100), missing: checks.filter((x) => !x[0]).map((x) => x[1]) };
  }
  const hasAnswer = (a) => (Array.isArray(a) ? a.length > 0 : !!(a && String(a).trim()));

  const STATUS = {
    open: ['제안 받는 중', 'mint'],
    escrow: ['진행 중 (대금 예치됨)', 'blue'],
    delivered: ['완료 확인 대기', 'warn'],
    done: ['해결 완료', 'gray'],
  };
  const badge = (s) => `<span class="badge ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
  const dealOf = (pid) => S.deals.find((d) => d.problemId === pid);
  const proposalsOf = (pid) => S.proposals.filter((x) => x.problemId === pid);

  // ---------- 라우터 ----------
  const routes = {
    '': feed,
    new: wizard,
    p: detail,
    propose: propose,
    mine: mine,
    about: about,
  };
  function render() {
    const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
    const fn = routes[name] || feed;
    $('#role').innerHTML = `
      <button class="seg-btn ${S.role === 'requester' ? 'on' : ''}" data-role="requester">의뢰인</button>
      <button class="seg-btn ${S.role === 'solver' ? 'on' : ''}" data-role="solver">해결사</button>`;
    $$('#tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (name || 'feed')));
    $('#app').classList.toggle('no-tab', name === 'new' || name === 'propose');
    view.innerHTML = '';
    fn(id);
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);
  document.addEventListener('click', (e) => {
    const r = e.target.closest('[data-role]');
    if (r) { S.role = r.dataset.role; save(); render(); toast(S.role === 'solver' ? '해결사로 보고 있어요' : '의뢰인으로 보고 있어요'); }
  });

  // ---------- 피드 ----------
  let feedFilter = 'all';
  function feed() {
    const solver = S.role === 'solver';
    const list = S.problems
      .filter((p) => (feedFilter === 'all' || p.category === feedFilter))
      .filter((p) => (solver ? p.status === 'open' : true))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    view.innerHTML = `
      ${solver ? `
        <div class="hero solver">
          <h1>이런 문제를 풀 수 있나요?</h1>
          <p>가격 경쟁이 아니라 <b>"이렇게 해보면 어때요?"</b> 해결 방법으로 제안하세요.</p>
        </div>` : `
        <div class="hero">
          <h1>어떤 문제가 있나요?</h1>
          <p>서비스를 고르지 말고, 겪고 있는 문제를 적어주세요.<br>해결사들이 <b>"이렇게 해보면 어때요?"</b>로 답합니다.</p>
          <a class="btn block" href="#/new">문제 올리기</a>
        </div>`}
      <div class="chips scroll">
        <button class="chip ${feedFilter === 'all' ? 'on' : ''}" data-f="all">전체</button>
        ${D.categories.map((c) => `<button class="chip ${feedFilter === c.id ? 'on' : ''}" data-f="${c.id}">${c.icon} ${c.name}</button>`).join('')}
      </div>
      <h2 class="sec">${solver ? '제안을 기다리는 문제' : '지금 올라온 문제'} <span class="muted">${list.length}</span></h2>
      ${list.map(problemCard).join('') || '<p class="muted empty">아직 문제가 없어요.</p>'}`;
    $$('[data-f]', view).forEach((b) => b.addEventListener('click', () => { feedFilter = b.dataset.f; feed(); }));
  }

  function problemCard(p) {
    const c = cat(p.category);
    const n = proposalsOf(p.id).length;
    const mineTag = p.ownerId === 'me' ? '<span class="badge accent">내 문제</span>' : '';
    return `
      <a class="card link" href="#/p/${p.id}">
        <div class="row between small muted"><span>${c.icon} ${c.name}</span><span>${ago(p.createdAt)}</span></div>
        <h3>${esc(p.title)}</h3>
        <p class="clamp muted">${esc(p.symptom)}</p>
        <div class="row wrap gap">
          ${badge(p.status)} ${mineTag}
          <span class="small muted">예산 ${man(p.budget[0])}~${man(p.budget[1])}</span>
          <span class="small muted">· 제안 ${n}</span>
        </div>
      </a>`;
  }

  // ---------- 문제 등록 마법사 ----------
  const STEPS = ['상황', '질문', '목표', '예산', '확인'];
  function wizard() {
    if (!S.draft) S.draft = { step: 0, category: '', symptom: '', title: '', answers: {}, goal: '', criteria: ['', ''], budget: null, deadline: '' };
    const f = S.draft;
    const c = cat(f.category);
    const head = `
      <div class="row between"><a href="#/" class="muted small" id="wz-close">✕ 닫기</a><span class="muted small">${f.step + 1} / ${STEPS.length}</span></div>
      <div class="steps">${STEPS.map((s, i) => `<span class="${i <= f.step ? 'on' : ''}">${s}</span>`).join('')}</div>`;
    let body = '';

    if (f.step === 0) {
      body = `
        <h1>무엇이 불편한가요?</h1>
        <p class="muted">원인이나 해결 방법은 몰라도 괜찮아요. 겪고 있는 상황만 적어주세요.</p>
        <label>분야</label>
        <div class="grid2">${D.categories.map((x) => `<button class="pick ${f.category === x.id ? 'on' : ''}" data-cat="${x.id}"><span class="big">${x.icon}</span>${x.name}</button>`).join('')}</div>
        <label for="symptom">지금 상황</label>
        <textarea id="symptom" placeholder="${esc(c ? c.examples[0] : '예: 매일 아침 1시간씩 주문을 손으로 옮겨 적어요')}">${esc(f.symptom)}</textarea>
        <p class="small muted" id="sym-count"></p>
        ${c ? `<p class="small muted">다른 예: ${c.examples.map(esc).join(' / ')}</p>` : ''}`;
    }
    if (f.step === 1) {
      body = `
        <h1>몇 가지만 물어볼게요</h1>
        <p class="muted">해결사가 처음에 꼭 묻는 질문이에요. 미리 답하면 제안이 더 정확해져요.</p>
        ${c.questions.map((q) => {
          const a = f.answers[q.id];
          if (q.type === 'text') return `<label>${esc(q.q)}</label><input data-q="${q.id}" value="${esc(a || '')}" placeholder="${esc(q.placeholder || '')}">`;
          const multi = q.type === 'multi';
          return `<label>${esc(q.q)}</label><div class="chips">${q.options.map((o) => {
            const on = multi ? (a || []).includes(o) : a === o;
            return `<button class="chip ${on ? 'on' : ''}" data-q="${q.id}" data-o="${esc(o)}" data-multi="${multi ? 1 : ''}">${esc(o)}</button>`;
          }).join('')}</div>`;
        }).join('')}`;
    }
    if (f.step === 2) {
      const hints = D.criteriaHints[f.category] || [];
      body = `
        <h1>해결되면 어떤 모습인가요?</h1>
        <label for="goal">해결된 모습</label>
        <textarea id="goal" class="short" placeholder="예: 아침에 시트를 열면 포장 목록이 이미 정리되어 있으면 좋겠어요">${esc(f.goal)}</textarea>
        <label>완료 기준 <span class="small">— 정산 전에 하나씩 확인해요</span></label>
        <div id="crit">${f.criteria.map((v, i) => `<div class="row gap mb"><input data-ci="${i}" value="${esc(v)}" placeholder="확인할 수 있는 한 문장"><button class="small line" data-cdel="${i}" aria-label="삭제">✕</button></div>`).join('')}</div>
        <button class="small ghost" id="cadd">+ 기준 추가</button>
        <p class="small muted mt">추천 기준 (누르면 추가)</p>
        <div class="chips">${hints.map((h) => `<button class="chip" data-hint="${esc(h)}">+ ${esc(h)}</button>`).join('')}</div>`;
    }
    if (f.step === 3) {
      const est = estimate(f);
      if (!f.budget) f.budget = est.slice();
      body = `
        <h1>예산과 기한</h1>
        <div class="card soft">
          <p class="small muted">답변으로 추정한 비슷한 문제의 거래 범위</p>
          <p class="big-num">${man(est[0])} ~ ${man(est[1])}</p>
          <p class="small muted">프로토타입 가정치예요. 실제 서비스에서는 성사된 거래 데이터로 계산합니다.</p>
        </div>
        <label>내 예산 범위</label>
        <div class="row gap"><input type="number" id="bmin" step="10000" min="0" value="${f.budget[0]}"><span>~</span><input type="number" id="bmax" step="10000" min="0" value="${f.budget[1]}"></div>
        <p class="small muted" id="bwarn"></p>
        <label>기한</label>
        <div class="chips">${['1주 안', '2주 안', '한 달 안', '여유 있어요'].map((o) => `<button class="chip ${f.deadline === o ? 'on' : ''}" data-dl="${o}">${o}</button>`).join('')}</div>`;
    }
    if (f.step === 4) {
      if (!f.title) {
        const first = (f.symptom.split(/[.\n!?]/)[0] || '').trim();
        f.title = first.length <= 40 ? first : first.slice(0, 40).replace(/\s+\S*$/, '') + '…';
      }
      const cl = clarity(f);
      body = `
        <h1>문제 카드 확인</h1>
        <label for="title">제목</label>
        <input id="title" value="${esc(f.title)}" maxlength="50">
        <div class="meter mt"><div style="width:${cl.score}%"></div></div>
        <p class="small"><b>명확도 ${cl.score}%</b> ${cl.score === 100 ? '— 해결사가 바로 제안할 수 있어요' : '— 더 채우면 제안이 정확해져요'}</p>
        ${cl.missing.length ? `<ul class="small muted">${cl.missing.map((m) => `<li>${m}</li>`).join('')}</ul>` : ''}
        ${problemBody({ ...f })}`;
    }

    const isLast = f.step === STEPS.length - 1;
    view.innerHTML = `${head}${body}
      <div class="footer-bar row gap">
        ${f.step > 0 ? '<button class="ghost" id="prev">이전</button>' : ''}
        <button class="grow" id="next">${isLast ? '문제 올리기' : '다음'}</button>
      </div>`;
    bindWizard(f, c);
  }

  function bindWizard(f, c) {
    const persist = () => save();
    $('#wz-close').addEventListener('click', () => toast('작성 중인 내용은 저장돼 있어요'));
    $$('[data-cat]', view).forEach((b) => b.addEventListener('click', () => {
      if (f.category !== b.dataset.cat) { f.category = b.dataset.cat; f.answers = {}; f.budget = null; f.criteria = ['', '']; }
      persist(); wizard();
    }));
    const sym = $('#symptom');
    if (sym) {
      const cnt = () => { $('#sym-count').textContent = `${sym.value.trim().length}자 · 30자 이상이면 좋아요`; };
      sym.addEventListener('input', () => { f.symptom = sym.value; persist(); cnt(); });
      cnt();
    }
    $$('button[data-q]', view).forEach((b) => b.addEventListener('click', () => {
      const q = b.dataset.q, o = b.dataset.o;
      if (b.dataset.multi) {
        const arr = f.answers[q] || [];
        f.answers[q] = arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o];
      } else f.answers[q] = o;
      f.budget = null; persist(); wizard();
    }));
    $$('input[data-q]', view).forEach((i) => i.addEventListener('input', () => { f.answers[i.dataset.q] = i.value; persist(); }));
    const goal = $('#goal');
    if (goal) goal.addEventListener('input', () => { f.goal = goal.value; persist(); });
    $$('[data-ci]', view).forEach((i) => i.addEventListener('input', () => { f.criteria[+i.dataset.ci] = i.value; persist(); }));
    $$('[data-cdel]', view).forEach((b) => b.addEventListener('click', () => { f.criteria.splice(+b.dataset.cdel, 1); persist(); wizard(); }));
    const cadd = $('#cadd');
    if (cadd) cadd.addEventListener('click', () => { f.criteria.push(''); persist(); wizard(); });
    $$('[data-hint]', view).forEach((b) => b.addEventListener('click', () => {
      const h = b.dataset.hint;
      if (f.criteria.includes(h)) return toast('이미 추가했어요');
      const empty = f.criteria.findIndex((x) => !x.trim());
      if (empty >= 0) f.criteria[empty] = h; else f.criteria.push(h);
      persist(); wizard();
    }));
    const bmin = $('#bmin'), bmax = $('#bmax');
    if (bmin) {
      const chk = () => {
        f.budget = [+bmin.value || 0, +bmax.value || 0]; persist();
        const est = estimate(f);
        $('#bwarn').textContent = f.budget[1] < est[0] * 0.7 ? '추정 범위보다 많이 낮아요. 제안이 적게 올 수 있어요.' : f.budget[0] > f.budget[1] ? '최소가 최대보다 커요.' : '';
      };
      bmin.addEventListener('input', chk); bmax.addEventListener('input', chk); chk();
    }
    $$('[data-dl]', view).forEach((b) => b.addEventListener('click', () => { f.deadline = b.dataset.dl; persist(); wizard(); }));
    const title = $('#title');
    if (title) title.addEventListener('input', () => { f.title = title.value; persist(); });

    const prev = $('#prev');
    if (prev) prev.addEventListener('click', () => { f.step--; persist(); wizard(); });
    $('#next').addEventListener('click', () => {
      if (f.step === 0 && !f.category) return toast('분야를 골라주세요');
      if (f.step === 0 && f.symptom.trim().length < 10) return toast('상황을 조금 더 적어주세요');
      if (f.step === 2 && f.criteria.filter((x) => x.trim()).length < 1) return toast('완료 기준을 하나 이상 적어주세요');
      if (f.step === 3 && (!f.budget[1] || f.budget[0] > f.budget[1])) return toast('예산 범위를 확인해주세요');
      if (f.step === 3 && !f.deadline) return toast('기한을 골라주세요');
      if (f.step < STEPS.length - 1) { f.step++; persist(); return wizard(); }
      if (!f.title.trim()) return toast('제목을 적어주세요');
      const p = {
        id: uid('p'), ownerId: 'me', category: f.category, createdAt: new Date().toISOString(), status: 'open',
        title: f.title.trim(), symptom: f.symptom.trim(), answers: f.answers, goal: f.goal.trim(),
        criteria: f.criteria.map((x) => x.trim()).filter(Boolean), budget: f.budget, deadline: f.deadline, qa: [],
      };
      S.problems.push(p); S.draft = null; S.role = 'requester'; save();
      toast('문제를 올렸어요. 제안이 오면 알려드릴게요');
      location.hash = '#/p/' + p.id;
    });
  }

  function problemBody(p) {
    const c = cat(p.category);
    const qa = c.questions.filter((q) => hasAnswer(p.answers?.[q.id])).map((q) => {
      const a = p.answers[q.id];
      return `<div class="kv"><span>${esc(q.q.replace(/\s*\(.*\)$/, ''))}</span><b>${esc(Array.isArray(a) ? a.join(', ') : a)}</b></div>`;
    }).join('');
    return `
      <div class="card">
        <p class="small muted">${c.icon} ${c.name}</p>
        <h3>지금 상황</h3><p>${esc(p.symptom)}</p>
        ${qa ? `<h3 class="mt">상황 정리</h3>${qa}` : ''}
        ${p.goal ? `<h3 class="mt">해결된 모습</h3><p>${esc(p.goal)}</p>` : ''}
        <h3 class="mt">완료 기준</h3>
        <ul class="checks">${(p.criteria || []).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="row wrap gap mt">
          <span class="pill">💰 ${p.budget ? `${man(p.budget[0])} ~ ${man(p.budget[1])}` : '-'}</span>
          <span class="pill">⏱ ${esc(p.deadline || '-')}</span>
        </div>
      </div>`;
  }

  // ---------- 문제 상세 ----------
  function detail(id) {
    const p = S.problems.find((x) => x.id === id);
    if (!p) { view.innerHTML = '<p class="muted">문제를 찾을 수 없어요.</p>'; return; }
    const isOwner = p.ownerId === 'me';
    const solver = S.role === 'solver';
    const props = proposalsOf(p.id);
    const deal = dealOf(p.id);
    const myProp = props.find((x) => x.solverId === 'me');
    const cl = clarity(p);

    view.innerHTML = `
      <a href="#/" class="muted small">← 목록</a>
      <div class="row wrap gap mt">${badge(p.status)} <span class="small muted">${isOwner ? '내가 올린 문제' : esc(user(p.ownerId).name)} · ${ago(p.createdAt)} · 명확도 ${cl.score}%</span></div>
      <h1>${esc(p.title)}</h1>
      ${deal ? dealPanel(p, deal) : ''}
      ${problemBody(p)}

      <h2 class="sec">해결사 질문 <span class="muted">${p.qa.length}</span></h2>
      <p class="small muted">답변은 문제 카드에 함께 남아 다른 해결사도 봅니다.</p>
      ${p.qa.map((x, i) => `
        <div class="card qa">
          <p><b>Q.</b> ${esc(x.q)} <span class="small muted">— ${esc(user(x.by).name)}</span></p>
          ${x.a ? `<p><b>A.</b> ${esc(x.a)}</p>` : isOwner && !solver ? `<div class="row gap"><input data-ans="${i}" placeholder="답변 쓰기"><button class="small" data-anssend="${i}">답변</button></div>` : '<p class="small muted">답변 기다리는 중</p>'}
        </div>`).join('')}
      ${solver && !isOwner && p.status === 'open' ? `<div class="row gap"><input id="askq" placeholder="제안 전에 물어볼 것"><button class="small" id="asksend">질문</button></div>` : ''}

      <h2 class="sec">"이렇게 해보면 어때요?" <span class="muted">${props.length}</span></h2>
      ${props.length >= 2 && isOwner && !solver ? compareTable(props) : ''}
      ${props.map((x) => proposalCard(p, x, isOwner && !solver, deal)).join('') || '<p class="muted empty">아직 제안이 없어요.</p>'}
      ${isOwner && !solver && p.status === 'open' && !props.some((x) => x.demo) ? '<button class="line block" id="demoprops">데모: 해결사 제안 받아보기</button>' : ''}
      ${solver && !isOwner && p.status === 'open' && !myProp ? `<a class="btn block mt" href="#/propose/${p.id}">해결 방법 제안하기</a>` : ''}
      ${solver && isOwner ? '<p class="small muted mt">내가 올린 문제에는 제안할 수 없어요.</p>' : ''}
      ${!solver && !isOwner && p.status === 'open' ? '<p class="small muted mt">이 문제를 풀 수 있다면 위에서 <b>해결사</b>로 바꿔 제안해 보세요.</p>' : ''}
    `;

    const ask = $('#asksend');
    if (ask) ask.addEventListener('click', () => {
      const q = $('#askq').value.trim();
      if (!q) return;
      p.qa.push({ by: 'me', q, a: '' }); save(); detail(id); toast('질문을 보냈어요');
    });
    $$('[data-anssend]', view).forEach((b) => b.addEventListener('click', () => {
      const i = +b.dataset.anssend, a = $(`[data-ans="${i}"]`).value.trim();
      if (!a) return;
      p.qa[i].a = a; save(); detail(id); toast('답변이 문제 카드에 추가됐어요');
    }));
    const dp = $('#demoprops');
    if (dp) dp.addEventListener('click', () => { demoProposals(p); save(); detail(id); toast('제안 2개가 도착했어요'); });
    $$('[data-pick]', view).forEach((b) => b.addEventListener('click', () => pick(p, b.dataset.pick)));
    bindDeal(p);
  }

  // 프로토타입 전용: 분야가 맞는 해결사들이 예산 안팎으로 제안을 보낸 것처럼 만든다
  function demoProposals(p) {
    const c = cat(p.category);
    const pool = Object.values(D.users).filter((u) => u.tags);
    const fit = pool.filter((u) => u.tags.includes(p.category));
    const solvers = [...fit, ...pool.filter((u) => !fit.includes(u))].slice(0, 2);
    const crit = p.criteria[0] || '완료 기준';
    const ideas = [
      { headline: `가장 급한 것부터 작게 풀어보면 어때요?`, approach: `"${p.title}" 문제는 전체를 한 번에 바꾸기보다 "${crit}"부터 먼저 맞추는 게 빨라요. 1차 결과를 보고 나머지 기준을 채우겠습니다.`, steps: ['현황 화상 미팅 (30분)', '1차 결과물', '나머지 기준 반영', '사용법 설명'], k: 0.8, days: 5 },
      { headline: `처음부터 직접 관리할 수 있는 구조로 만들면 어때요?`, approach: `${c.name} 문제는 만든 뒤에 사장님이 직접 고칠 수 있어야 오래 갑니다. 완료 기준 ${p.criteria.length}개를 모두 맞추고, 운영 가이드 문서까지 드릴게요.`, steps: ['요구사항 정리', '제작', '완료 기준 점검표 공유', '운영 가이드 + 2주 무상 수정'], k: 1.05, days: 12 },
    ];
    solvers.forEach((u, i) => {
      const it = ideas[i];
      S.proposals.push({ id: uid('x'), problemId: p.id, solverId: u.id, createdAt: new Date().toISOString(), headline: it.headline, approach: it.approach, steps: it.steps, price: Math.round(((p.budget[0] + p.budget[1]) / 2) * it.k / 10000) * 10000, days: it.days, demo: true });
    });
    if (!p.qa.length) p.qa.push({ by: solvers[0].id, q: '지금 쓰시는 파일이나 화면을 캡처해서 보여주실 수 있나요?', a: '' });
  }

  function solverLine(sid) {
    const u = user(sid);
    return sid === 'me' ? '<b>나</b> <span class="small muted">(내 제안)</span>' : `<b>${esc(u.name)}</b> <span class="small muted">★ ${u.rating} · 해결 ${u.solved}건</span>`;
  }

  function proposalCard(p, x, canPick, deal) {
    const chosen = deal && deal.proposalId === x.id;
    const inBudget = x.price >= p.budget[0] * 0.8 && x.price <= p.budget[1] * 1.1;
    return `
      <div class="card proposal ${chosen ? 'chosen' : ''}">
        <div class="row between">${solverLine(x.solverId)}<span class="small muted">${ago(x.createdAt)}</span></div>
        <p class="howabout">${esc(x.headline)}</p>
        <p>${esc(x.approach)}</p>
        <ol class="small">${x.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
        <div class="row between wrap gap">
          <span><b>${won(x.price)}</b> <span class="small muted">· ${x.days}일</span> ${inBudget ? '' : '<span class="badge warn">예산 밖</span>'}</span>
          ${chosen ? '<span class="badge blue">선택한 제안</span>' : canPick && p.status === 'open' ? `<button class="small" data-pick="${x.id}">이 방법으로 하기</button>` : ''}
        </div>
      </div>`;
  }

  function compareTable(props) {
    return `
      <div class="card soft">
        <table class="cmp">
          <thead><tr><th>해결사</th><th>금액</th><th>기간</th><th>평점</th></tr></thead>
          <tbody>${props.map((x) => { const u = user(x.solverId); return `<tr><td>${esc(x.solverId === 'me' ? '나' : u.name.split(' ').pop())}</td><td>${man(x.price)}</td><td>${x.days}일</td><td>${u.rating ? '★ ' + u.rating : '-'}</td></tr>`; }).join('')}</tbody>
        </table>
        <p class="small muted">가격만 보지 말고 각 제안의 방법을 읽어보세요.</p>
      </div>`;
  }

  // ---------- 거래 (에스크로) ----------
  function pick(p, propId) {
    const x = S.proposals.find((y) => y.id === propId);
    const fee = Math.round(x.price * D.FEE_RATE);
    const ok = confirm(`${user(x.solverId).name}님의 제안으로 진행할까요?\n\n결제 금액 ${won(x.price)}은 하우어바웃이 보관하고, 완료 기준을 모두 확인한 뒤에 해결사에게 정산됩니다.\n(프로토타입: 실제 결제는 일어나지 않아요)`);
    if (!ok) return;
    S.deals.push({ problemId: p.id, proposalId: x.id, solverId: x.solverId, amount: x.price, fee, status: 'escrow', checked: p.criteria.map(() => false), startedAt: new Date().toISOString(), rating: 0 });
    p.status = 'escrow'; save(); detail(p.id); toast('대금을 예치했어요. 해결사에게 시작을 알렸어요');
  }

  function dealPanel(p, d) {
    const x = S.proposals.find((y) => y.id === d.proposalId);
    const isOwner = p.ownerId === 'me';
    const iAmSolver = d.solverId === 'me';
    const steps = [['escrow', '대금 예치'], ['delivered', '완료 제출'], ['done', '확인·정산']];
    const idx = steps.findIndex((s) => s[0] === d.status);
    let action = '';
    if (d.status === 'escrow') {
      if (iAmSolver && S.role === 'solver') action = '<button class="block" id="deliver">완료 제출하기</button>';
      else if (isOwner) action = `<p class="small muted">${esc(user(d.solverId).name)}님이 작업 중이에요.</p><button class="small line" id="deliver">데모: 해결사가 완료 제출</button>`;
    }
    if (d.status === 'delivered' && isOwner && S.role === 'requester') {
      const all = d.checked.every(Boolean);
      action = `
        <p class="small">완료 기준을 하나씩 확인해주세요. 모두 확인되면 정산할 수 있어요.</p>
        <ul class="checklist">${p.criteria.map((c, i) => `<li><label class="ck"><input type="checkbox" data-ck="${i}" ${d.checked[i] ? 'checked' : ''}> ${esc(c)}</label></li>`).join('')}</ul>
        <div class="row gap"><button class="ghost" id="rework">수정 요청</button><button class="grow" id="approve" ${all ? '' : 'disabled'}>확인하고 정산하기</button></div>`;
    }
    if (d.status === 'delivered' && iAmSolver && S.role === 'solver') action = '<p class="small muted">의뢰인이 완료 기준을 확인하고 있어요.</p>';
    if (d.status === 'done') {
      action = `
        <div class="kv"><span>결제 금액</span><b>${won(d.amount)}</b></div>
        <div class="kv"><span>수수료 (${D.FEE_RATE * 100}%)</span><b>-${won(d.fee)}</b></div>
        <div class="kv"><span>해결사 정산액</span><b>${won(d.amount - d.fee)}</b></div>
        ${isOwner && S.role === 'requester' ? `<p class="small mt">해결사를 평가해주세요</p><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button class="star ${n <= d.rating ? 'on' : ''}" data-star="${n}" aria-label="${n}점">★</button>`).join('')}</div>` : ''}`;
    }
    return `
      <div class="card deal">
        <div class="row between"><b>거래 진행</b><span class="small muted">${esc(user(d.solverId).name)} · ${won(x.price)}</span></div>
        <div class="steps mini">${steps.map((s, i) => `<span class="${i <= idx ? 'on' : ''}">${s[1]}</span>`).join('')}</div>
        ${action}
      </div>`;
  }

  function bindDeal(p) {
    const d = dealOf(p.id);
    if (!d) return;
    const rer = () => detail(p.id);
    const dv = $('#deliver');
    if (dv) dv.addEventListener('click', () => { d.status = 'delivered'; p.status = 'delivered'; save(); rer(); toast('완료가 제출됐어요'); });
    $$('[data-ck]', view).forEach((c) => c.addEventListener('change', () => { d.checked[+c.dataset.ck] = c.checked; save(); rer(); }));
    const rw = $('#rework');
    if (rw) rw.addEventListener('click', () => {
      const why = prompt('어떤 기준이 아직 안 됐나요?');
      if (why === null) return;
      p.qa.push({ by: 'me', q: '[수정 요청] ' + (why || '완료 기준 미충족'), a: '' });
      d.status = 'escrow'; p.status = 'escrow'; d.checked = d.checked.map(() => false); save(); rer(); toast('수정을 요청했어요. 대금은 계속 보관돼요');
    });
    const ap = $('#approve');
    if (ap) ap.addEventListener('click', () => { d.status = 'done'; p.status = 'done'; d.doneAt = new Date().toISOString(); save(); rer(); toast('정산했어요. 문제가 해결됐어요!'); });
    $$('[data-star]', view).forEach((b) => b.addEventListener('click', () => { d.rating = +b.dataset.star; save(); rer(); toast('평가를 남겼어요'); }));
  }

  // ---------- 제안 쓰기 ----------
  function propose(id) {
    const p = S.problems.find((x) => x.id === id);
    if (!p) { location.hash = '#/'; return; }
    view.innerHTML = `
      <a href="#/p/${p.id}" class="muted small">← 문제로</a>
      <h1>해결 방법 제안</h1>
      <div class="card soft"><b>${esc(p.title)}</b><p class="small muted">완료 기준: ${p.criteria.map(esc).join(' / ')}</p></div>
      <label for="hl">한 줄 제안 — "이렇게 해보면 어때요?"</label>
      <input id="hl" placeholder="예: 붙여넣기 한 번으로 끝나는 시트를 먼저 만들면 어때요?" maxlength="80">
      <label for="ap">어떻게 풀 건가요?</label>
      <textarea id="ap" placeholder="원인을 어떻게 보는지, 어떤 방법으로 풀지, 왜 이 방법이 맞는지"></textarea>
      <label for="st">진행 단계 (한 줄에 하나)</label>
      <textarea id="st" class="short" placeholder="현황 확인 (1일)\n제작 (3일)\n사용법 설명"></textarea>
      <div class="row gap">
        <div class="grow"><label for="pr">금액 (원)</label><input id="pr" type="number" step="10000" min="0" value="${Math.round((p.budget[0] + p.budget[1]) / 2 / 10000) * 10000}"></div>
        <div class="grow"><label for="dy">기간 (일)</label><input id="dy" type="number" min="1" value="7"></div>
      </div>
      <p class="small muted" id="payout"></p>
      <div class="footer-bar"><button class="block" id="send">제안 보내기</button></div>`;
    const pr = $('#pr');
    const pay = () => { const v = +pr.value || 0; $('#payout').textContent = `의뢰인 예산 ${man(p.budget[0])}~${man(p.budget[1])} · 선택되면 수수료 ${D.FEE_RATE * 100}% 제외 ${won(v * (1 - D.FEE_RATE))} 정산`; };
    pr.addEventListener('input', pay); pay();
    $('#send').addEventListener('click', () => {
      const headline = $('#hl').value.trim(), approach = $('#ap').value.trim();
      const steps = $('#st').value.split('\n').map((s) => s.trim()).filter(Boolean);
      if (!headline) return toast('한 줄 제안을 적어주세요');
      if (approach.length < 20) return toast('해결 방법을 조금 더 적어주세요');
      S.proposals.push({ id: uid('x'), problemId: p.id, solverId: 'me', createdAt: new Date().toISOString(), headline, approach, steps, price: +pr.value || 0, days: +$('#dy').value || 1 });
      save(); toast('제안을 보냈어요'); location.hash = '#/p/' + p.id;
    });
  }

  // ---------- 내 거래 ----------
  function mine() {
    if (S.role === 'solver') {
      const props = S.proposals.filter((x) => x.solverId === 'me');
      const deals = S.deals.filter((d) => d.solverId === 'me');
      const earned = deals.filter((d) => d.status === 'done').reduce((s, d) => s + d.amount - d.fee, 0);
      view.innerHTML = `
        <h1>내 제안·작업</h1>
        <div class="row gap"><div class="card stat grow"><span class="muted small">보낸 제안</span><b>${props.length}</b></div><div class="card stat grow"><span class="muted small">진행 중</span><b>${deals.filter((d) => d.status !== 'done').length}</b></div><div class="card stat grow"><span class="muted small">정산액</span><b>${man(earned)}</b></div></div>
        ${props.map((x) => { const p = S.problems.find((y) => y.id === x.problemId); const d = dealOf(p.id); const st = d ? (d.solverId === 'me' ? STATUS[d.status][0] : '다른 제안이 선택됨') : '검토 중'; return `<a class="card link" href="#/p/${p.id}"><p class="small muted">${esc(st)}</p><h3>${esc(p.title)}</h3><p class="howabout small">${esc(x.headline)}</p><p class="small">${won(x.price)} · ${x.days}일</p></a>`; }).join('') || '<p class="muted empty">아직 보낸 제안이 없어요. 피드에서 풀 수 있는 문제를 찾아보세요.</p>'}`;
      return;
    }
    const list = S.problems.filter((p) => p.ownerId === 'me');
    view.innerHTML = `
      <h1>내 문제</h1>
      ${S.draft ? `<a class="card link soft" href="#/new"><b>작성 중인 문제가 있어요</b><p class="small muted">${esc(S.draft.symptom.slice(0, 40) || '이어서 쓰기')}</p></a>` : ''}
      ${list.map(problemCard).join('') || '<p class="muted empty">올린 문제가 없어요.</p>'}
      <a class="btn block mt" href="#/new">문제 올리기</a>
      <button class="line block mt" id="reset">데모 데이터 초기화</button>`;
    $('#reset').addEventListener('click', () => {
      if (!confirm('모든 데모 데이터를 처음 상태로 되돌릴까요?')) return;
      S = { role: 'requester', ...D.seed(), draft: null }; save(); render(); toast('초기화했어요');
    });
  }

  // ---------- 소개 ----------
  function about() {
    view.innerHTML = `
      <h1>하우어바웃은요</h1>
      <div class="card">
        <p class="howabout">서비스를 고르지 말고, 문제를 올리세요.</p>
        <p>숨고·크몽은 <b>"누가 무엇을 파는지"</b>에서 시작합니다. 하우어바웃은 <b>"내가 무엇 때문에 힘든지"</b>에서 시작합니다. 해결사는 가격표가 아니라 해결 방법으로 경쟁합니다.</p>
      </div>
      <h2 class="sec">흐름</h2>
      <ol class="flow">
        <li><b>문제 정리</b> — 분야별 질문지가 막연한 불편을 문제 카드로 바꿔요 (명확도 점수)</li>
        <li><b>완료 기준</b> — 등록할 때 "무엇이 되면 끝인지"를 미리 정해요</li>
        <li><b>How about 제안</b> — 해결사가 한 줄 제안 + 방법 + 단계 + 금액으로 답해요</li>
        <li><b>대금 예치</b> — 고르면 대금을 하우어바웃이 보관해요</li>
        <li><b>기준 확인 후 정산</b> — 완료 기준을 다 체크해야 해결사에게 정산돼요 (수수료 ${D.FEE_RATE * 100}%)</li>
      </ol>
      <h2 class="sec">이 프로토타입의 가정</h2>
      <div class="card soft small">
        <p>• 첫 분야: 소상공인·1인 사업자의 업무 문제 (데이터, 자동화, 웹, 마케팅)</p>
        <p>• 거래 단위: 문제 하나를 끝까지 해결하는 1회성 거래</p>
        <p>• 콜드 스타트: 해결사를 먼저 소수 모집하고, 의뢰인 문제는 운영자가 함께 정리</p>
        <p>• 결제·로그인·서버는 없어요. 데이터는 이 브라우저에만 저장됩니다.</p>
      </div>`;
  }

  render();
})();
