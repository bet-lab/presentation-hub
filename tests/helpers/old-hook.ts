/** 옛 판의 진단을 새 구현에 기대지 않고 만든다. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const stat = (path: string) => lstatSync(path, { bigint: true });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export function oldProof(route: { entry: string }, dev: bigint) {
	const { entry } = route;
	const location = (path: string) => {
		const s = stat(path);
		return [path, dev, s.ino, s.mode, s.uid, s.gid].map(String);
	};
	const dirs = [];
	for (let dir = dirname(entry); ; dir = dirname(dir)) {
		dirs.push(location(dir));
		if (dir === dirname(dir)) break;
	}
	const file = [dirs, location(entry), String(stat(entry).ctimeNs), hash(readFileSync(entry, 'utf8'))];
	const evidence = [1, process.getuid?.(), process.env.PATH, process.env.HOME, process.env.XDG_CONFIG_HOME,
		route, dirs, location(entry), String(stat(entry).ctimeNs), null, [file]];
	return Buffer.from(JSON.stringify([hash(JSON.stringify(evidence)), entry])).toString('base64url');
}
