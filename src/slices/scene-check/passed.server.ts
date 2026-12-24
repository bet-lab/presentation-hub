/** 이미 통과한 장면·테마·캔버스를 다시 그리지 않게 한다. 기록은 캐시다. 읽거나 쓰지 못하면 더 그릴 뿐 검사는 그대로 끝난다. */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DeckJson, ManifestJson } from './check.wire.ts';

/** 검사의 규칙이나 촬영용 브라우저의 실행 옵션, 촬영 순서, 화면을 비교하는 방법을 바꾸면 올린다. 앞 판의 검사로 통과한 기록을 쓰지 않는다. */
export const CHECK_VERSION = 'scene-check-v1';

/** 통과한 기록. 쓰기를 검사하는 서버만 준다. */
export type PassRecord = { read(): Promise<ReadonlySet<string>>; add(keys: readonly string[]): Promise<void> };

const signatureOf = (list: readonly [string, string][] | undefined, name: string) =>
	list?.find(([id]) => id === name)?.[1];

/** 그림 하나를 정하는 내용의 입력. 미리보기와 멈춤점, 캔버스는 덱에 들어 있다. 서명이 하나라도 없으면 null이다. */
export function drawingInput(manifest: ManifestJson, deck: DeckJson): string | null {
	const { bake, themes, drawing } = manifest.signatures ?? {};
	const scenes = deck.segments.map(({ scene }) => signatureOf(drawing?.scenes, scene));
	const theme = signatureOf(themes, deck.theme);
	return bake && drawing && theme && scenes.every(Boolean) ? JSON.stringify([bake, drawing.player, theme, scenes, deck]) : null;
}

export const passKey = (browser: string, input: string, version = CHECK_VERSION): string =>
	createHash('sha256').update(JSON.stringify([version, browser, input])).digest('hex');

// 장면 50개, 테마 8벌, 캔버스 둘이면 한 판에 800개다. 열쇠 하나가 65바이트라 파일은 1.3MB를 넘지 않는다.
const LIMIT = 20_000;
const KEY = /^[0-9a-f]{64}$/;

/** 캐시 폴더의 파일 하나에 최근에 통과한 열쇠부터 한 줄에 하나씩 적는다. 넘친 만큼 오래된 것부터 빠진다. 폴더가 없으면 늘 빈 기록이다. */
export function createPassRecord(cacheDir: string | undefined, limit = LIMIT): PassRecord {
	if (!cacheDir) return { read: async () => new Set(), add: async () => undefined };
	const file = join(cacheDir, 'scene-passes.txt');
	const read = async (): Promise<ReadonlySet<string>> => {
		try {
			const info = await lstat(file);
			if (!info.isFile() || info.size > LIMIT * 65 * 2) return new Set();
			return new Set((await readFile(file, 'utf8')).split('\n').filter((line) => KEY.test(line)));
		} catch {
			return new Set();
		}
	};
	return {
		read,
		/** 두 허브가 함께 쓰면 나중 것이 남는다. 잃은 열쇠는 다음에 한 번 더 그린다. */
		async add(keys) {
			if (keys.length === 0) return;
			const temporary = `${file}.${randomUUID()}.tmp`;
			try {
				await mkdir(cacheDir, { recursive: true });
				const all = [...new Set([...keys, ...await read()])].slice(0, limit);
				await writeFile(temporary, all.join('\n') + '\n', { flag: 'wx' });
				await rename(temporary, file);
			} catch {
				await unlink(temporary).catch(() => undefined);
				console.warn('[scene-check] 통과한 그림의 기록을 남기지 못했다. 다음 검사가 다시 그린다');
			}
		}
	};
}
