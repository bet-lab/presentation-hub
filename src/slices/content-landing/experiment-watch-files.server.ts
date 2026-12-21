/** 파일 본문을 열지 않고 Git에서 보이는 일반 파일의 바뀜만 감지한다. */
import { lstatSync, realpathSync, watch } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { gitBytes } from '../../platform/git.server.ts';
import { WritePath } from './write.values.ts';

/** 사라진 실험의 상위 리포나 같은 이름의 링크를 따라가서 감시하지 않는다. */
function checkRoot(root: string) {
	if (realpathSync.native(root) !== root || !lstatSync(join(root, '.git')).isFile()) {
		throw new Error('실험의 경로가 달라졌습니다.');
	}
}

/** 추적 여부가 바뀌어도 파일 자체가 같으면 저장 뒤에 또 저장하지 않는다. */
async function snapshot(root: string): Promise<Map<string, string>> {
	checkRoot(root);
	const output = await gitBytes(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
	checkRoot(root);
	const paths = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(output).split('\0');
	const result = new Map<string, string>();
	for (const name of paths) {
		if (!WritePath.parse(name)) continue;
		const file = join(root, name);
		const dir = dirname(file);
		try {
			if (realpathSync.native(dir).normalize('NFC') !== dir.normalize('NFC')) continue;
			const s = lstatSync(file, { bigint: true, throwIfNoEntry: false });
			if (s) result.set(name, [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeNs, s.ctimeNs].join(':'));
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))) throw error;
		}
	}
	return result;
}

/**
 * macOS와 Windows는 운영체제의 재귀 감시를 쓰고, Linux는 이름 변경으로 끊긴 파일을 놓치지 않게 훑는다.
 * 감시 알림이 합쳐지거나 빠져도 다시 확인한다. 훑기를 겹치지 않게 하고 종료 뒤에는 콜백을 호출하지 않는다.
 */
export function watchExperimentFiles(
	root: string, changed: () => void, failed: (error: unknown) => void, retain: (task: Promise<void>) => void
): () => void {
	let last: Map<string, string> | undefined;
	let closed = false;
	let reading = false;
	let again = false;

	/** 알림 도중에 또 바뀌면 마지막 훑기까지 기다린다. */
	function refresh() {
		if (closed) return;
		if (reading) {
			again = true;
			return;
		}
		reading = true;
		retain(snapshot(root).then((next) => {
			if (closed) return;
			if (!last || next.size !== last.size || [...next].some(([key, value]) => last?.get(key) !== value)) changed();
			last = next;
		}).catch((error: unknown) => {
			if (!closed) failed(error);
		}).finally(() => {
			reading = false;
			if (again) {
				again = false;
				refresh();
			}
		}));
	}

	checkRoot(root);
	const native = process.platform === 'darwin' || process.platform === 'win32';
	const watcher = native ? watch(root, { recursive: true, persistent: false }, (_, name) => {
		if (!name || WritePath.parse(name.split(sep).join('/'))) refresh();
	}) : undefined;
	watcher?.on('error', (error) => { if (!closed) failed(error); });
	const poll = setInterval(refresh, native ? 30_000 : 500);
	poll.unref();
	refresh();
	return () => {
		closed = true;
		clearInterval(poll);
		watcher?.close();
	};
}
