import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

// --import로 띄운 시험 서버 하나만, 실제 원문을 확보한 시스템 호출 직후에 멈춘다.
const target = process.env.PH_INTERRUPT_AFTER_RENAME;
if (target && process.env.NODE_ENV === 'test') {
	const rename = fs.renameSync;
	fs.renameSync = (from, to) => {
		rename(from, to);
		if (to === target) process.kill(process.pid, 'SIGKILL');
	};
	syncBuiltinESMExports();
}
