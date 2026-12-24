(() => {
  'use strict';
  const D = window.HA_DATA;
  const SH = window.HA_SHEET;
  const DR = window.HA_DIR;
  const KEY = 'howabout.data.v3';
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
  const typ = (id) => D.types.find((t) => t.id === id);
  const questionsOf = (t) => [...D.common, ...(t ? t.questions : [])];
  const tool = (id) => D.tools.find((t) => t.id === id) || { name: id };
  const user = (id) => D.users[id] || { name: '알 수 없음' };
  const hasAnswer = (a) => (Array.isArray(a) ? a.length > 0 : !!(a && String(a).trim()));

  // ---------- 저장 ----------
  const fresh = () => ({ role: 'requester', ...D.seed(), draft: null });
  let S = load();
  // 랜딩의 "해결사 화면 미리 써보기"(index.html?role=solver)로 들어오면 해결사 화면으로 연다
  if (new URLSearchParams(location.search).get('role') === 'solver') S.role = 'solver';
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.problems) return s;
    } catch (e) { /* 새로 시작 */ }
    return fresh();
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
  // 원본 시트 분석 결과는 메모리에만 둔다 (가린 버전만 저장)
  let rawSheet = null;

  const view = $('#view');
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ---------- 계산 ----------
  function estimate(p) {
    const t = typ(p.type);
    let k = 1;
    questionsOf(t).forEach((q) => {
      const a = p.answers?.[q.id];
      if (q.weight && q.weight[a]) k *= q.weight[a];
      if (q.weightPer && Array.isArray(a)) k *= 1 + q.weightPer * Math.max(0, a.length - 1);
    });
    // 해결사에게 맡기는 정리 작업이 많을수록, 고른 방향이 전문 도구일수록 범위가 올라간다
    const plan = p.plan || { quick: {}, liked: [] };
    const delegated = DR.quickFixes(p).filter((q) => !q.decide && plan.quick[q.id] !== 'self').length;
    k *= 1 + 0.04 * delegated;
    if (plan.liked.some((id) => (DR.byId(p.type, id) || {}).diy === 'pro')) k *= 1.1;
    const r = (n) => Math.round((n * k) / 10000) * 10000;
    return [r(t.base[0]), r(t.base[1])];
  }

  function clarity(p) {
    const t = typ(p.type);
    const checks = [
      [(p.symptom || '').trim().length >= 30, '지금 상황을 30자 이상 적기'],
      [!!p.sample, '샘플 파일 구조 보여주기 (개인정보는 가려져요)'],
      [t ? questionsOf(t).every((q) => hasAnswer(p.answers?.[q.id])) : false, '상황 질문에 모두 답하기'],
      [(p.goal || '').trim().length >= 10, '해결되면 어떤 모습인지 적기'],
      [(p.criteria || []).filter(Boolean).length >= 2, '완료 기준 2개 이상'],
      [!!(p.plan && p.plan.liked.length), '마음에 드는 해결 방향 고르기'],
      [Array.isArray(p.budget) && p.budget[1] > 0 && !!p.deadline, '예산과 기한 정하기'],
    ];
    const done = checks.filter((x) => x[0]).length;
    return { score: Math.round((done / checks.length) * 100), missing: checks.filter((x) => !x[0]).map((x) => x[1]) };
  }

  // 진단 결과에서 완료 기준 추천
  function criteriaFromSample(s) {
    if (!s) return [];
    const out = [];
    s.issues.forEach((i) => {
      if (i.kind === 'dup') out.push('중복 행이 0건이 된다');
      if (i.kind === 'mixed' || i.kind === 'unit') out.push(`'${i.col}' 열이 모두 숫자로 계산된다`);
      if (i.kind === 'date') out.push(`'${i.col}' 열의 날짜 형식이 하나로 통일된다`);
      if (i.kind === 'blank') out.push(`'${i.col}' 빈 칸을 채우거나 이유를 표시한다`);
    });
    return [...new Set(out)].slice(0, 3);
  }

  const STATUS = {
    open: ['제안 받는 중', 'mint'],
    escrow: ['진행 중 (대금 예치됨)', 'blue'],
    delivered: ['결과물 검수 중', 'warn'],
    done: ['해결 완료', 'gray'],
  };
  const badge = (s) => `<span class="badge ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
  const dealOf = (pid) => S.deals.find((d) => d.problemId === pid);
  const proposalsOf = (pid) => S.proposals.filter((x) => x.problemId === pid);

  // ---------- 라우터 ----------
  const routes = { '': feed, new: wizard, p: detail, propose, mine, about };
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
      .filter((p) => feedFilter === 'all' || p.type === feedFilter)
      .filter((p) => (solver ? p.status === 'open' : true))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    view.innerHTML = `
      ${solver ? `
        <div class="hero solver">
          <h1>이 시트, 고칠 수 있나요?</h1>
          <p>문제 카드에는 상황 정리, 개인정보를 가린 샘플, 완료 기준이 다 있어요. <b>"이렇게 해보면 어때요?"</b>로 제안하세요.</p>
          <a class="small" href="solvers.html">해결사 사전 등록 안내 →</a>
        </div>` : `
        <div class="hero">
          <p class="eyebrow">엑셀·구글 시트 문제 해결</p>
          <h1>엑셀 때문에 퇴근이 늦어지나요?</h1>
          <p>함수 이름을 몰라도 괜찮아요. 겪고 있는 상황과 파일을 올리면 해결사들이 <b>"이렇게 해보면 어때요?"</b>로 답합니다.</p>
          <a class="btn block" href="#/new">문제 올리기</a>
          <p class="small muted center mt">파일은 내 브라우저에서만 읽고, 개인정보는 가린 뒤에 보여줘요</p>
        </div>`}
      <div class="chips scroll">
        <button class="chip ${feedFilter === 'all' ? 'on' : ''}" data-f="all">전체</button>
        ${D.types.map((t) => `<button class="chip ${feedFilter === t.id ? 'on' : ''}" data-f="${t.id}">${t.icon} ${t.short}</button>`).join('')}
      </div>
      <h2 class="sec">${solver ? '제안을 기다리는 문제' : '지금 올라온 문제'} <span class="muted">${list.length}</span></h2>
      ${list.map(problemCard).join('') || '<p class="muted empty">아직 문제가 없어요.</p>'}`;
    $$('[data-f]', view).forEach((b) => b.addEventListener('click', () => { feedFilter = b.dataset.f; feed(); }));
  }

  function problemCard(p) {
    const t = typ(p.type);
    const n = proposalsOf(p.id).length;
    return `
      <a class="card link" href="#/p/${p.id}">
        <div class="row between small muted"><span>${t.icon} ${t.name}</span><span>${ago(p.createdAt)}</span></div>
        <h3>${esc(p.title)}</h3>
        <p class="clamp muted">${esc(p.symptom)}</p>
        <div class="row wrap gap">
          ${badge(p.status)} ${p.ownerId === 'me' ? '<span class="badge accent">내 문제</span>' : ''}
          ${p.sample ? `<span class="badge gray">📎 샘플 ${p.sample.rows.toLocaleString()}행</span>` : ''}
          <span class="small muted">${man(p.budget[0])}~${man(p.budget[1])} · 제안 ${n}</span>
        </div>
      </a>`;
  }

  // ---------- 문제 등록 마법사 ----------
  const STEPS = ['상황', '파일', '질문', '방향', '목표', '예산', '확인'];
  function wizard() {
    if (!S.draft) S.draft = { step: 0, type: '', symptom: '', title: '', answers: {}, goal: '', criteria: ['', ''], budget: null, deadline: '', sample: null, plan: { quick: {}, liked: [] } };
    if (!S.draft.plan) S.draft.plan = { quick: {}, liked: [] };
    const f = S.draft;
    const t = typ(f.type);
    const head = `
      <div class="row between"><a href="#/" class="muted small" id="wz-close">✕ 닫기</a><span class="muted small">${f.step + 1} / ${STEPS.length}</span></div>
      <div class="steps">${STEPS.map((s, i) => `<span class="${i <= f.step ? 'on' : ''}">${s}</span>`).join('')}</div>`;
    let body = '';

    if (f.step === 0) {
      body = `
        <h1>엑셀로 뭐가 힘든가요?</h1>
        <p class="muted">함수 이름이나 해결 방법은 몰라도 돼요. 가장 가까운 것을 고르고 상황을 적어주세요.</p>
        <div class="typelist">${D.types.map((x) => `
          <button class="typeopt ${f.type === x.id ? 'on' : ''}" data-type="${x.id}">
            <span class="big">${x.icon}</span><span><b>${x.name}</b><br><span class="small muted">${x.desc}</span></span>
          </button>`).join('')}</div>
        <label for="symptom">지금 상황</label>
        <textarea id="symptom" placeholder="${esc(t ? t.examples[0] : '예: 매달 지점 매출 파일을 손으로 합치는 데 하루가 걸려요')}">${esc(f.symptom)}</textarea>
        <p class="small muted" id="sym-count"></p>
        ${t ? `<p class="small muted">이런 식으로 적으면 돼요: ${t.examples.map((e) => `"${esc(e)}"`).join(' / ')}</p>` : ''}`;
    }
    if (f.step === 1) {
      body = `
        <h1>파일을 보여주세요 <span class="muted small">(선택)</span></h1>
        <p class="muted">해결사는 파일 구조를 봐야 정확히 제안할 수 있어요. 지금 쓰는 파일을 그대로 올려도 돼요.</p>
        <div class="card soft small privacy">
          🔒 파일은 <b>이 브라우저 안에서만</b> 읽어요. 어디에도 올라가지 않고, 해결사에게는 <b>열 이름·앞 5줄(개인정보 가림)·진단 결과</b>만 보여요.
        </div>
        <label class="drop" for="file"><input type="file" id="file" accept=".xlsx,.csv,.txt"><span class="big">📎</span><b>${f.sample ? '다른 파일로 바꾸기' : '엑셀(.xlsx)·CSV 파일 고르기'}</b><span class="small muted">첫 번째 시트를 읽어요</span></label>
        <div id="sheet-out">${f.sample ? sampleView(f.sample, true) : ''}</div>`;
    }
    if (f.step === 2) {
      body = `
        <h1>몇 가지만 물어볼게요</h1>
        <p class="muted">해결사가 처음에 꼭 묻는 질문이에요. 미리 답하면 제안이 정확해지고 견적이 빨라져요.</p>
        ${questionsOf(t).map((q) => {
          const a = f.answers[q.id];
          const multi = q.type === 'multi';
          return `<label>${esc(q.q)}</label><div class="chips">${q.options.map((o) => {
            const on = multi ? (a || []).includes(o) : a === o;
            return `<button class="chip ${on ? 'on' : ''}" data-q="${q.id}" data-o="${esc(o)}" data-multi="${multi ? 1 : ''}">${esc(o)}</button>`;
          }).join('')}</div>`;
        }).join('')}`;
    }
    if (f.step === 3) body = directionStep(f);
    if (f.step === 4) {
      const fromSample = criteriaFromSample(f.sample);
      const fromDir = f.plan.liked.map((id) => (DR.byId(f.type, id) || {}).criteria).filter(Boolean);
      const hints = [...new Set([...fromDir, ...fromSample, ...t.criteria])];
      body = `
        <h1>해결되면 어떤 모습인가요?</h1>
        <label for="goal">해결된 모습</label>
        <textarea id="goal" class="short" placeholder="예: 파일을 폴더에 넣고 버튼 한 번 누르면 합계가 나왔으면 좋겠어요">${esc(f.goal)}</textarea>
        <label>완료 기준 <span class="small">— 결과물을 받으면 하나씩 확인하고 정산해요</span></label>
        <div id="crit">${f.criteria.map((v, i) => `<div class="row gap mb"><input data-ci="${i}" value="${esc(v)}" placeholder="숫자나 동작으로 확인할 수 있는 한 문장"><button class="small line" data-cdel="${i}" aria-label="삭제">✕</button></div>`).join('')}</div>
        <button class="small ghost" id="cadd">+ 기준 추가</button>
        <p class="small muted mt">추천 기준 (누르면 추가)${fromDir.length ? ' · 🧭 고른 방향' : ''}${fromSample.length ? ' · 🔍 파일 진단' : ''}</p>
        <div class="chips">${hints.map((h) => `<button class="chip ${f.criteria.includes(h) ? 'on' : ''}" data-hint="${esc(h)}">${fromDir.includes(h) ? '🧭 ' : fromSample.includes(h) ? '🔍 ' : '+ '}${esc(h)}</button>`).join('')}</div>
        <p class="small muted mt">💡 "깔끔하게" 대신 "합계가 원본과 같다"처럼 확인할 수 있게 쓰면 분쟁이 없어요.</p>`;
    }
    if (f.step === 5) {
      const est = estimate(f);
      if (!f.budget) f.budget = est.slice();
      body = `
        <h1>예산과 기한</h1>
        <div class="card soft">
          <p class="small muted">${t.name} · 답변${f.sample ? '·파일 진단' : ''}으로 추정한 비슷한 문제의 거래 범위</p>
          <p class="big-num">${man(est[0])} ~ ${man(est[1])}</p>
          <p class="small muted">프로토타입 가정치예요. 실제 서비스에서는 성사된 거래 데이터로 계산합니다.</p>
        </div>
        <label>내 예산 범위</label>
        <div class="row gap"><input type="number" id="bmin" step="10000" min="0" value="${f.budget[0]}"><span>~</span><input type="number" id="bmax" step="10000" min="0" value="${f.budget[1]}"></div>
        <p class="small muted" id="bwarn"></p>
        <label>기한</label>
        <div class="chips">${['3일 안', '1주 안', '2주 안', '한 달 안', '여유 있어요'].map((o) => `<button class="chip ${f.deadline === o ? 'on' : ''}" data-dl="${o}">${o}</button>`).join('')}</div>`;
    }
    if (f.step === 6) {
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
        ${problemBody(f)}`;
    }

    const isLast = f.step === STEPS.length - 1;
    const nextLabel = isLast ? '문제 올리기' : f.step === 1 && !f.sample ? '파일 없이 넘어가기' : '다음';
    view.innerHTML = `${head}${body}
      <div class="footer-bar row gap">
        ${f.step > 0 ? '<button class="ghost" id="prev">이전</button>' : ''}
        <button class="grow" id="next">${nextLabel}</button>
      </div>`;
    bindWizard(f);
  }

  // ---------- 해결 방향 ----------
  const diyBadge = (k) => `<span class="badge ${DR.DIY[k][1]}">${DR.DIY[k][0]}</span>`;
  function directionStep(f) {
    const quick = DR.quickFixes(f);
    const dirs = DR.directions(f);
    const sum = DR.summary(f);
    return `
      <h1>이렇게 풀어볼 수 있어요</h1>
      <p class="muted">${f.sample ? '파일 진단과 ' : ''}답변을 바탕으로 정리한 해결 방향이에요. 해결사에게 "이 방향이 좋아요"라고 미리 알려줄 수 있어요.</p>
      ${sum ? `<div class="card soft summary">🧭 ${esc(sum)}</div>` : ''}

      <h2 class="sec">직접 5분 해결 <span class="muted small">${quick.length ? `${quick.length}가지` : ''}</span></h2>
      ${quick.length ? `<p class="small muted">직접 하면 해결사에게 맡길 일이 줄어 예산도 내려가요. ${f.answers.tool === '구글 시트' ? '구글 시트' : '엑셀'} 기준 안내예요.</p>` : `<p class="small muted">${f.sample ? '파일에서 직접 고칠 만한 문제는 찾지 못했어요.' : '파일을 올리면 중복·형식 문제처럼 직접 고칠 수 있는 것도 찾아드려요.'}</p>`}
      ${quick.map((q) => {
        const who = f.plan.quick[q.id] || (q.decide ? 'self' : 'solver');
        return `
        <details class="card quick">
          <summary><span class="row between"><b>${esc(q.title)}</b><span class="badge ${q.level === '쉬움' ? 'mint' : q.level === '결정' ? 'accent' : 'warn'}">${q.level} · ${q.time}</span></span><span class="small muted">근거: ${esc(q.evidence)}</span></summary>
          <ol class="small">${q.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
          <p class="small note">💡 ${esc(q.caution)}</p>
          ${q.decide ? '' : `<div class="seg mt" role="group"><button class="seg-btn ${who === 'self' ? 'on' : ''}" data-qf="${q.id}" data-who="self">직접 할게요</button><button class="seg-btn ${who === 'solver' ? 'on' : ''}" data-qf="${q.id}" data-who="solver">해결사에게 맡길게요</button></div>`}
        </details>`;
      }).join('')}

      <h2 class="sec">핵심 해결 방향</h2>
      <p class="small muted">잘 맞는 순서예요. 마음에 드는 방향을 2개까지 골라주세요. 다른 방법을 제안받아도 괜찮아요.</p>
      ${dirs.map((d) => {
        const liked = f.plan.liked.includes(d.id);
        return `
        <div class="card dir fit${d.fitLevel} ${liked ? 'liked' : ''}">
          <div class="row between wrap gap"><span class="fit">${'●'.repeat(d.fitLevel)}${'○'.repeat(3 - d.fitLevel)} ${d.fitLabel}</span>${diyBadge(d.diy)}</div>
          <h3 class="mt">${esc(d.title)}</h3>
          <p class="small">${esc(d.how)}</p>
          ${d.reasons.length ? `<ul class="reasons small">${d.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
          <div class="pc small"><div><b>좋은 점</b><ul>${d.pros.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div><div><b>아쉬운 점</b><ul>${d.cons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
          <div class="row wrap gap">${toolBadges(d.tools)}<span class="small muted">⏱ ${esc(d.effort)}</span></div>
          <button class="${liked ? '' : 'line'} small block mt" data-like="${d.id}">${liked ? '✓ 이 방향 좋아요' : '이 방향 좋아요'}</button>
        </div>`;
      }).join('')}`;
  }

  function planView(p) {
    if (!p.plan) return '';
    const quick = DR.quickFixes(p).filter((q) => !q.decide);
    const self = quick.filter((q) => p.plan.quick[q.id] === 'self');
    const solver = quick.filter((q) => p.plan.quick[q.id] !== 'self');
    const liked = p.plan.liked.map((id) => DR.byId(p.type, id)).filter(Boolean);
    if (!liked.length && !quick.length) return '';
    return `
      <div class="card plan">
        <h3>🧭 의뢰인이 고른 방향</h3>
        ${liked.length ? liked.map((d) => `<p class="small"><b>${esc(d.title)}</b> ${toolBadges(d.tools)}</p>`).join('') : '<p class="small muted">아직 고른 방향이 없어요. 자유롭게 제안해 주세요.</p>'}
        ${solver.length ? `<p class="small mt"><b>해결사 작업 범위에 포함</b></p><ul class="small">${solver.map((q) => `<li>${esc(q.title)}</li>`).join('')}</ul>` : ''}
        ${self.length ? `<p class="small"><b>의뢰인이 직접 처리</b></p><ul class="small muted">${self.map((q) => `<li>${esc(q.title)}</li>`).join('')}</ul>` : ''}
      </div>`;
  }

  // 샘플 파일 보기 (등록 중에는 가리기 켜고 끄기 가능)
  function sampleView(s, editable) {
    const canToggle = editable && rawSheet;
    return `
      <div class="card">
        <div class="row between"><b>📎 ${esc(s.fileName)}</b><span class="small muted">${s.rows.toLocaleString()}행 · ${s.columns.length}열</span></div>
        <h3 class="mt">자동 진단</h3>
        ${s.issues.length ? `<ul class="issues">${s.issues.map((i) => `<li>${esc(i.text)}</li>`).join('')}</ul>` : '<p class="small muted">눈에 띄는 문제는 없어요. 구조만 해결사에게 보여줄게요.</p>'}
        <p class="small muted">빈 칸 비율 ${s.blankRate}%</p>
        <h3 class="mt">해결사에게 보이는 미리보기</h3>
        ${canToggle ? '<p class="small muted">열 이름을 누르면 가리기를 켜고 끌 수 있어요.</p>' : ''}
        <div class="tablewrap"><table class="sheet">
          <thead><tr>${s.columns.map((c, i) => `<th>${canToggle ? `<button class="colbtn ${c.masked ? 'on' : ''}" data-mask="${i}">${c.masked ? '🔒 ' : ''}${esc(c.name)}</button>` : `${c.masked ? '🔒 ' : ''}${esc(c.name)}`}<span class="ctype">${c.piiLabel ? c.piiLabel : { number: '숫자', date: '날짜', text: '글자' }[c.type]}</span></th>`).join('')}</tr></thead>
          <tbody>${s.preview.map((r) => `<tr>${r.map((v, i) => `<td class="${s.columns[i].masked ? 'masked' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>
        ${s.columns.some((c) => c.masked) ? `<p class="small muted">🔒 ${s.columns.filter((c) => c.masked).map((c) => esc(c.name)).join(', ')} 열은 가려서 보여줘요.</p>` : ''}
        ${editable ? '<button class="small line mt" id="sample-del">파일 빼기</button>' : ''}
      </div>`;
  }

  function bindWizard(f) {
    const persist = () => save();
    $('#wz-close').addEventListener('click', () => toast('작성 중인 내용은 저장돼 있어요'));
    $$('[data-type]', view).forEach((b) => b.addEventListener('click', () => {
      if (f.type !== b.dataset.type) {
        const keep = {};
        D.common.forEach((q) => { if (f.answers[q.id]) keep[q.id] = f.answers[q.id]; });
        f.type = b.dataset.type; f.answers = keep; f.budget = null; f.criteria = ['', ''];
      }
      persist(); wizard();
    }));
    const sym = $('#symptom');
    if (sym) {
      const cnt = () => { $('#sym-count').textContent = `${sym.value.trim().length}자 · 30자 이상이면 좋아요`; };
      sym.addEventListener('input', () => { f.symptom = sym.value; persist(); cnt(); });
      cnt();
    }
    const file = $('#file');
    if (file) file.addEventListener('change', async () => {
      const fl = file.files[0];
      if (!fl) return;
      if (fl.size > 30 * 1024 * 1024) return toast('30MB 이하 파일만 읽을 수 있어요');
      $('#sheet-out').innerHTML = '<p class="muted center">파일을 읽는 중…</p>';
      try {
        const { rows, totalRows } = await SH.read(fl);
        if (rows.length < 2) throw new Error('내용이 거의 없는 파일이에요');
        rawSheet = SH.analyze(rows, totalRows);
        f.sample = SH.shareable(rawSheet, fl.name);
        f.budget = null; persist(); wizard();
        const pii = f.sample.columns.filter((c) => c.masked).length;
        toast(pii ? `개인정보로 보이는 열 ${pii}개를 가렸어요` : '파일을 읽었어요');
      } catch (e) {
        $('#sheet-out').innerHTML = `<p class="error">${esc(e.message || '파일을 읽지 못했어요')}</p>`;
      }
    });
    $$('[data-mask]', view).forEach((b) => b.addEventListener('click', () => {
      const i = +b.dataset.mask;
      rawSheet.columns[i].masked = !rawSheet.columns[i].masked;
      f.sample = SH.shareable(rawSheet, f.sample.fileName); persist(); wizard();
    }));
    const sdel = $('#sample-del');
    if (sdel) sdel.addEventListener('click', () => { f.sample = null; rawSheet = null; f.budget = null; persist(); wizard(); });
    $$('button[data-q]', view).forEach((b) => b.addEventListener('click', () => {
      const q = b.dataset.q, o = b.dataset.o;
      if (b.dataset.multi) {
        const arr = f.answers[q] || [];
        f.answers[q] = arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o];
      } else f.answers[q] = o;
      f.budget = null; persist(); wizard();
    }));
    $$('[data-qf]', view).forEach((b) => b.addEventListener('click', () => {
      f.plan.quick[b.dataset.qf] = b.dataset.who; f.budget = null; persist(); wizard();
    }));
    $$('[data-like]', view).forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.like;
      if (f.plan.liked.includes(id)) f.plan.liked = f.plan.liked.filter((x) => x !== id);
      else if (f.plan.liked.length >= 2) return toast('방향은 2개까지 고를 수 있어요');
      else f.plan.liked.push(id);
      f.budget = null; persist(); wizard();
    }));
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
        $('#bwarn').textContent = f.budget[0] > f.budget[1] ? '최소가 최대보다 커요.' : f.budget[1] < est[0] * 0.7 ? '추정 범위보다 많이 낮아요. 제안이 적게 올 수 있어요.' : '';
      };
      bmin.addEventListener('input', chk); bmax.addEventListener('input', chk); chk();
    }
    $$('[data-dl]', view).forEach((b) => b.addEventListener('click', () => { f.deadline = b.dataset.dl; persist(); wizard(); }));
    const title = $('#title');
    if (title) title.addEventListener('input', () => { f.title = title.value; persist(); });

    const prev = $('#prev');
    if (prev) prev.addEventListener('click', () => { f.step--; persist(); wizard(); });
    $('#next').addEventListener('click', () => {
      if (f.step === 0 && !f.type) return toast('가장 가까운 유형을 골라주세요');
      if (f.step === 0 && f.symptom.trim().length < 10) return toast('상황을 조금 더 적어주세요');
      if (f.step === 4 && f.criteria.filter((x) => x.trim()).length < 1) return toast('완료 기준을 하나 이상 적어주세요');
      if (f.step === 5 && (!f.budget[1] || f.budget[0] > f.budget[1])) return toast('예산 범위를 확인해주세요');
      if (f.step === 5 && !f.deadline) return toast('기한을 골라주세요');
      if (f.step < STEPS.length - 1) { f.step++; persist(); return wizard(); }
      if (!f.title.trim()) return toast('제목을 적어주세요');
      const p = {
        id: uid('p'), ownerId: 'me', type: f.type, createdAt: new Date().toISOString(), status: 'open',
        title: f.title.trim(), symptom: f.symptom.trim(), answers: f.answers, goal: f.goal.trim(),
        criteria: f.criteria.map((x) => x.trim()).filter(Boolean), budget: f.budget, deadline: f.deadline, sample: f.sample, plan: f.plan, qa: [],
      };
      S.problems.push(p); S.draft = null; rawSheet = null; S.role = 'requester'; save();
      toast('문제를 올렸어요. 제안이 오면 알려드릴게요');
      location.hash = '#/p/' + p.id;
    });
  }

  function problemBody(p) {
    const t = typ(p.type);
    const qa = questionsOf(t).filter((q) => hasAnswer(p.answers?.[q.id])).map((q) => {
      const a = p.answers[q.id];
      return `<div class="kv"><span>${esc(q.q.replace(/\s*\(.*\)$/, '').replace(/\?$/, ''))}</span><b>${esc(Array.isArray(a) ? a.join(', ') : a)}</b></div>`;
    }).join('');
    return `
      <div class="card">
        <p class="small muted">${t.icon} ${t.name}</p>
        <h3>지금 상황</h3><p>${esc(p.symptom)}</p>
        ${qa ? `<h3 class="mt">상황 정리</h3>${qa}` : ''}
        ${p.goal ? `<h3 class="mt">해결된 모습</h3><p>${esc(p.goal)}</p>` : ''}
        <h3 class="mt">완료 기준</h3>
        <ul class="checks">${(p.criteria || []).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="row wrap gap mt">
          <span class="pill">💰 ${p.budget ? `${man(p.budget[0])} ~ ${man(p.budget[1])}` : '-'}</span>
          <span class="pill">⏱ ${esc(p.deadline || '-')}</span>
        </div>
      </div>
      ${planView(p)}
      ${p.sample ? sampleView(p.sample, false) : ''}`;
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
      <p class="small muted">답변은 문제 카드에 남아 다른 해결사도 봅니다.</p>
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

  // 프로토타입 전용: 유형에 맞는 해결사 둘이 서로 다른 방식으로 제안한 것처럼 만든다
  function demoProposals(p) {
    const mid = (p.budget[0] + p.budget[1]) / 2;
    const round = (n) => Math.round(n / 10000) * 10000;
    const crit = p.criteria[0] || '완료 기준';
    const gs = p.answers.tool === '구글 시트';
    const issueCols = p.sample ? p.sample.issues.filter((i) => i.col).map((i) => `'${i.col}'`) : [];
    const fix = issueCols.length ? ` 파일 진단에서 나온 ${[...new Set(issueCols)].slice(0, 2).join('·')} 열 문제도 같이 정리합니다.` : '';
    const dirs = DR.directions(p);
    const likedDir = (p.plan?.liked || []).map((id) => dirs.find((d) => d.id === id)).filter(Boolean);
    const picks = [...likedDir, ...dirs.filter((d) => !likedDir.includes(d))].slice(0, 2);
    const solverFor = (d) => (d.tools.some((t) => ['gsheet', 'gas', 'looker'].includes(t)) ? 's1' : d.tools.some((t) => ['vba'].includes(t)) ? 's4' : d.tools.includes('python') ? 's3' : 's2');
    const scope = DR.quickFixes(p).filter((q) => !q.decide && p.plan?.quick[q.id] !== 'self').map((q) => q.title);
    if (picks.length === 2) {
      picks.forEach((d, i) => S.proposals.push({
        id: uid('x'), problemId: p.id, solverId: i === 1 && solverFor(d) === solverFor(picks[0]) ? (solverFor(d) === 's2' ? 's4' : 's2') : solverFor(d), createdAt: new Date().toISOString(), direction: d.id,
        headline: `${d.title} 방식으로 풀면 어때요?`,
        approach: `${d.how}${scope.length ? ` 진단에서 나온 ${scope.slice(0, 2).map((x) => `"${x}"`).join(', ')}도 작업 범위에 넣었어요.` : ''} "${crit}"를 포함해 완료 기준 ${p.criteria.length}개를 점검표로 드릴게요.`,
        steps: ['파일 구조·예외 확인 (반나절)', `${d.title} 구성 (${d.effort.split(',')[0]})`, '지난 데이터로 검산', '사용법 영상 + 화상 설명'],
        tools: d.tools.length ? d.tools : ['formula'], care: d.diy === 'pro' ? '1개월 무상 수정' : '2주 무상 수정',
        price: round(mid * (i === 0 ? 0.9 : 1.05) * (d.diy === 'pro' ? 1.1 : 1)), days: d.diy === 'self' ? 3 : 6, demo: true,
      }));
      if (!p.qa.length) p.qa.push({ by: solverFor(picks[0]), q: p.sample ? '미리보기 말고 다른 시트(탭)도 있나요? 탭끼리 연결된 수식이 있는지 궁금해요.' : '실제 파일의 열 이름만이라도 알려주실 수 있나요?', a: '' });
      return;
    }
    const ideas = [
      {
        solverId: gs ? 's1' : 's2', tools: gs ? ['gsheet'] : ['formula', 'pivot'], care: '2주 무상 수정', k: 0.8, days: 3,
        headline: '지금 파일 구조는 그대로 두고 수식만 바꾸면 어때요?',
        approach: `새 프로그램을 배우지 않도록 지금 쓰시는 ${gs ? '구글 시트' : '엑셀'} 파일 안에서 해결해요. "${crit}"부터 맞추고, 입력하는 칸과 계산되는 칸을 색으로 나눠 실수를 막겠습니다.${fix}`,
        steps: ['파일 구조 확인 (반나절)', '수식·검산표 (2일)', '사용법 5분 영상'],
      },
      {
        solverId: gs ? 's3' : 's4', tools: gs ? ['gas'] : ['pq', 'vba'], care: '1개월 무상 수정', k: 1.1, days: 7,
        headline: '버튼 한 번으로 끝나게 자동화하면 어때요?',
        approach: `${p.answers.freq && p.answers.freq !== '한 번만' ? `${p.answers.freq} 반복되는 일이라` : '다시 생길 수 있는 일이라'} 손이 가는 단계를 아예 없애는 게 좋아요. 원본을 넣고 버튼 한 번이면 정리·계산까지 끝나게 만들고, 완료 기준 ${p.criteria.length}개를 점검표로 함께 드릴게요.${fix}`,
        steps: ['요구사항·예외 상황 정리 (1일)', '자동화 (4일)', '지난 데이터로 검산 (1일)', '화상 설명 30분'],
      },
    ];
    ideas.forEach((it) => S.proposals.push({ id: uid('x'), problemId: p.id, solverId: it.solverId, createdAt: new Date().toISOString(), headline: it.headline, approach: it.approach, steps: it.steps, tools: it.tools, care: it.care, price: round(mid * it.k), days: it.days, demo: true }));
    if (!p.qa.length) p.qa.push({ by: ideas[0].solverId, q: p.sample ? '미리보기 말고 다른 시트(탭)도 있나요? 탭끼리 연결된 수식이 있는지 궁금해요.' : '실제 파일의 열 이름만이라도 알려주실 수 있나요?', a: '' });
  }

  function solverLine(sid) {
    const u = user(sid);
    return sid === 'me' ? '<b>나</b> <span class="small muted">(내 제안)</span>' : `<b>${esc(u.name)}</b> <span class="small muted">★ ${u.rating} · 해결 ${u.solved}건</span>`;
  }
  const toolBadges = (ids) => (ids || []).map((id) => `<span class="tool ${tool(id).easy ? 'easy' : ''}">${esc(tool(id).name)}</span>`).join('');

  function proposalCard(p, x, canPick, deal) {
    const chosen = deal && deal.proposalId === x.id;
    const inBudget = x.price >= p.budget[0] * 0.8 && x.price <= p.budget[1] * 1.1;
    const hard = (x.tools || []).filter((id) => !tool(id).easy);
    const match = (p.plan?.liked || []).map((id) => DR.byId(p.type, id)).find((d) => d && (x.direction === d.id || d.tools.some((t) => (x.tools || []).includes(t))));
    return `
      <div class="card proposal ${chosen ? 'chosen' : ''}">
        <div class="row between">${solverLine(x.solverId)}<span class="small muted">${ago(x.createdAt)}</span></div>
        <p class="howabout">${esc(x.headline)}</p>
        ${match ? `<p><span class="badge accent">🧭 고른 방향과 같은 방식 · ${esc(match.title)}</span></p>` : ''}
        <p>${esc(x.approach)}</p>
        <ol class="small">${x.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
        <div class="row wrap gap">${toolBadges(x.tools)}</div>
        <p class="small muted mt">${hard.length ? `⚠️ ${hard.map((id) => tool(id).name).join('·')}는 나중에 직접 고치기 어려울 수 있어요` : '✅ 완성 후 직접 고치기 쉬운 도구예요'} · 사후 관리: ${esc(x.care || '없음')}</p>
        <div class="row between wrap gap mt">
          <span><b>${won(x.price)}</b> <span class="small muted">· ${x.days}일</span> ${inBudget ? '' : '<span class="badge warn">예산 밖</span>'}</span>
          ${chosen ? '<span class="badge blue">선택한 제안</span>' : canPick && p.status === 'open' ? `<button class="small" data-pick="${x.id}">이 방법으로 하기</button>` : ''}
        </div>
      </div>`;
  }

  function compareTable(props) {
    return `
      <div class="card soft">
        <div class="tablewrap"><table class="cmp">
          <thead><tr><th>해결사</th><th>금액</th><th>기간</th><th>도구</th><th>사후 관리</th></tr></thead>
          <tbody>${props.map((x) => { const u = user(x.solverId); return `<tr><td>${esc(x.solverId === 'me' ? '나' : u.name.split(' ').pop())}<br><span class="small muted">${u.rating ? '★ ' + u.rating : ''}</span></td><td>${man(x.price)}</td><td>${x.days}일</td><td class="small">${(x.tools || []).map((id) => esc(tool(id).name)).join(', ')}</td><td class="small">${esc(x.care || '없음')}</td></tr>`; }).join('')}</tbody>
        </table></div>
        <p class="small muted">가격만 보지 말고, 완성 후 <b>직접 고칠 수 있는 도구인지</b>도 보세요.</p>
      </div>`;
  }

  // ---------- 거래 (에스크로) ----------
  function pick(p, propId) {
    const x = S.proposals.find((y) => y.id === propId);
    const ok = confirm(`${user(x.solverId).name}님의 제안으로 진행할까요?\n\n결제 금액 ${won(x.price)}은 하우어바웃이 보관하고, 완료 기준을 모두 확인한 뒤에 해결사에게 정산됩니다.\n(프로토타입: 실제 결제는 일어나지 않아요)`);
    if (!ok) return;
    S.deals.push({ problemId: p.id, proposalId: x.id, solverId: x.solverId, amount: x.price, fee: Math.round(x.price * D.FEE_RATE), status: 'escrow', checked: p.criteria.map(() => false), startedAt: new Date().toISOString(), rating: 0, files: [] });
    p.status = 'escrow'; save(); detail(p.id); toast('대금을 예치했어요. 이제 원본 파일을 해결사와 공유하세요');
  }

  function deliverables(p, x) {
    const base = (p.sample?.fileName || p.title.slice(0, 12)).replace(/\.(xlsx|csv|txt)$/i, '');
    const ext = (x.tools || []).includes('vba') ? 'xlsm' : 'xlsx';
    const out = [(x.tools || []).some((t) => t === 'gsheet' || t === 'gas') ? `구글 시트 링크: ${base}_완성본` : `${base}_완성본.${ext}`, '검산표 (원본 합계 vs 결과 합계)', '사용법 영상 5분'];
    if (p.type === 'clean') out.splice(1, 0, '변경 내역 시트');
    return out;
  }

  function dealPanel(p, d) {
    const x = S.proposals.find((y) => y.id === d.proposalId);
    const isOwner = p.ownerId === 'me';
    const iAmSolver = d.solverId === 'me';
    const steps = [['escrow', '대금 예치'], ['delivered', '결과물 제출'], ['done', '검수·정산']];
    const idx = steps.findIndex((s) => s[0] === d.status);
    let action = '';
    if (d.status === 'escrow') {
      if (iAmSolver && S.role === 'solver') action = '<p class="small muted">작업이 끝나면 결과물을 제출하세요. 검산표를 함께 내면 검수가 빨라요.</p><button class="block" id="deliver">결과물 제출하기</button>';
      else if (isOwner) action = `<p class="small">🔐 이제 <b>원본 파일</b>을 해결사에게 보내세요. 대금이 예치된 거래에서만 원본 공유를 권해요.</p><p class="small muted">${esc(user(d.solverId).name)}님이 작업 중이에요.</p><button class="small line" id="deliver">데모: 해결사가 결과물 제출</button>`;
    }
    const files = d.files && d.files.length ? `<ul class="files">${d.files.map((f) => `<li>📄 ${esc(f)}</li>`).join('')}</ul>` : '';
    if (d.status === 'delivered' && isOwner && S.role === 'requester') {
      const all = d.checked.every(Boolean);
      action = `
        <p class="small"><b>받은 결과물</b></p>${files}
        <p class="small">파일을 열어 완료 기준을 하나씩 확인해주세요. 모두 확인되면 정산할 수 있어요.</p>
        <ul class="checklist">${p.criteria.map((c, i) => `<li><label class="ck"><input type="checkbox" data-ck="${i}" ${d.checked[i] ? 'checked' : ''}> ${esc(c)}</label></li>`).join('')}</ul>
        <div class="row gap"><button class="ghost" id="rework">수정 요청</button><button class="grow" id="approve" ${all ? '' : 'disabled'}>확인하고 정산하기</button></div>`;
    }
    if (d.status === 'delivered' && iAmSolver && S.role === 'solver') action = `${files}<p class="small muted">의뢰인이 완료 기준을 확인하고 있어요.</p>`;
    if (d.status === 'done') {
      action = `
        ${files}
        <div class="kv"><span>결제 금액</span><b>${won(d.amount)}</b></div>
        <div class="kv"><span>수수료 (${D.FEE_RATE * 100}%)</span><b>-${won(d.fee)}</b></div>
        <div class="kv"><span>해결사 정산액</span><b>${won(d.amount - d.fee)}</b></div>
        <p class="small muted">사후 관리: ${esc(x.care || '없음')}</p>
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
    if (dv) dv.addEventListener('click', () => {
      d.files = deliverables(p, S.proposals.find((y) => y.id === d.proposalId));
      d.status = 'delivered'; p.status = 'delivered'; save(); rer(); toast('결과물이 제출됐어요');
    });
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
    const sel = { tools: [], care: '2주 무상 수정' };
    view.innerHTML = `
      <a href="#/p/${p.id}" class="muted small">← 문제로</a>
      <h1>해결 방법 제안</h1>
      <div class="card soft"><b>${esc(p.title)}</b><p class="small muted">${esc(p.answers.tool || '')} · ${esc(p.answers.size || '')} · ${esc(p.answers.freq || '')}</p><p class="small muted">완료 기준: ${p.criteria.map(esc).join(' / ')}</p></div>
      ${planView(p)}
      <label for="hl">한 줄 제안 — "이렇게 해보면 어때요?"</label>
      <input id="hl" placeholder="예: 파워쿼리로 폴더 합치기를 걸어두면 어때요?" maxlength="80">
      <label for="ap">어떻게 풀 건가요?</label>
      <textarea id="ap" placeholder="원인을 어떻게 보는지, 어떤 방법으로 풀지, 의뢰인이 완성 후 무엇을 하면 되는지"></textarea>
      <label>쓸 도구 (여러 개 선택)</label>
      <div class="chips" id="tools">${D.tools.map((t) => `<button class="chip" data-tool="${t.id}">${t.name}${t.easy ? '' : ' ⚙️'}</button>`).join('')}</div>
      <p class="small muted">⚙️ 표시는 의뢰인이 직접 고치기 어려운 도구예요.${p.answers.users ? ` 이 파일은 "${esc(p.answers.users)}"가 써요.` : ''}</p>
      <label for="st">진행 단계 (한 줄에 하나)</label>
      <textarea id="st" class="short" placeholder="파일 구조 확인 (반나절)\n수식·자동화 (2일)\n검산표 + 사용법 영상"></textarea>
      <label>사후 관리</label>
      <div class="chips" id="care">${D.care.map((c) => `<button class="chip ${sel.care === c ? 'on' : ''}" data-care="${c}">${c}</button>`).join('')}</div>
      <div class="row gap">
        <div class="grow"><label for="pr">금액 (원)</label><input id="pr" type="number" step="10000" min="0" value="${Math.round((p.budget[0] + p.budget[1]) / 2 / 10000) * 10000}"></div>
        <div class="grow"><label for="dy">기간 (일)</label><input id="dy" type="number" min="1" value="5"></div>
      </div>
      <p class="small muted" id="payout"></p>
      <div class="footer-bar"><button class="block" id="send">제안 보내기</button></div>`;
    $$('[data-tool]', view).forEach((b) => b.addEventListener('click', () => {
      const t = b.dataset.tool;
      sel.tools = sel.tools.includes(t) ? sel.tools.filter((x) => x !== t) : [...sel.tools, t];
      b.classList.toggle('on', sel.tools.includes(t));
    }));
    $$('[data-care]', view).forEach((b) => b.addEventListener('click', () => {
      sel.care = b.dataset.care;
      $$('[data-care]', view).forEach((x) => x.classList.toggle('on', x === b));
    }));
    const pr = $('#pr');
    const pay = () => { const v = +pr.value || 0; $('#payout').textContent = `의뢰인 예산 ${man(p.budget[0])}~${man(p.budget[1])} · 선택되면 수수료 ${D.FEE_RATE * 100}% 제외 ${won(v * (1 - D.FEE_RATE))} 정산`; };
    pr.addEventListener('input', pay); pay();
    $('#send').addEventListener('click', () => {
      const headline = $('#hl').value.trim(), approach = $('#ap').value.trim();
      const steps = $('#st').value.split('\n').map((s) => s.trim()).filter(Boolean);
      if (!headline) return toast('한 줄 제안을 적어주세요');
      if (approach.length < 20) return toast('해결 방법을 조금 더 적어주세요');
      if (!sel.tools.length) return toast('쓸 도구를 하나 이상 골라주세요');
      S.proposals.push({ id: uid('x'), problemId: p.id, solverId: 'me', createdAt: new Date().toISOString(), headline, approach, steps, tools: sel.tools, care: sel.care, price: +pr.value || 0, days: +$('#dy').value || 1 });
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
      S = fresh(); rawSheet = null; save(); render(); toast('초기화했어요');
    });
  }

  // ---------- 소개 ----------
  function about() {
    view.innerHTML = `
      <h1>하우어바웃은요</h1>
      <div class="card">
        <p class="howabout">엑셀 문제를 올리면, 해결 방법이 옵니다.</p>
        <p>함수 이름을 몰라서 검색도 못 하는 문제, 재능마켓에서 "엑셀 작업"을 사기엔 뭘 사야 할지 모르는 문제를 위한 곳이에요. 해결사는 가격표가 아니라 <b>해결 방법</b>으로 경쟁합니다.</p>
      </div>
      <h2 class="sec">흐름</h2>
      <ol class="flow">
        <li><b>상황 적기</b> — 5가지 유형 중 하나를 고르고 겪는 일을 적어요</li>
        <li><b>파일 진단</b> — 파일을 올리면 중복·빈 칸·섞인 형식을 찾아주고, 개인정보는 가려서 구조만 보여줘요</li>
        <li><b>완료 기준</b> — "합계가 원본과 같다"처럼 확인할 수 있는 기준을 미리 정해요 (진단 결과에서 추천)</li>
        <li><b>How about 제안</b> — 해결 방법·도구·사후 관리·금액을 비교해 골라요</li>
        <li><b>대금 예치 후 원본 공유</b> — 원본 파일은 거래가 확정된 해결사에게만 보내요</li>
        <li><b>검수 후 정산</b> — 결과물로 완료 기준을 다 확인해야 정산돼요 (수수료 ${D.FEE_RATE * 100}%)</li>
      </ol>
      <a class="btn block ghostlink" href="solvers.html">엑셀 잘하세요? 해결사 사전 등록 →</a>
      <h2 class="sec">왜 엑셀·데이터부터?</h2>
      <div class="card soft small">
        <p>• <b>검수하기 쉬움</b>: 합계·오류·중복처럼 숫자로 확인할 수 있어 완료 기준 분쟁이 적어요</p>
        <p>• <b>문제 정의가 어려움</b>: 의뢰인은 "VLOOKUP"을 몰라도 "합치는 데 하루 걸린다"는 알아요. 하우어바웃이 그 사이를 메워요</p>
        <p>• <b>반복 수요</b>: 매월·매주 반복되는 일이라 자동화 가치가 분명하고, 사후 관리로 재거래가 생겨요</p>
        <p>• <b>파일이 곧 문제 설명</b>: 파일 진단으로 설명 부담을 줄일 수 있어요</p>
      </div>
      <h2 class="sec">프로토타입의 한계</h2>
      <div class="card soft small">
        <p>• 결제·로그인·서버·실제 파일 전송은 없어요. 데이터는 이 브라우저에만 저장돼요.</p>
        <p>• .xlsx는 첫 번째 시트만, 최대 2,000행까지 진단해요. 예전 .xls는 못 읽어요.</p>
        <p>• 개인정보 감지는 열 이름·값 형태로 추정해요. 공유 전에 미리보기를 꼭 확인하세요.</p>
      </div>`;
  }

  render();
})();
