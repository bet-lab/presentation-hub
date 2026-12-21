import { createHash } from 'node:crypto';
import { deckIsMissing, isJsonValue, readOpenedDeck, readSceneMetaJson, type DerivedMediaJson, type FieldJson, type GenerationsJson, type OpenedDeckJson } from './generation.wire.ts';
import type { ExpandThumbnail, PreviewDeck } from './ports.ts';
import type { JsonValue } from './generation.values.ts';
import { playerDocument, withCaptureTheme } from './serve.server.ts';

export type ThumbnailSourceJson = {
	generation: string;
	dir: string;
	signature: string;
	canvas: { w: number; h: number };
	stops: number;
	index: number;
	html: string | null;
} | { status: number; message: string };

export type ThumbnailTarget = { deck: string; stop: string } | { scene: string };

type Ports = {
	open(id: string): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson }>;
	preview: PreviewDeck;
	expand: ExpandThumbnail;
	hashes(segment: { scene: string; sceneVersion: number; props: JsonValue }): string[];
	hasMedia(hash: string): Promise<boolean>;
};

const invalid = (status: number, message: string): ThumbnailSourceJson => ({ status, message });

/** 판 옮기기 전에는 실제 갈래를 모를 수 있다. 어느 갈래든 번호를 쓰면 구간의 대응표가 그림의 입력이다. */
function usesBeat(field: FieldJson): boolean {
	if (field.kind === 'list') return usesBeat(field.item);
	if (field.kind === 'variant') return Object.values(field.cases).some((fields) => Object.values(fields).some(usesBeat));
	return field.kind === 'beat';
}

/** 조회와 게시 직전에 같은 경로로 서명을 만든다. 캐시에 없을 때만 파일에서 플레이어 문서를 읽는다. */
export async function thumbnailSource(
	current: GenerationsJson, target: ThumbnailTarget, query: URLSearchParams, document: boolean, ports: Ports
): Promise<ThumbnailSourceJson> {
	const generation = current.generation;
	if (generation === null) return invalid(503, '아직 성공한 세대가 없습니다.');
	const { manifest } = generation;
	const { signatures } = manifest;
	if (!signatures) return invalid(503, '이 세대에 그림 의존 정보가 없습니다.');
	const versions = query.getAll('generation');
	if (versions.length > 1) return invalid(400, '세대는 하나만 지정합니다.');
	if (versions.length && versions[0] !== manifest.id) return invalid(409, '세대가 바뀌었습니다.');
	const themes = query.getAll('theme');
	if ('scene' in target && themes.length) return invalid(400, '덱에만 테마 하나를 지정합니다.');
	let index = 0;
	let sourceDeck: OpenedDeckJson;
	let derived: DerivedMediaJson = [];
	if ('deck' in target) {
		index = Number(target.stop);
		if (!/^(0|[1-9][0-9]*)$/.test(target.stop) || !Number.isSafeInteger(index)) return invalid(400, '정지 자리 번호가 올바르지 않습니다.');
		const source = await ports.open(target.deck);
		const read = readOpenedDeck(source.opened);
		if (read === null) throw new Error('덱을 연 결과의 꼴이 맞지 않다');
		const missing = deckIsMissing(read);
		if (missing !== null) return invalid(404, missing.map((e) => e.message).join('\n'));
		sourceDeck = read;
		derived = source.derived;
	} else {
		const item = Object.hasOwn(manifest.scenes, target.scene) ? manifest.scenes[target.scene] : undefined;
		if (!item) return invalid(404, '장면이 없습니다.');
		const meta = readSceneMetaJson(item.meta);
		if (!meta) throw new Error('장면 메타의 꼴이 맞지 않다');
		const preview = item.preview;
		if (!isJsonValue(preview)) throw new Error('장면 미리보기가 JSON 값이 아니다');
		sourceDeck = { ok: true, deck: ports.preview(meta.id, meta.version, preview, meta.beats), warnings: [] };
	}
	const opened = withCaptureTheme(generation, sourceDeck, themes);
	if ('issue' in opened) return invalid(400, opened.issue);
	if (!opened.ok) return invalid(422, opened.errors.map((e) => e.message).join('\n'));
	const { deck } = opened;
	if (!isJsonValue(deck)) throw new Error('덱이 JSON 값이 아니다');
	const timeline = ports.expand(deck);
	if ('errors' in timeline) return invalid(422, timeline.errors.map((e) => e.message).join('\n'));
	const stop = timeline.stops[index];
	if (!stop) return invalid(404, '정지 자리가 없습니다.');
	const segment = timeline.segments[stop.segment];
	if (!segment) throw new Error('정지 자리의 구간이 없다');
	const { scene, sceneVersion, seed, props, range } = segment;
	const code = signatures.scenes.find(([name]) => name === scene)?.[1];
	const theme = signatures.themes.find(([name]) => name === deck.theme)?.[1];
	if (!code || !theme) return invalid(422, '장면이나 테마를 찾을 수 없습니다.');
	const media = ports.hashes(segment).map((original) => {
		const choice = derived.find((item) => item.original === original);
		return { original, play: choice?.play ?? original, poster: choice?.poster ?? null };
	});
	for (const { play, poster } of media) {
		if (!(await ports.hasMedia(play)) || (poster !== null && !(await ports.hasMedia(poster)))) return invalid(422, '매체를 찾을 수 없습니다.');
	}
	const first = timeline.stops.findIndex((point) => point.segment === stop.segment);
	const meta = readSceneMetaJson(manifest.scenes[scene]?.meta);
	const beatProgress = meta && Object.values(meta.fields).some(usesBeat)
		? timeline.stops.filter((point) => point.segment === stop.segment).map((point) => point.progress)
		: undefined;
	const signature = createHash('sha256').update(JSON.stringify({
		player: signatures.player, code, scene, sceneVersion, seed, props, range, media, theme, canvas: timeline.canvas,
		offset: index - first, beatProgress, progress: stop.progress, time: stop.at, frame: stop.pageFrame
	})).digest('hex');
	return {
		generation: manifest.id, dir: generation.dir, signature, canvas: timeline.canvas, index, stops: timeline.stops.length,
		html: document ? await playerDocument({ generation, mode: 'capture', opened, derived }) : null
	};
}
