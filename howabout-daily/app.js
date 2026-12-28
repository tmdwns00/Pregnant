(function () {
  "use strict";

  const KEY = "howabout-daily-v1";
  const $view = document.getElementById("view");
  const $top = document.getElementById("topbar");
  const $toast = document.getElementById("toast");

  // ---------- 상태 ----------
  function fresh() {
    return { issues: JSON.parse(JSON.stringify(window.HA_SEED)), metoo: {}, worked: {}, like: {}, mine: { issues: [], sols: [] } };
  }
  let S;
  try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch (e) { S = fresh(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

  const ui = { place: "all", sort: "hot" };

  // ---------- 유틸 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + "만" : n.toLocaleString("ko-KR"));
  const place = (id) => window.HA_PLACES.find((p) => p.id === id) || window.HA_PLACES[0];
  const issue = (id) => S.issues.find((i) => i.id === id);
  const uid = () => Math.random().toString(36).slice(2, 9);
  const score = (s) => s.worked * 3 + s.like;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => $toast.classList.remove("show"), 1800);
  }
  function setTop(html) { $top.innerHTML = html; }
  function setTab(name) {
    document.querySelectorAll(".tabbar a").forEach((a) => a.classList.toggle("on", a.dataset.tab === name));
  }
  function bestOf(i) {
    if (i.bestId) return i.solutions.find((s) => s.id === i.bestId);
    return null;
  }

  // ---------- 카드 ----------
  function card(i) {
    const p = place(i.place);
    const best = bestOf(i);
    const top = best || [...i.solutions].sort((a, b) => score(b) - score(a))[0];
    const status = best
      ? '<span class="badge-done">✓ 해결됨</span>'
      : i.solutions.length ? "" : '<span class="badge-open">답을 기다려요</span>';
    return `
      <a class="card" href="#issue-${i.id}">
        <div class="meta"><span class="tag">${p.icon} ${p.label}</span><span>${esc(i.ago)}</span></div>
        <h3>${esc(i.title)}</h3>
        ${top ? `<div class="best"><b>${best ? "💡 베스트 해결" : "👍 가장 많이 추천된 방법"}</b>${esc(top.body.length > 70 ? top.body.slice(0, 70) + "…" : top.body)}</div>` : ""}
        <div class="stats">
          <span class="${S.metoo[i.id] ? "hot" : ""}">🙋 나도요 ${num(i.metoo)}</span>
          <span>💬 해결법 ${i.solutions.length}</span>
          ${status}
        </div>
      </a>`;
  }

  // ---------- 홈 ----------
  function home(onlyOpen) {
    setTab(onlyOpen ? "open" : "home");
    setTop(onlyOpen
      ? '<h1>🙋 아직 답을 기다리는 불편함</h1>'
      : '<span class="logo">How<b>About</b></span><span class="sub">이런 건 어때요?</span>');

    let list = S.issues.filter((i) => ui.place === "all" || i.place === ui.place);
    if (onlyOpen) list = list.filter((i) => !i.bestId);
    if (ui.sort === "hot") list.sort((a, b) => b.metoo - a.metoo);
    if (ui.sort === "new") list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || S.issues.indexOf(a) - S.issues.indexOf(b));
    if (ui.sort === "few") list.sort((a, b) => a.solutions.length - b.solutions.length || b.metoo - a.metoo);

    const hero = onlyOpen
      ? `<div class="hero"><small>여기서 해결사가 탄생해요</small><p>많은 사람이 겪지만 아직 베스트 해결이 없는 불편함이에요. 당신의 요령을 들려주세요.</p></div>`
      : `<div class="hero"><small>오늘의 불편함</small><p>“${esc(S.issues[0].title)}”<br>${num(S.issues[0].metoo)}명이 나도 그렇다고 했어요.</p><a href="#issue-${S.issues[0].id}">해결법 보러 가기 →</a></div>`;

    $view.innerHTML = `
      ${hero}
      <div class="chips" role="tablist" aria-label="장소">
        ${window.HA_PLACES.map((p) => `<button class="chip ${ui.place === p.id ? "on" : ""}" data-place="${p.id}">${p.icon} ${p.label}</button>`).join("")}
      </div>
      <div class="seg">
        <button data-sort="hot" class="${ui.sort === "hot" ? "on" : ""}">공감순</button>
        <button data-sort="new" class="${ui.sort === "new" ? "on" : ""}">최신순</button>
        <button data-sort="few" class="${ui.sort === "few" ? "on" : ""}">답 적은 순</button>
      </div>
      ${list.length ? list.map(card).join("") : '<div class="empty">이 장소에는 아직 올라온 불편함이 없어요.<br>첫 번째로 올려 보세요!</div>'}
    `;
    $view.querySelectorAll("[data-place]").forEach((b) => b.onclick = () => { ui.place = b.dataset.place; render(); });
    $view.querySelectorAll("[data-sort]").forEach((b) => b.onclick = () => { ui.sort = b.dataset.sort; render(); });
  }

  // ---------- 상세 ----------
  function detail(id) {
    const i = issue(id);
    if (!i) { location.hash = ""; return; }
    setTab("");
    setTop(`<a class="back" href="#" aria-label="홈으로">←</a><h1>불편함</h1>`);
    const p = place(i.place);
    const isMine = S.mine.issues.includes(i.id);
    const sols = [...i.solutions].sort((a, b) => (b.id === i.bestId) - (a.id === i.bestId) || score(b) - score(a));

    $view.innerHTML = `
      <section class="issue">
        <div class="meta"><span class="tag">${p.icon} ${p.label}</span><span>${esc(i.author)} · ${esc(i.ago)}</span></div>
        <h2>${esc(i.title)}</h2>
        ${i.body ? `<p>${esc(i.body)}</p>` : ""}
        <button class="metoo ${S.metoo[i.id] ? "on" : ""}" id="metoo">🙋 나도 겪어요 · ${num(i.metoo)}</button>
      </section>
      <div class="sec-title">“이렇게 해보면 어때요?” <small>${i.solutions.length}개</small><span class="sort">검증 많은 순</span></div>
      ${sols.length ? sols.map((s) => sol(i, s, isMine)).join("") : '<div class="empty">아직 해결법이 없어요.<br>당신만의 요령이 첫 번째 답이 될 수 있어요 ✍️</div>'}
      <div class="composer">
        <form id="sf">
          <textarea id="st" rows="1" maxlength="300" placeholder="이렇게 해보면 어때요? (300자)" aria-label="해결법 쓰기"></textarea>
          <label><input type="checkbox" id="si"> 아이디어</label>
          <button class="btn" id="sb" disabled>등록</button>
        </form>
      </div>
    `;

    document.getElementById("metoo").onclick = () => {
      S.metoo[i.id] = !S.metoo[i.id];
      i.metoo += S.metoo[i.id] ? 1 : -1;
      save(); detail(id);
      if (S.metoo[i.id]) toast("공감했어요. 새 해결법이 오면 알려 드릴게요");
    };
    $view.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => {
      const s = i.solutions.find((x) => x.id === b.dataset.sid);
      const act = b.dataset.act;
      if (act === "pick") {
        i.bestId = i.bestId === s.id ? null : s.id;
        save(); detail(id);
        toast(i.bestId ? "베스트 해결로 골랐어요 🎉" : "채택을 취소했어요");
        return;
      }
      const k = i.id + ":" + s.id;
      S[act][k] = !S[act][k];
      s[act] += S[act][k] ? 1 : -1;
      save(); detail(id);
      if (act === "worked" && S.worked[k]) toast("‘해봤는데 됐어요’는 랭킹에 3배로 반영돼요");
    });

    const st = document.getElementById("st"), sb = document.getElementById("sb");
    st.oninput = () => { sb.disabled = st.value.trim().length < 5; st.style.height = "auto"; st.style.height = st.scrollHeight + "px"; };
    document.getElementById("sf").onsubmit = (e) => {
      e.preventDefault();
      const body = st.value.trim();
      if (body.length < 5) return;
      const s = { id: "s" + uid(), author: "나", body, worked: 0, like: 0, ago: "방금", idea: document.getElementById("si").checked };
      i.solutions.push(s);
      S.mine.sols.push(i.id + ":" + s.id);
      save(); detail(id);
      toast("해결법을 올렸어요. 고마워요!");
    };
  }

  function sol(i, s, isMine) {
    const k = i.id + ":" + s.id;
    const best = i.bestId === s.id;
    return `
      <article class="sol ${best ? "is-best" : ""}">
        <div class="who"><b>${esc(s.author)}</b><span>· ${esc(s.ago)}</span>
          ${best ? '<span class="pill best">베스트 해결</span>' : ""}
          ${s.idea ? '<span class="pill idea">💡 아이디어</span>' : ""}
        </div>
        <p>${esc(s.body)}</p>
        <div class="acts">
          ${s.idea ? "" : `<button class="act worked ${S.worked[k] ? "on" : ""}" data-act="worked" data-sid="${s.id}">✅ 해봤는데 됐어요 ${num(s.worked)}</button>`}
          <button class="act like ${S.like[k] ? "on" : ""}" data-act="like" data-sid="${s.id}">👍 좋은 생각 ${num(s.like)}</button>
          ${isMine ? `<button class="act pick" data-act="pick" data-sid="${s.id}">${best ? "채택 취소" : "이걸로 채택"}</button>` : ""}
        </div>
      </article>`;
  }

  // ---------- 글쓰기 ----------
  const EXAMPLES = [
    "지하철에서 곧 내릴 사람을 몰라서 앉을 타이밍을 놓쳐요",
    "배달 음식이 문 앞에 왔는지 아직 오는 중인지 헷갈려요",
    "공용 세탁기가 언제 끝나는지 몰라 여러 번 왔다 갔다 해요",
  ];
  function write() {
    setTab("new");
    setTop('<h1>어떤 게 불편했어요?</h1>');
    $view.innerHTML = `
      <form id="wf">
        <div class="form-block">
          <label for="wt">불편했던 장면을 한 줄로</label>
          <p class="hint">“나만 그런가?” 싶은 것일수록 좋아요.</p>
          <input id="wt" class="field" maxlength="60" placeholder="예) 엘리베이터 닫힘 버튼, 누를지 말지 애매해요">
          <div class="count"><span id="wc">0</span>/60</div>
        </div>
        <div class="form-block">
          <label>어디서 겪었나요?</label>
          <div class="chips" style="flex-wrap:wrap">
            ${window.HA_PLACES.filter((p) => p.id !== "all").map((p, n) => `<button type="button" class="chip ${n === 0 ? "on" : ""}" data-wp="${p.id}">${p.icon} ${p.label}</button>`).join("")}
          </div>
        </div>
        <div class="form-block">
          <label for="wb">조금 더 자세히 <span style="color:var(--ink-3);font-weight:500">(선택)</span></label>
          <textarea id="wb" class="field" maxlength="300" placeholder="언제, 얼마나 자주, 지금은 어떻게 버티고 있는지 적어 주면 더 좋은 해결법이 와요."></textarea>
        </div>
        <div class="form-block">
          <label>이런 것도 올라와요</label>
          <div class="examples">${EXAMPLES.map((e) => `<button type="button" data-ex="${esc(e)}">“${esc(e)}”</button>`).join("")}</div>
        </div>
        <button class="btn block" id="wsub" disabled>불편함 올리기</button>
      </form>`;
    let wp = "subway";
    const wt = document.getElementById("wt"), wsub = document.getElementById("wsub");
    const sync = () => { document.getElementById("wc").textContent = wt.value.length; wsub.disabled = wt.value.trim().length < 8; };
    wt.oninput = sync;
    $view.querySelectorAll("[data-wp]").forEach((b) => b.onclick = () => {
      wp = b.dataset.wp;
      $view.querySelectorAll("[data-wp]").forEach((x) => x.classList.toggle("on", x === b));
    });
    $view.querySelectorAll("[data-ex]").forEach((b) => b.onclick = () => { wt.value = b.dataset.ex; sync(); wt.focus(); });
    document.getElementById("wf").onsubmit = (e) => {
      e.preventDefault();
      const i = { id: "i" + uid(), place: wp, title: wt.value.trim(), body: document.getElementById("wb").value.trim(), author: "나", ago: "방금", metoo: 1, views: 1, bestId: null, solutions: [], createdAt: Date.now() };
      S.issues.unshift(i);
      S.metoo[i.id] = true;
      S.mine.issues.push(i.id);
      save();
      location.hash = "issue-" + i.id;
      toast("올렸어요! 해결법이 달리면 알려 드릴게요");
    };
  }

  // ---------- 랭킹 ----------
  function rank() {
    setTab("rank");
    setTop('<h1>🏆 이번 주 해결사 랭킹</h1>');
    const hot = [...S.issues].sort((a, b) => b.metoo - a.metoo).slice(0, 5);
    $view.innerHTML = `
      <p style="color:var(--ink-2);font-size:13px;margin:0 2px 12px;line-height:1.5">‘해봤는데 됐어요’ 1개는 ‘좋은 생각’ 3개와 같은 점수예요. 실제로 통한 요령이 위로 올라가요.</p>
      ${window.HA_RANKERS.map((r, n) => `
        <div class="rank-row ${n < 3 ? "top" : ""}">
          <div class="rank-no">${n + 1}</div>
          <div><div class="nm">${esc(r.name)}</div><div class="bd">${r.badge} · 채택 ${r.adopted}회</div></div>
          <div class="sc">${r.ideas ? `<b style="color:var(--idea)">${r.ideas}</b>아이디어 추천` : `<b>${num(r.worked)}</b>명이 해결`}</div>
        </div>`).join("")}
      <div class="sec-title" style="margin-top:22px">🔥 이번 주 가장 공감받은 불편함</div>
      ${hot.map((i, n) => `<a class="mini" href="#issue-${i.id}"><span class="n">${n + 1}</span><span class="t">${esc(i.title)}</span><span class="c">🙋 ${num(i.metoo)}</span></a>`).join("")}
    `;
  }

  // ---------- 내 활동 ----------
  function me() {
    setTab("me");
    setTop('<h1>내 활동</h1>');
    const mine = S.issues.filter((i) => S.mine.issues.includes(i.id));
    const mySols = S.mine.sols.length;
    const helped = S.issues.reduce((a, i) => a + i.solutions.filter((s) => S.mine.sols.includes(i.id + ":" + s.id)).reduce((x, s) => x + s.worked, 0), 0);
    $view.innerHTML = `
      <div class="me-head">
        <div><b>${mine.length}</b>올린 불편함</div>
        <div><b>${mySols}</b>제안한 해결법</div>
        <div><b>${Object.values(S.metoo).filter(Boolean).length}</b>나도요</div>
      </div>
      <div class="hero" style="background:var(--ok)"><small style="color:#c9f2df">내 해결법의 효과</small><p>${helped ? `내 요령으로 ${helped}명이 해결했어요 🎉` : "해결법을 올리고 ‘해봤는데 됐어요’를 받으면 여기에 쌓여요."}</p></div>
      <div class="sec-title">내가 올린 불편함</div>
      ${mine.length ? mine.map(card).join("") : '<div class="empty">아직 올린 불편함이 없어요.<br>아래 ＋ 버튼으로 첫 불편함을 올려 보세요.</div>'}
      <div style="text-align:center"><button class="link-btn" id="reset">예시 데이터로 되돌리기</button></div>
    `;
    const rb = document.getElementById("reset");
    rb.onclick = () => {
      if (!rb.dataset.armed) { rb.dataset.armed = "1"; rb.textContent = "한 번 더 누르면 내 글과 반응이 모두 지워져요"; return; }
      S = fresh(); save(); render(); toast("처음 상태로 되돌렸어요");
    };
  }

  // ---------- 라우터 ----------
  function render() {
    const h = location.hash.replace(/^#/, "");
    const m = h.match(/^issue-(\w+)$/);
    if (m) detail(m[1]);
    else if (h === "new") write();
    else if (h === "open") home(true);
    else if (h === "rank") rank();
    else if (h === "me") me();
    else home(false);
  }
  window.addEventListener("hashchange", () => { render(); $view.scrollTop = 0; });
  render();
})();
