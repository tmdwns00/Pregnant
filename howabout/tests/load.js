// 브라우저용 스크립트(sheet.js, directions.js, data.js)와 Apps Script(Code.gs)를 node:vm으로 불러온다
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// window.HA_* 를 만드는 스크립트들을 한 컨텍스트에서 실행
function loadBrowser(files) {
  const window = {};
  const ctx = vm.createContext({ window, TextDecoder, Response, Blob, DecompressionStream, console });
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return window;
}

// sheet.js의 read()에 넘길 File 흉내
function fakeFile(name, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  return { name, size: buf.length, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
}

module.exports = { ROOT, read, loadBrowser, fakeFile };
