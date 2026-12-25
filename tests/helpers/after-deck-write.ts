/** 명령이 첫 덱 파일을 놓자마자 파일 하나를 바꾼다. 두 덱을 쓰는 사이에 끼어든 편집이나 인수를 만든다. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { PH_AFTER_WRITE_FILE: file = '', PH_AFTER_WRITE_TEXT: text = '' } = process.env;
const rename = fs.renameSync;
let done = false;
fs.renameSync = (from, to) => {
	rename(from, to);
	if (done || !String(to).endsWith('deck.json')) return;
	done = true;
	fs.writeFileSync(file, text);
};
syncBuiltinESMExports();
