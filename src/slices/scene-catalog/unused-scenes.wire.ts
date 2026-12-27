/**
 * 어느 덱, 버전, 최종본, 끝나지 않은 요청도 쓰지 않는 장면을 가린다. 쓰는 장면이 원본으로 삼거나 파일을 불러 쓰는 장면도 쓰는 것이다.
 * 판독기로 여는 대신 원문의 scene 칸을 모두 센다. 형식이 틀린 덱도 장면을 가리킬 수 있기 때문이다.
 */
import * as v from 'valibot';

type SourceFile = { path: string; bytes: Uint8Array };
/** needs는 이 장면을 그리려면 있어야 하는 다른 장면이다. 변형의 원본과, 불러 쓰는 파일이 든 장면이다. */
export type SceneLink = { id: string; name: string; needs: readonly string[] };
/** kind와 title은 쓰는 곳을 알리는 글에 그대로 쓴다. */
export type SceneUse = { scene: string; kind: '덱' | '최종본' | '끝나지 않은 요청'; title: string };
/** with는 이 장면을 원본으로 삼거나 불러 써서 함께 삭제해야 하는 장면이다. 이것들도 쓰는 곳이 없다. */
export type UnusedSceneJson = { id: string; name: string; with: string[] };
/** 요청 목록의 줄에서 읽는 칸이다. 읽지 못한 요청은 request가 null이다. */
type RequestRow = { request: { text: string; status: string; target: unknown } | null };

/** 알림 한 줄에 적는 이름의 수. 나머지는 개수만 적는다. */
const NAMES = 3;
const EXCERPT = 24;

/** 커밋에 묶은 이름(`<장면>@<커밋>`)은 원래 장면을 쓰는 것으로 센다. */
const sourceOf = (scene: string) => scene.split('@')[0];
const list = (names: readonly string[]) =>
	names.slice(0, NAMES).map((name) => `「${name}」`).join(', ') + (names.length > NAMES ? ` 외 ${names.length - NAMES}개` : '');

/** 덱 원문이 가리키는 장면과 제목이다. 쓰지 않는 버전도 들어간다. JSON이 아니면 null이다. */
function readScenes({ bytes }: SourceFile): { title: string | null; scenes: Set<string> } | null {
	const scenes = new Set<string>();
	try {
		const deck: unknown = JSON.parse(new TextDecoder().decode(bytes), (key, value: unknown) => {
			if (key === 'scene' && typeof value === 'string') scenes.add(sourceOf(value));
			return value;
		});
		const title = v.safeParse(v.object({ title: v.string() }), deck);
		return { title: title.success ? title.output.title : null, scenes };
	} catch {
		return null;
	}
}

/** 쓰는 곳을 모두 모은다. 읽지 못한 덱이 하나라도 있으면 쓰지 않는다고 할 수 없으므로 그 경로를 준다. */
export function sceneUses(
	{ decks, finals, requests }: { decks: readonly SourceFile[]; finals: readonly SourceFile[]; requests: readonly RequestRow[] }
): { ok: true; uses: SceneUse[] } | { ok: false; path: string } {
	const uses: SceneUse[] = [];
	for (const [kind, files] of [['덱', decks], ['최종본', finals]] as const) {
		for (const file of files) {
			const deck = readScenes(file);
			if (!deck) return { ok: false, path: file.path };
			const title = deck.title ?? file.path.split('/')[1];
			for (const scene of deck.scenes) uses.push({ scene, kind, title });
		}
	}
	for (const { request } of requests) {
		if (!request || request.status === 'done') continue;
		const { target, text } = request;
		if (typeof target !== 'object' || target === null || !('scene' in target) || typeof target.scene !== 'string') continue;
		const first = [...text.trim().split(/\r?\n/)[0]];
		uses.push({
			scene: sourceOf(target.scene), kind: '끝나지 않은 요청',
			title: first.length > EXCERPT ? first.slice(0, EXCERPT).join('') + '…' : first.join('')
		});
	}
	return { ok: true, uses };
}

/** links의 needs를 따라 닿는 장면을 모두 준다. 처음 장면도 들어간다. */
function reach(from: Iterable<string>, needs: ReadonlyMap<string, readonly string[]>): Set<string> {
	const seen = new Set(from);
	for (const id of seen) for (const next of needs.get(id) ?? []) seen.add(next);
	return seen;
}

/** content는 내용 저장소의 장면이다. used의 users는 어디서 쓰는지 적은 글이다. */
export function unusedScenes(content: readonly string[], links: readonly SceneLink[], uses: readonly SceneUse[]) {
	const needs = new Map(links.map((link) => [link.id, link.needs]));
	const names = new Map(links.map(({ id, name }) => [id, name]));
	const used = reach(uses.map(({ scene }) => scene), needs);
	const unused = content.filter((id) => !used.has(id));
	const scenes: UnusedSceneJson[] = unused.map((id) => ({
		id, name: names.get(id) ?? id,
		with: unused.filter((other) => other !== id && reach([other], needs).has(id))
	}));

	function users(id: string): string {
		const direct = Map.groupBy(uses.filter(({ scene }) => scene === id), ({ kind }) => kind);
		if (direct.size) return [...direct].map(([kind, found]) => kind + ' ' + list([...new Set(found.map(({ title }) => title))])).join(' · ');
		return '슬라이드 ' + list(links.filter((link) => used.has(link.id) && link.needs.includes(id)).map(({ name }) => name));
	}
	return { scenes, used: content.filter((id) => used.has(id)).map((id) => ({ id, name: names.get(id) ?? id, users: users(id) })) };
}
