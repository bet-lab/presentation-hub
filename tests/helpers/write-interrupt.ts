import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

// --import로 띄운 시험 서버 하나만, 실제 파일을 옮기거나 지운 시스템 호출 직후에 멈춘다.
const renamed = process.env.PH_INTERRUPT_AFTER_RENAME;
const removed = process.env.PH_INTERRUPT_AFTER_REMOVE;
if ((renamed || removed) && process.env.NODE_ENV === 'test') {
	const stop = () => process.kill(process.pid, 'SIGKILL');
	const { renameSync, rmdirSync, unlinkSync } = fs;
	fs.renameSync = (from, to) => {
		renameSync(from, to);
		if (to === renamed) stop();
	};
	fs.unlinkSync = (path) => {
		unlinkSync(path);
		if (path === removed) stop();
	};
	fs.rmdirSync = (path) => {
		rmdirSync(path);
		if (path === removed) stop();
	};
	syncBuiltinESMExports();
}
