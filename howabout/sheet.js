// 하우어바웃 — 브라우저 안에서만 엑셀(.xlsx)·CSV를 읽고, 자동 진단하고, 개인정보를 가린다.
// 외부 라이브러리 없이 동작한다 (xlsx는 zip이므로 DecompressionStream으로 직접 푼다).
// 원본 파일은 어디에도 보내지 않는다. 문제 카드에는 가린 미리보기와 통계만 남는다.
(() => {
  'use strict';
  const MAX_ROWS = 2000; // 진단에 쓰는 최대 행 수

  // ---------- zip ----------
  async function unzip(buf, wanted) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('엑셀 파일 구조를 읽을 수 없어요');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = {};
    const dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
      p += 46 + nlen + elen + clen;
      if (!wanted(name)) continue;
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, csize);
      if (method === 0) out[name] = dec.decode(data);
      else if (method === 8) out[name] = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    return out;
  }

  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const colIndex = (ref) => {
    const m = /^([A-Z]+)/.exec(ref || '');
    if (!m) return -1;
    return [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  };

  async function readXlsx(buf) {
    const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(n));
    const wb = xml(files['xl/workbook.xml'] || '');
    const sheets = [...wb.getElementsByTagName('sheet')].map((s) => ({ name: s.getAttribute('name'), rid: s.getAttribute('r:id') }));
    let target = 'xl/worksheets/sheet1.xml';
    if (sheets[0] && files['xl/_rels/workbook.xml.rels']) {
      const rel = [...xml(files['xl/_rels/workbook.xml.rels']).getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === sheets[0].rid);
      if (rel) target = 'xl/' + rel.getAttribute('Target').replace(/^\/?xl\//, '').replace(/^\//, '');
    }
    const shared = files['xl/sharedStrings.xml']
      ? [...xml(files['xl/sharedStrings.xml']).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join(''))
      : [];
    const sheetXml = files[target] || Object.entries(files).find(([k]) => k.startsWith('xl/worksheets/'))?.[1];
    if (!sheetXml) throw new Error('시트를 찾을 수 없어요');
    const doc = xml(sheetXml);
    const rowsEl = doc.getElementsByTagName('row');
    const rows = [];
    for (let r = 0; r < rowsEl.length && rows.length < MAX_ROWS + 1; r++) {
      const row = [];
      for (const c of rowsEl[r].getElementsByTagName('c')) {
        const i = colIndex(c.getAttribute('r'));
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        let val = v;
        if (t === 's') val = shared[+v] ?? '';
        else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        row[i >= 0 ? i : row.length] = val;
      }
      const vals = Array.from(row, (x) => x ?? '');
      if (vals.some((x) => String(x).trim() !== '')) rows.push(vals); // 서식만 있는 빈 행은 버린다 (CSV와 같은 기준)
    }
    return { sheetNames: sheets.map((s) => s.name), rows, totalRows: rowsEl.length };
  }

  // ---------- csv ----------
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, ''); }
    catch (e) { return new TextDecoder('euc-kr').decode(buf); } // 한국어 엑셀이 저장한 CSV
  }
  function parseCsv(text) {
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }

  async function read(file) {
    const buf = await file.arrayBuffer();
    if (/\.xlsx$/i.test(file.name)) return readXlsx(buf);
    if (/\.(csv|txt)$/i.test(file.name)) {
      const all = parseCsv(decodeText(buf));
      return { sheetNames: [], rows: all.slice(0, MAX_ROWS + 1), totalRows: all.length };
    }
    if (/\.xls$/i.test(file.name)) throw new Error('예전 .xls 형식은 아직 못 읽어요. 엑셀에서 .xlsx로 다시 저장해 주세요');
    throw new Error('.xlsx 또는 .csv 파일을 올려주세요');
  }

  // ---------- 개인정보 감지·가리기 ----------
  const PII = [
    { kind: 'rrn', label: '주민번호', head: /주민|생년월일/, val: /^\d{6}-?[1-4]\d{6}$/ },
    { kind: 'phone', label: '전화번호', head: /전화|연락처|휴대|핸드폰|phone|tel|mobile/i, val: /^(01\d|0\d{1,2})-?\d{3,4}-?\d{4}$/ },
    { kind: 'email', label: '이메일', head: /메일|email/i, val: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ },
    { kind: 'account', label: '계좌번호', head: /계좌|account/i, val: null },
    { kind: 'addr', label: '주소', head: /주소|address/i, val: /(시|도)\s.+(구|군|시)\s/ },
    // 사람을 가리키는 말 + (명·이름·성명). '상품 이름'·'메뉴 이름'처럼 사람이 아닌 말 앞의 '이름'은 넣지 않는다
    { kind: 'name', label: '이름', head: /^((고객|회원|수강생|원생|학생|학부모|보호자|예약자|주문자|구매자|입금자|결제자|수령인|수령자|받는\s?(분|사람)|보내는\s?(분|사람)|담당자|직원)\s?(명|이름|성명)?|이름|성명|name|customer\s?name)$/i, val: null },
  ];
  function detectPii(header, sample) {
    const h = String(header).trim();
    for (const p of PII) if (p.head.test(h)) return p;
    const vals = sample.map((v) => String(v).trim()).filter(Boolean);
    if (vals.length < 2) return null;
    for (const p of PII) {
      if (!p.val) continue;
      if (vals.filter((v) => p.val.test(v)).length / vals.length >= 0.6) return p;
    }
    return null;
  }
  function mask(kind, v) {
    const s = String(v ?? '');
    if (!s.trim()) return s;
    if (kind === 'phone') {
      const m = s.replace(/^(\d{2,3})-?\d{3,4}-?(\d{4})$/, '$1-****-$2');
      if (m !== s) return m;
      // 띄어쓰기·국가번호·괄호 형식: 마지막 4자리만 남기고 숫자를 모두 가린다
      const n = (s.match(/\d/g) || []).length;
      let k = 0;
      return s.replace(/\d/g, (d) => (k++ < n - 4 ? '*' : d));
    }
    if (kind === 'email') return s.replace(/^(.)[^@]*@/, '$1***@');
    if (kind === 'rrn') return '******-*******';
    if (kind === 'account') return s.slice(0, 3) + '*'.repeat(Math.max(3, s.length - 3));
    if (kind === 'addr') return s.split(/\s+/).slice(0, 2).join(' ') + ' ***';
    if (kind === 'name') return s[0] + '*'.repeat(Math.max(1, s.length - 1));
    return '***';
  }

  // ---------- 자동 진단 ----------
  const isNum = (v) => /^-?[\d,]+(\.\d+)?$/.test(String(v).trim()) && String(v).trim() !== '';
  const isNumLike = (v) => /^[₩$]?\s?-?[\d,]+(\.\d+)?\s?(원|개|건|회|명|박스|kg|EA|ea|%)?$/.test(String(v).trim());
  const DATE_FORMATS = [
    ['2024-01-31', /^\d{4}-\d{1,2}-\d{1,2}$/], ['2024.01.31', /^\d{4}\.\s?\d{1,2}\.\s?\d{1,2}\.?$/], ['2024/01/31', /^\d{4}\/\d{1,2}\/\d{1,2}$/],
    ['1/31', /^\d{1,2}\/\d{1,2}$/], ['1월 31일', /^\d{1,2}월\s?\d{1,2}일$/], ['20240131', /^20\d{6}$/],
  ];

  function analyze(rows, totalRows) {
    const header = (rows[0] || []).map((h, i) => String(h).trim() || `열${i + 1}`);
    const body = rows.slice(1);
    const ncol = Math.max(header.length, ...body.map((r) => r.length));
    while (header.length < ncol) header.push(`열${header.length + 1}`);
    const cells = body.length * ncol;
    let blank = 0;
    const issues = [];
    const columns = header.map((name, ci) => {
      const vals = body.map((r) => r[ci] ?? '');
      const filled = vals.filter((v) => String(v).trim() !== '');
      blank += vals.length - filled.length;
      const nums = filled.filter(isNum).length;
      const pii = detectPii(name, filled.slice(0, 30));
      let type = 'text';
      if (filled.length && nums / filled.length >= 0.8) type = 'number';
      const fmts = DATE_FORMATS.filter(([, re]) => filled.some((v) => re.test(String(v).trim()))).map(([f]) => f);
      if (fmts.length && !pii) type = 'date';
      // 숫자 열에 글자가 섞임 (예: "1,200원", "-", "없음")
      if (filled.length >= 3 && nums / filled.length >= 0.6 && nums < filled.length) {
        const bad = filled.filter((v) => !isNum(v));
        issues.push({ kind: 'mixed', col: name, text: `'${name}' 열에 숫자가 아닌 값 ${bad.length}개 (예: ${[...new Set(bad)].slice(0, 2).map((x) => `"${String(pii ? mask(pii.kind, x) : x).slice(0, 10)}"`).join(', ')})` });
      } else if (filled.length >= 3 && filled.filter(isNumLike).length / filled.length >= 0.8 && nums / filled.length < 0.6) {
        issues.push({ kind: 'unit', col: name, text: `'${name}' 열이 "원·개" 같은 글자 때문에 계산되지 않아요` });
      }
      if (fmts.length > 1) issues.push({ kind: 'date', col: name, text: `'${name}' 열의 날짜 형식이 ${fmts.length}가지로 섞여 있어요 (${fmts.join(', ')})` });
      const blankRate = vals.length ? (vals.length - filled.length) / vals.length : 0;
      if (blankRate >= 0.2 && blankRate < 1) issues.push({ kind: 'blank', col: name, text: `'${name}' 열의 ${Math.round(blankRate * 100)}%가 비어 있어요` });
      const spaces = filled.filter((v) => typeof v === 'string' && v !== v.trim()).length;
      if (spaces >= 2) issues.push({ kind: 'space', col: name, text: `'${name}' 열에 앞뒤 공백이 있는 값 ${spaces}개 (같은 값이 다르게 인식될 수 있어요)` });
      return { name, type, pii: pii ? pii.kind : null, piiLabel: pii ? pii.label : null, masked: !!pii };
    });
    const seen = new Map();
    let dup = 0;
    body.forEach((r) => {
      const cellsOf = Array.from({ length: ncol }, (_, i) => String(r[i] ?? '').trim());
      if (cellsOf.every((c) => c === '')) return; // 완전히 빈 행은 중복으로 세지 않는다
      const k = JSON.stringify(cellsOf);
      if (seen.has(k)) dup++; else seen.set(k, 1);
    });
    if (dup) issues.unshift({ kind: 'dup', text: `완전히 같은 행이 ${dup}개 있어요` });
    const preview = body.slice(0, 5).map((r) => Array.from({ length: ncol }, (_, i) => String(r[i] ?? '')));
    return {
      columns, preview, dup,
      rows: Math.max(0, (totalRows || rows.length) - 1),
      sampled: body.length,
      blankRate: cells ? Math.round((blank / cells) * 100) : 0,
      issues: issues.slice(0, 8),
    };
  }

  // 공유용: 가리기로 한 열은 가린 값만 남긴다 (원본 값은 저장하지 않는다)
  function shareable(a, fileName) {
    return {
      fileName, rows: a.rows, blankRate: a.blankRate, dup: a.dup, issues: a.issues,
      columns: a.columns.map(({ name, type, pii, piiLabel, masked }) => ({ name, type, pii, piiLabel, masked })),
      preview: a.preview.map((r) => r.map((v, i) => (a.columns[i].masked ? mask(a.columns[i].pii || 'other', v) : v))),
    };
  }

  window.HA_SHEET = { read, analyze, shareable, mask };
})();
