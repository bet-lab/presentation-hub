/** 라이브러리가 쓰는 장면을 찾는다. 출처가 장면인 항목은 타일에 그 장면의 지금 그림을 쓰므로, 장면을 지우면 그림도 없어진다. */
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

/**
 * 항목, 묶음, 취향 메모의 원문에서 장면을 적은 자리를 깊이와 상관없이 모두 센다. 형식이 틀린 파일도 센다. JSON으로 읽지 못한 파일은 장면을
 * 쓰는지 알 수 없으므로 그 경로를 준다.
 */
export function sceneSources(files: readonly ReferenceFile[]):
	{ ok: true; uses: { scene: string; kind: string; title: string }[] } | { ok: false; path: string } {
	const uses: { scene: string; kind: string; title: string }[] = [];
	for (const { path, bytes } of files) {
		const [, folder, id] = /^library\/(items|sets|statements)\/([^/]+)\.json$/.exec(path) ?? [];
		if (!folder) continue;
		const scenes = new Set<string>();
		try {
			const raw: unknown = JSON.parse(new TextDecoder().decode(bytes), (key, value: unknown) => {
				if (typeof value !== 'string') return value;
				const scene = key === 'scene' ? value : key === 'how' ? sceneOf(value) : null;
				if (scene !== null) scenes.add(scene);
				return value;
			});
			for (const scene of scenes) uses.push({ scene, ...called(folder, id, raw) });
		} catch {
			return { ok: false, path };
		}
	}
	return { ok: true, uses };
}
