import { createHash } from 'node:crypto';
import { deckIsMissing, isJsonValue, readOpenedDeck, readSceneMetaJson, type DerivedMediaJson, type FieldJson, type GenerationsJson, type OpenedDeckJson } from './generation.wire.ts';
import type { ExpandThumbnail, PreviewDeck } from './ports.ts';
import type { JsonValue, ManifestJson } from './generation.values.ts';
import { playerDocument, withCaptureTheme } from './serve.server.ts';

/** 판을 옮겨야 하는 구간이 있으면 서명은 입력의 변경만 검출하고 그림의 재사용을 보장하지 않는다. */
export type ThumbnailSourceJson = {
	generation: string;
	dir: string;
	signature: string;
	cacheable: boolean;
	canvas: { w: number; h: number };
	stops: number;
	index: number;
	html: string | null;
} | { status: number; message: string };

export type ThumbnailTarget = { deck: string; stop: string } | { scene: string };

/** 이전 탭의 장면 그림이 새 작업 공간을 밀어내지 않게 한다. 직접 청한 그림은 지금까지처럼 감시도 연다. */
export function thumbnailWorkspaceAction(target: ThumbnailTarget, query: URLSearchParams): 'lookup' | 'open' {
	return 'scene' in target && query.has('generation') && query.get('watch') === 'existing' ? 'lookup' : 'open';
}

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

type Timeline = Extract<ReturnType<ExpandThumbnail>, { stops: unknown }>;
type Stop = Timeline['stops'][number];

/**
 * 촬영은 처음 연 자리와 seek한 자리에서 각각 준비를 기다린다. 무대는 앞 구간의 마지막 자리와 뒤 구간의
 * 첫 자리도 숨겨서 그린다. 겹치는 구간은 한 번만 싣고, 덱 안의 절대 번호 대신 이 두 화면 안의 차례로 가리킨다.
 */
function captureInputs(
	timeline: Timeline, stop: Stop, codes: Map<string, string>, scenes: ManifestJson['scenes'], hashes: Ports['hashes']
) {
	const { stops } = timeline;
	const first = stops.findIndex((point) => point.segment === stop.segment);
	const points = [
		stops[0], stops.find((point) => point.segment === 1),
		stops[first - 1], stop, stops.find((point) => point.segment === stop.segment + 1)
	];
	const positions = [...new Set(points.flatMap((point) => point ? [point.segment] : []))];
	const requiredByOriginal = new Map<string, boolean>();
	let cacheable = true;
	const segments = positions.map((position) => {
		const segment = timeline.segments[position];
		if (!segment) throw new Error('정지 자리의 구간이 없다');
		const { scene, sceneVersion, seed, props, range } = segment;
		const code = codes.get(scene) ?? null;
		// 없는 장면은 무대가 안내 상자를 그리므로 그 속성에서 매체를 읽지 않는다.
		if (code !== null) {
			// 브라우저의 migrate가 매체를 더하거나 뺄 수 있다. 옛 참조도 파생본 변경은 추적하되
			// 판이 같은 구간이 그 원본을 쓸 때만 파일을 요구한다.
			const sameVersion = scenes[scene]?.meta.version === sceneVersion;
			if (!sameVersion) cacheable = false;
			for (const hash of hashes(segment)) {
				requiredByOriginal.set(hash, sameVersion || requiredByOriginal.get(hash) === true);
			}
		}
		// 처음과 목표 자리의 이웃도 판을 옮긴 뒤 그 구간의 모든 멈춤점으로 등장 번호를 푼다.
		const meta = code === null ? null : readSceneMetaJson(scenes[scene]?.meta);
		const beatProgress = meta && Object.values(meta.fields).some(usesBeat)
			? stops.filter((point) => point.segment === position).map((point) => point.progress)
			: undefined;
		return { code, scene, sceneVersion, seed, props, range, beatProgress };
	});
	const frames = points.map((point) => point ? {
		segment: positions.indexOf(point.segment), progress: point.progress, time: point.at, frame: point.pageFrame
	} : null);
	return { first, segments, frames, requiredByOriginal, cacheable };
}

/** 재사용 여부와 관계없이 촬영과 응답 전에 같은 경로로 서명을 만든다. 촬영할 때만 문서를 읽는다. */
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
	const codes = new Map(signatures.scenes);
	const theme = signatures.themes.find(([name]) => name === deck.theme)?.[1];
	if (!codes.has(segment.scene) || !theme) return invalid(422, '장면이나 테마를 찾을 수 없습니다.');
	const { first, segments, frames, requiredByOriginal, cacheable } = captureInputs(timeline, stop, codes, manifest.scenes, ports.hashes);
	const choices = new Map(derived.map((item) => [item.original, item]));
	const media = [...requiredByOriginal.keys()].map((original) => {
		const choice = choices.get(original);
		return { original, play: choice?.play ?? original, poster: choice?.poster ?? null };
	});
	for (const { original, play, poster } of media) {
		if (!requiredByOriginal.get(original)) continue;
		if (!(await ports.hasMedia(play)) || (poster !== null && !(await ports.hasMedia(poster)))) return invalid(422, '매체를 찾을 수 없습니다.');
	}
	const signature = createHash('sha256').update(JSON.stringify({
		player: signatures.player, segments, frames, media, theme, canvas: timeline.canvas, offset: index - first,
		// 판을 옮기며 더한 매체가 촬영 범위 밖 구간에서 고른 파생본을 쓸 수 있다.
		derived: cacheable ? undefined : derived
	})).digest('hex');
	return {
		generation: manifest.id, dir: generation.dir, signature, cacheable, canvas: timeline.canvas, index, stops: timeline.stops.length,
		html: document ? await playerDocument({ generation, mode: 'capture', opened, derived }) : null
	};
}
