import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { startupVolume, volume, VolumeUnavailable } from '../../platform/volume.server.ts';
import { directoryStamp, usageHome } from './generation-use.server.ts';

type Tree = Map<string, string>;

function fileStamp(path: string, device = volume) {
	const stat = lstatSync(path, { bigint: true });
	if (!stat.isFile() || stat.nlink !== 1n || realpathSync(path) !== path) throw new Error('세대 파일이 바뀌었다');
	return [device(stat.dev), stat.ino, stat.birthtimeNs, stat.size, stat.ctimeNs].join('-');
}

/** 파일명은 디스크를 직접 훑어 얻는다. 기록에 든 경로를 파일 연산에 넘기지 않는다. */
function inventory(root: string, device = volume): Tree {
	const tree: Tree = new Map();
	const walk = (path: string) => {
		const stamp = directoryStamp(path, device);
		for (const entry of readdirSync(path, { withFileTypes: true })) {
			const child = join(path, entry.name);
			if (entry.isDirectory()) walk(child);
			else tree.set(relative(root, child), fileStamp(child, device));
		}
		tree.set(relative(root, path), stamp);
	};
	walk(root);
	return tree;
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** 빌더의 임시본이 실제로 게시된 경우에만 정리 대상으로 등록한다. 기존 캐시를 읽었다고 소유하지 않는다. */
export async function installGeneration(cacheDir: string, id: string, tmp: string) {
	if (!/^[a-f0-9]{16}$/.test(id)) throw new Error('게시할 수 없는 세대 이름이다');
	const home = await usageHome(cacheDir);
	const parent = join(cacheDir, 'generations');
	let text: string | undefined;
	try {
		const tree = inventory(tmp);
		text = JSON.stringify({
			cache: directoryStamp(cacheDir), home: directoryStamp(home), parent: directoryStamp(parent), id, files: Object.fromEntries(tree)
		});
	} catch (error) {
		if (!(error instanceof VolumeUnavailable)) throw error;
		// 발표는 열되 볼륨을 모르는 세대에는 자동 삭제 권한을 주지 않는다. 경로·링크 검사는 끝까지 한다.
		directoryStamp(parent, String);
		inventory(tmp, String);
	}
	await rename(tmp, join(parent, id));
	if (!text) return;
	// 목록 쓰기가 끊겨도 게시된 세대는 정상이다. 확인하지 못하는 자료는 자동 정리에서 제외한다.
	await writeFile(join(home, id + '-' + digest(text) + '.json'), text, { flag: 'wx', mode: 0o600 })
		.catch((error: unknown) => console.error('세대의 정리 목록을 남기지 못했다', error));
}

function matches(tree: Tree, files: object, partial: boolean) {
	if (!partial && tree.size !== Object.keys(files).length) return false;
	for (const [name, stamp] of tree) {
		if (!Object.hasOwn(files, name) || Reflect.get(files, name) !== stamp) return false;
	}
	return true;
}

/** 이름을 떼기 전에는 전체가, 중단 후에는 아직 남은 항목 모두가 게시 당시와 같아야 한다. */
export async function ownedGeneration(cache: string, home: string, id: string, hash: string) {
	const parent = join(cache, 'generations');
	const record = join(home, id + '-' + hash + '.json');
	const stamp = fileStamp(record);
	const text = await readFile(record, 'utf8');
	if (digest(text) !== hash) throw new Error('세대의 정리 목록이 바뀌었다');
	const raw: unknown = JSON.parse(text);
	// 원문 해시를 확인한 뒤에만 옛 목록의 공통 번호를 바꾼다. 각 inode·생성 시각·파일 내용 표시는 계속 대조한다.
	if (raw && typeof raw === 'object' && 'cache' in raw && typeof raw.cache === 'string') {
		const old = /^[1-9]\d{0,9}-/.exec(raw.cache)?.[0];
		const { dev } = lstatSync(cache, { bigint: true });
		if (old && startupVolume(dev)) {
			const restore = (stamp: unknown) => {
				if (typeof stamp !== 'string' || !stamp.startsWith(old)) throw new Error('세대의 장치 번호가 다르다');
				return volume(dev) + '-' + stamp.slice(old.length);
			};
			raw.cache = restore(raw.cache);
			if ('home' in raw) raw.home = restore(raw.home);
			if ('parent' in raw) raw.parent = restore(raw.parent);
			if ('files' in raw && raw.files && typeof raw.files === 'object') {
				raw.files = Object.fromEntries(Object.entries(raw.files).map(([name, value]) => [name, restore(value)]));
			}
		}
	}
	if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== id ||
		!('cache' in raw) || raw.cache !== directoryStamp(cache) || !('home' in raw) || raw.home !== directoryStamp(home) ||
		!('parent' in raw) || raw.parent !== directoryStamp(parent) ||
		!('files' in raw) || !raw.files || typeof raw.files !== 'object' || !Object.hasOwn(raw.files, 'manifest.json')) {
		throw new Error('세대의 정리 목록을 확인할 수 없다');
	}
	const files = raw.files;
	const source = join(parent, id);
	const retired = join(home, id + '-' + hash + '.retired');
	return (beforeDelete: () => void, cutoff: number): boolean => {
		beforeDelete();
		if (fileStamp(record) !== stamp || directoryStamp(parent) !== raw.parent) throw new Error('정리할 세대가 바뀌었다');
		if (!lstatSync(retired, { throwIfNoEntry: false })) {
			const current = lstatSync(source, { throwIfNoEntry: false });
			if (!current || directoryStamp(source) !== Reflect.get(files, '')) return false;
			if (current.mtimeMs >= cutoff) return false;
			if (!matches(inventory(source), files, false)) throw new Error('게시 뒤 달라진 세대다');
			beforeDelete();
			renameSync(source, retired);
		}
		const tree = inventory(retired);
		if (!matches(tree, files, true)) throw new Error('정리 중 바뀐 항목이 있다');
		// 폴더째 재귀 삭제하지 않는다. 추가 파일이 하나라도 생기면 빈 폴더 삭제가 실패한다.
		for (const [name, expected] of tree) {
			const path = join(retired, name);
			if (lstatSync(path).isDirectory()) {
				if (directoryStamp(path) !== expected) throw new Error('정리 중 폴더가 바뀌었다');
				rmdirSync(path);
			} else {
				if (fileStamp(path) !== expected) throw new Error('정리 중 파일이 바뀌었다');
				unlinkSync(path);
			}
		}
		// 실제 세대를 지운 뒤에 정리 기록만 지우지 못해도 이번 회차의 삭제 이력은 남긴다.
		try {
			if (fileStamp(record) === stamp) unlinkSync(record);
		} catch (error) {
			console.error('이미 정리한 세대의 목록을 지우지 못했다', error);
		}
		return true;
	};
}
