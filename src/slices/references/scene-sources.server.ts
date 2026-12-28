/** 라이브러리가 쓰는 장면을 찾는다. 출처가 장면인 항목은 타일에 그 장면의 지금 그림을 쓰므로, 장면을 지우면 그림도 없어진다. */
import { decodeFile } from './files.wire.ts';
import type { ReferenceFile } from './ports.ts';
import { excerpt } from './removal.wire.ts';
import { sceneOf } from './scene-sources.wire.ts';

const KINDS: Record<string, string> = { asset: '애셋', taste: '취향 캔버스' };

/** 화면이 부르는 종류와 이름이다. 이름을 읽을 수 없으면 파일 이름으로 부른다. */
function called(folder: string, id: string, raw: unknown) {
	const word = (key: string) => {
		const found: unknown = typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : null;
		return typeof found === 'string' && found.trim() ? found : id;
	};
	if (folder === 'sets') return { kind: '묶음', title: word('name') };
	if (folder === 'statements') return { kind: '취향 메모', title: excerpt(word('text')) };
	return { kind: KINDS[id.split('-')[0]] ?? '참고', title: word('title') };
}

/** 값 안의 scene 칸과, 출처로 장면을 적은 how 칸이다. */
function scenesIn(value: unknown, scenes = new Set<string>()): Set<string> {
	if (typeof value !== 'object' || value === null) return scenes;
	for (const [key, entry] of Object.entries(value)) {
		const scene = typeof entry !== 'string' ? null : key === 'scene' ? entry : key === 'how' ? sceneOf(entry) : null;
		if (scene === null) scenesIn(entry, scenes);
		else scenes.add(scene);
	}
	return scenes;
}

/**
 * 항목, 묶음, 취향 메모의 원문에서 장면을 적은 자리를 깊이와 상관없이 모두 센다. 형식이 틀린 파일도 센다. JSON으로 읽지 못했거나 같은 칸을 두
 * 번 적은 파일은 장면을 쓰는지 알 수 없으므로 그 경로를 준다. 까닭 목록과 허브 토큰에는 장면을 적는 칸이 없지만, 읽지 못하면 마찬가지로 알린다.
 */
export function sceneSources(files: readonly ReferenceFile[]):
	{ ok: true; uses: { scene: string; kind: string; title: string }[] } | { ok: false; path: string } {
	const uses: { scene: string; kind: string; title: string }[] = [];
	for (const { path, bytes } of files) {
		const [, folder, id] = /^library\/(?:(items|sets|statements)\/)?([^/]+)\.json$/.exec(path) ?? [];
		if (!id) continue;
		const read = decodeFile(path, bytes);
		if (!read.ok) return { ok: false, path };
		if (!folder) continue;
		for (const scene of scenesIn(read.value)) uses.push({ scene, ...called(folder, id, read.value) });
	}
	return { ok: true, uses };
}
