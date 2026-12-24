// 하우어바웃 테스트 — 외부 의존성 없는 최소 실행기 (node만 필요)
'use strict';
const assert = require('node:assert/strict');

const suites = [];
let current = null;

function suite(name, fn) {
  current = { name, tests: [], before: null, after: null };
  suites.push(current);
  fn();
  current = null;
}
const test = (name, fn) => current.tests.push({ name, fn });
const before = (fn) => { current.before = fn; };
const after = (fn) => { current.after = fn; };

async function run({ only } = {}) {
  let pass = 0, fail = 0;
  const failures = [];
  for (const s of suites) {
    if (only && !only.some((o) => s.name.includes(o))) continue;
    console.log(`\n▶ ${s.name}`);
    let ctx = {};
    try { if (s.before) ctx = (await s.before()) || {}; }
    catch (e) {
      console.log(`  ✗ (준비 실패) ${e.message}`);
      fail += s.tests.length;
      failures.push(`${s.name} › 준비 실패: ${e.message}`);
      continue;
    }
    for (const t of s.tests) {
      try { await t.fn(ctx); pass++; console.log(`  ✓ ${t.name}`); }
      catch (e) {
        fail++;
        const msg = (e && e.message ? e.message : String(e)).split('\n').slice(0, 6).join('\n      ');
        console.log(`  ✗ ${t.name}\n      ${msg}`);
        failures.push(`${s.name} › ${t.name}`);
      }
    }
    try { if (s.after) await s.after(ctx); } catch (e) { console.log(`  (정리 실패) ${e.message}`); }
  }
  console.log(`\n합계 ${pass + fail}개 · 통과 ${pass} · 실패 ${fail}`);
  if (failures.length) console.log('실패 목록:\n  - ' + failures.join('\n  - '));
  return { pass, fail };
}

module.exports = { suite, test, before, after, run, assert };
