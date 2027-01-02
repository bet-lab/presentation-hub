/** 연 덱들을 슬라이드 목록으로 적는다. 서버가 쓴다. 제목·본문·그림 이름은 편집기와 같은 규칙으로 짓는다. */
import type { OpenDeckJson } from './deck.wire.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { contentName, lookName, wholeName } from './picture-look.client.ts';
import type { SceneMetaJson, SceneMetaListJson } from './ports.ts';
import { bodyTexts, declared, line } from './segment-search.client.ts';
import { segmentTitle } from './segment-title.wire.ts';
import type { SlideJson, SlideListJson } from './slide-list.wire.ts';
import { keptCount } from './takes.client.ts';

type Input = {
	/** 그 덱들을 연 세대. 아직 없으면 undefined다 */
	generation: string | undefined;
	scenes: SceneMetaListJson;
	/** 쓰지 않는 버전까지 든 채로 연 덱. 그 버전의 글은 싣지 않고 수만 센다 */
	decks: readonly { id: string; opened: OpenDeckJson }[];
	/** 덱마다 마지막으로 고친 때 */
	times: ReadonlyMap<string, number>;
	/** 덱마다 그 이름의 덱이 생긴 커밋 */
	since?: ReadonlyMap<string, string>;
};

/** 굵게 쓰는 표시(**)를 걷는다. 장면은 이것을 글자로 그리지 않는다 */
const plain = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1');

/** 빈 글을 빼고 한 줄로 적는다 */
const lines = (texts: readonly (string | undefined)[]) => texts.flatMap((text) => text === undefined || !line(text) ? [] : [plain(line(text))]);

/** 슬라이드 한 장의 설명. 지금 쓰는 버전만 적는다 */
function slideOf(deck: DeckJson, segment: SegmentJson, index: number, generation: string | undefined, meta: SceneMetaJson | undefined): SlideJson {
	const { id, scene, props, notes, beats, source } = segment;
	const kept = keptCount([segment]);
	const [origin] = lines([source]);
	const texts = meta ? declared(props, meta.fields).flatMap(({ text, emphasis }) => emphasis ? line(text) || [] : lines([text]))
		: lines(bodyTexts(props, undefined));
	return {
		id, scene, title: segmentTitle(segment, meta), name: meta?.name ?? '', texts,
		notes: lines([notes, ...beats.map((beat) => beat.notes)]), ...(origin !== undefined && { source: origin }), stops: beats.length,
		look: generation === undefined ? '' : lookName({ deck, generation: { id: generation } }, { segment, index }), same: contentName(segment),
		whole: wholeName(segment), ...(segment.section && { section: segment.section }), ...(kept && { kept }), ...(segment.skip && { skip: segment.skip })
	};
}

/** 모든 덱의 슬라이드. 덱은 받은 차례, 슬라이드는 덱의 차례다 */
export function slideList({ generation, scenes, decks, times, since }: Input): SlideListJson {
	const metas = new Map(scenes.scenes.map((meta) => [meta.id, meta]));
	const list: SlideListJson = { generation: generation ?? null, decks: [], unreadable: [] };
	for (const { id, opened } of decks) {
		if (!opened.ok) {
			list.unreadable.push({ id });
			continue;
		}
		const { deck } = opened;
		const [edited, born] = [times.get(id), since?.get(id)];
		list.decks.push({
			id, title: deck.title.trim() || id, theme: deck.theme, ...(deck.language && { language: deck.language }), canvas: deck.canvas,
			...(deck.derivedFrom !== undefined && { derivedFrom: deck.derivedFrom }), ...(edited !== undefined && { edited }),
			...(born !== undefined && { since: born }),
			slides: deck.segments.map((segment, index) => slideOf(deck, segment, index, generation, metas.get(segment.scene)))
		});
	}
	return list;
}

/** 내보내기 창에는 고른 구성의 제목과 쪽수만 보낸다. 빠진 장의 글과 발표자 노트는 싣지 않는다. */
export function pdfOutline(original: OpenDeckJson, shown: OpenDeckJson, scenes: SceneMetaListJson, run?: string) {
	const runs = original.ok ? (original.deck.runs ?? []).map(({ id, name }) => ({ id, name })) : [];
	const metas = new Map(scenes.scenes.map((meta) => [meta.id, meta]));
	const slides = shown.ok ? shown.deck.segments.map((row) => ({
		id: row.id, title: segmentTitle(row, metas.get(row.scene)), stops: row.beats.length + 1
	})) : [];
	const order = original.ok && run ? original.deck.runs?.find(row => row.id === run)?.segments : undefined;
	const ids = order && new Set(order);
	const excluded = original.ok ? original.deck.segments.filter(row => row.skip && (!ids || ids.has(row.id))).length : 0;
	return { runs, slides, excluded };
}
