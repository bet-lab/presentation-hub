/**
 * 그림을 정하는 코드에 오래 가는 이름을 붙인다. 썸네일의 서명은 묶은 파일의 서명 대신 이 이름을 쓴다.
 *
 * 묶은 파일의 서명은 다른 장면을 더하기만 해도 함께 쓰는 청크를 따라 거의 모두 바뀐다. 묶기 전 모듈의 서명(DrawingSignaturesJson)은 그 장면이
 * 닿는 코드가 달라질 때만 바뀌지만 방금 묶은 세대에만 있고, 허브의 코드가 달라지면 굽기 코드의 서명과 함께 바뀐다. 둘 가운데 하나라도 앞에서
 * 이름을 붙인 것과 같으면 그림도 같으므로 그 이름을 잇는다. 둘 다 처음이면 묶은 파일의 서명이 새 이름이다.
 *
 * 세대 목록에는 적지 않는다. 같은 id 의 세대라도 이름은 허브마다 다르고, 적으면 반영할 때 세대 파일이 서로 달라 거절된다. 표는 캐시다. 읽거나 쓰지
 * 못하면 그림을 한 번 더 찍을 뿐이다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DrawingSignaturesJson, RenderSignatures } from './generation.values.ts';

/** 캐시 폴더에 두는 표의 이름. 첫 줄은 나머지의 해시이고, 그 뒤로 한 줄에 서명과 그 코드의 이름을 적는다. 최근에 쓴 것이 뒤에 온다. */
export const PICTURE_CODES = 'picture-codes.txt';
// 장면 400개면 세대마다 묶음의 서명이 400개까지 는다. 스무 세대쯤을 기억하고, 파일은 1.1MB 를 넘지 않는다.
const LIMIT = 8_000;
const LINE = /^([0-9a-f]{64}) ([0-9a-f]{64})$/;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** 굽기 코드의 서명에는 묶는 도구의 판과 설정이 들어 있다. 이것까지 같아야 같은 모듈에서 같은 그림이 나온다. */
const unbundled = (bake: string, signature: string): string =>
	sha256(JSON.stringify(['drawing', bake, signature]));

/** 손상된 표에서 이름을 잘못 이으면 틀린 그림이 나간다. 해시가 맞지 않으면 처음부터 다시 적는다. */
function readTable(file: string): Map<string, string> {
	try {
		const text = readFileSync(file, 'utf8');
		const head = text.indexOf('\n') + 1;
		if (text.slice(0, head) !== sha256(text.slice(head)) + '\n') return new Map();
		return new Map(text.slice(head).split('\n').flatMap((line): [string, string][] => {
			const [, signature, code] = LINE.exec(line) ?? [];
			return signature && code ? [[signature, code]] : [];
		}));
	} catch {
		return new Map();
	}
}

/** 두 허브가 함께 쓰면 나중 것이 남는다. 잃은 줄의 그림은 한 번 더 찍는다. */
function writeTable(cacheDir: string, table: ReadonlyMap<string, string>): void {
	const file = join(cacheDir, PICTURE_CODES);
	const temporary = `${file}.${randomUUID()}.tmp`;
	try {
		mkdirSync(cacheDir, { recursive: true });
		const lines = [...table].slice(-LIMIT).map((line) => line.join(' ') + '\n').join('');
		writeFileSync(temporary, sha256(lines) + '\n' + lines, { flag: 'wx' });
		renameSync(temporary, file);
	} catch (error) {
		// 반영이 끝난 뒤에도 부르므로 정리까지 실패해도 던지지 않는다.
		try {
			rmSync(temporary, { force: true });
		} catch { /* 캐시 폴더가 폴더가 아니면 남은 임시 파일도 없다 */ }
		console.warn('그림 코드의 이름을 남기지 못했다. 다음 세대에서 그림을 다시 찍을 수 있다', error);
	}
}

/**
 * 세대 하나의 플레이어와 장면마다의 이름. 이 세대에서 알게 된 서명도 표에 적어, 다음 세대와 다시 켠 서버가 잇게 한다. drawing 은 방금 묶은
 * 세대에만 있다.
 */
export function pictureCodes(cacheDir: string, signatures: RenderSignatures, drawing?: DrawingSignaturesJson): DrawingSignaturesJson {
	const table = readTable(join(cacheDir, PICTURE_CODES));
	const sources = new Map(drawing?.scenes);
	const nameOf = (bundle: string, source: string | undefined): string => {
		const known = source === undefined ? [bundle] : [bundle, unbundled(signatures.bake, source)];
		// 묶은 파일이 같으면 바이트가 같다. 모듈의 서명보다 먼저 본다
		const code = known.map((signature) => table.get(signature)).find((name) => name !== undefined) ?? bundle;
		for (const signature of known) {
			table.delete(signature);
			table.set(signature, code);
		}
		return code;
	};
	const codes = {
		player: nameOf(signatures.player, drawing?.player),
		scenes: signatures.scenes.map(([scene, bundle]): [string, string] => [scene, nameOf(bundle, sources.get(scene))])
	};
	writeTable(cacheDir, table);
	return codes;
}
