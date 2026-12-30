/**
 * 마지막으로 띄운 Chrome의 판을 실행 파일의 신원과 함께 캐시 폴더에 적는다. 실행 파일이 그대로면 Chrome을 띄우지 않고도 이미 찍어 둔
 * 그림의 열쇠를 만든다. 신원이 하나라도 다르거나 기록을 믿을 수 없으면 띄워서 판을 읽는다.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { volume } from '../../platform/volume.server.ts';

/** 변경 시각은 커널이 틱마다 한 번 재는 시계로 적혀, 실제로 바꾼 때보다 10ms쯤 이를 수 있다. */
const CLOCK_SLACK_MS = 100;

type CaptureBrowser = {
	version(): Promise<string>;
	/** 이미 떠 있거나 뜨는 중인지다. */
	running(): boolean;
	/** 지금 떠 있는 브라우저의 실행 파일이다. 알 수 없으면 null이다. */
	executable(): Promise<string | null>;
};

/** 판을 올리면 실행 파일이 새 파일로 바뀐다. macOS에서는 묶음의 정보 파일에도 판이 적힌다. */
async function identity(executable: string): Promise<{ text: string; changed: number }> {
	const paths = [executable, ...(executable.includes('.app/Contents/MacOS/') ? [join(dirname(dirname(executable)), 'Info.plist')] : [])];
	const stats = await Promise.all(paths.map((path) => stat(path, { bigint: true })));
	return {
		text: stats.map(({ dev, ino, size, mode, mtimeNs, ctimeNs }) => [volume(dev), ino, size, mode, mtimeNs, ctimeNs].join('-')).join(' '),
		changed: Math.max(...stats.map(({ ctimeMs }) => Number(ctimeMs)))
	};
}

export function browserVersion(cacheDir: string, engine: string, browser: CaptureBrowser): () => Promise<string> {
	const file = join(cacheDir, 'capture-browser-' + engine + '.json');
	let opening: Promise<string> | undefined;

	async function recorded(): Promise<string | null> {
		try {
			const saved: unknown = JSON.parse(await readFile(file, 'utf8'));
			if (!saved || typeof saved !== 'object' || !('executable' in saved) || !('identity' in saved) || !('version' in saved)) return null;
			const { executable, version } = saved;
			if (typeof executable !== 'string' || typeof version !== 'string' || !version.startsWith(engine + '/')) return null;
			return (await identity(executable)).text === saved.identity ? version : null;
		} catch {
			return null;
		}
	}

	/** 띄우기 시작한 뒤에 바뀐 실행 파일은 떠 있는 브라우저의 것이 아니므로 적지 않는다. 적지 못해도 다음에 다시 띄울 뿐이다. */
	async function open(): Promise<string> {
		const started = Date.now();
		const version = await browser.version();
		const temporary = file + '.' + randomUUID() + '.tmp';
		try {
			const executable = await browser.executable();
			const now = executable && await identity(executable);
			if (!now || now.changed >= started - CLOCK_SLACK_MS) return version;
			await mkdir(cacheDir, { recursive: true });
			await writeFile(temporary, JSON.stringify({ executable, identity: now.text, version }), { flag: 'wx', mode: 0o600 });
			await rename(temporary, file);
		} catch {
			await rm(temporary, { force: true }).catch(() => {});
		}
		return version;
	}

	return async () => {
		if (opening) return opening;
		if (browser.running()) return browser.version();
		const version = await recorded();
		if (version && !browser.running()) return version;
		return opening ??= open().finally(() => { opening = undefined; });
	};
}
