// 실행: node howabout/tests/run.js            (전체)
//       node howabout/tests/run.js sheet       (이름에 'sheet'가 들어간 묶음만)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./harness');

const only = process.argv.slice(2);
for (const f of fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).sort()) require(path.join(__dirname, f));
run({ only: only.length ? only : null }).then(({ fail }) => process.exit(fail ? 1 : 0));
