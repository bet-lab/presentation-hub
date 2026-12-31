// 덧씌운 값을 사람과 에이전트가 읽는 글로 적고, 같은 장면의 다른 구간에 퍼뜨릴 편집을 만든다.
import { applyEdit, type AdjustPlace, type EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import type { PickedJson } from './element-tool.wire.ts';
import type { AdjustJson, DeckJson, SegmentJson } from './format.wire.ts';
import { sceneSpace } from './free-layout.client.ts';
import { propAt, stepsOf, submit } from './inspector.client.ts';
import { isLost, pathOf } from './overlay.values.ts';
import type { FieldJson, SceneMetaListJson } from './ports.ts';

type SpreadJson = Extract<EditJson, { kind: 'spreadAdjust' }>;
const ALIGNS = { left: '왼쪽', center: '가운데', right: '오른쪽' } as const;
const ROLES = new Map([['heading', '제목 글꼴'], ['sans', '본문 글꼴'], ['mono', '고정폭 글꼴']]);
const TAGS = new Map([['img', '그림'], ['canvas', '그림'], ['video', '영상'], ['svg', '도형'], ['text', '도형 안의 글'], ['ul', '목록'], ['ol', '목록'], ['table', '표']]);

/** 덱의 글꼴이 이름 대신 역할이면 그 역할을 부르는 말 */
export const roleName = (font: string): string | undefined => ROLES.get(font);

/** 바꾼 값마다 한 토막. was를 주면 글자 크기와 폭에 장면이 정한 값을 덧붙인다 */
export function valueTexts(item: AdjustJson | undefined, fontName: (name: string) => string, was: { size?: number; width?: number } = {}): string[] {
	if (!item) return [];
	const px = (name: string, value: number | undefined, from?: number) =>
		value === undefined ? '' : `${name} ${value}px${from === undefined ? '' : `(원래 ${from}px)`}`;
	const [x = 0, y = 0] = item.move ?? [];
	// 칸 전체를 옮겨 둔 목록에서 그 글만 제자리에 둔 값은 0도 적는다
	const isBack = !!item.move && !x && !y;
	return [
		item.font === undefined ? '' : '글꼴 ' + (ROLES.get(item.font) ?? fontName(item.font)),
		item.weight === undefined ? '' : `굵기 ${item.weight}`,
		px('글자 크기', item.size, was.size),
		item.align ? '정렬 ' + ALIGNS[item.align] : '',
		x || isBack ? px('가로 이동', x) : '', y ? px('세로 이동', y) : '',
		px('폭', item.width, was.width),
		item.cols ? '단 비율 ' + item.cols.join(':') : '', item.swap ? '좌우 바꿈' : ''
	].filter(Boolean);
}

/** 고른 요소의 참조 한 줄. 구간의 참조 아래에 붙인다 */
export function elementLine({ name, text, place, letters, width }: PickedJson, own: AdjustJson | undefined, all: AdjustJson | undefined): string {
	const values = valueTexts(own || all ? { ...all, ...own, at: place.at } : undefined, (font) => font, { size: letters?.scene.size, width: own?.width === undefined ? undefined : width?.without });
	return `  요소 ${[text && `「${text}」`, name, place.at, values.join(', ')].filter(Boolean).join(' · ')}`;
}

const labelOf = (field: FieldJson | undefined): string | null => (field?.kind === 'list' ? labelOf(field.item) : field?.label ?? null);

/** 무대가 잰 장면 좌표를 덱으로 옮긴다. 가운데를 다시 누르면 위에 있는 다른 요소가 잡힐 수 있다. */
export function elementPoint({ deck, segment }: EditorView, { name, text, place, box }: PickedJson) {
	if (!segment) return null;
	const { s, ox, oy } = sceneSpace(deck.canvas, segment);
	const x = Math.max(0, ox + box.x * s), y = Math.max(0, oy + box.y * s);
	const w = Math.min(deck.canvas.w, ox + (box.x + box.w) * s) - x;
	const h = Math.min(deck.canvas.h, oy + (box.y + box.h) * s) - y;
	if (!(w > 0 && h > 0)) return null;
	// 자식 차례는 props의 주소가 아니다. 실제로 읽을 수 있는 칸만 원본으로 건넨다.
	const path = stepsOf(place.at);
	const source = path ? propAt(segment.props, path) : undefined;
	// 무대가 붙인 이름표와 같은 한 줄로 보낸다. 긴 원문은 from을 따라 찾아갈 수 있다.
	const line = (typeof source === 'string' && text ? source : text ?? '').replace(/[\u200b\u2060\ufeff]/g, '').trim().replace(/\s+/g, ' ');
	const words = line.length > 200 ? line.slice(0, 200) + '…' : line;
	return {
		region: { x, y, w, h },
		object: { name, ...(words && { data: { text: words } }), ...(source !== undefined && { from: place.at }) }
	};
}

/** 「고친 요소」의 한 줄이 부르는 이름: 적어 둔 글, 그 칸의 지금 글, 칸의 이름, 태그의 이름 차례다 */
export function itemName(
	{ segment, generation }: { segment: Pick<SegmentJson, 'scene' | 'props'> | null; generation: { sceneMetas: SceneMetaListJson } }, item: AdjustJson
): string {
	if (item.text !== undefined) return item.text;
	const path = pathOf(item.at);
	if (item.cols ?? item.swap) return '두 단';
	if (!path || !segment) return TAGS.get(item.tag ?? '') ?? '그룹';
	const value = propAt(segment.props, path.map((key) => (/^\d+$/.test(key) ? Number(key) : key)));
	const label = labelOf(generation.sceneMetas.scenes.find(({ id }) => id === segment.scene)?.fields[path[0] ?? '']) ?? '내용';
	if (Array.isArray(value)) return `${label} 칸의 글 모두`;
	return typeof value === 'number' || (typeof value === 'string' && value !== '' && !/^media:/.test(value)) ? String(value) : label;
}

/** 지금 그림에서 걸지 못한 까닭. 다른 구간에서 퍼뜨린 자식 차례의 값은 그 자리가 없을 수 있어 세지 않는다 */
export function lackOf(view: EditorView, index: number): string {
	const { segment, deck, missing = [] } = view;
	const item = segment?.adjust?.[index];
	if (item && isLost(item)) return '어느 글의 값인지 알 수 없음';
	if (!item || !segment || view.preview?.result?.segment !== segment.id) return '';
	const mine = missing.filter((one) => one.item === index && one.segment === deck.segments.indexOf(segment));
	if (mine.some(({ font }) => font !== null)) return '이 테마에 없는 글꼴';
	const counts = pathOf(item.at) !== null || item.text !== undefined || item.of !== undefined;
	return counts && mine.length > 0 ? '이 장면에 없음' : '';
}

/** 아직 보이지 않는 링크는 다른 멈춤점에서 쓰일 수 있으므로 지금 장면의 결과만 보인다. */
export function missingLinks({ segment, deck, missing, preview }: EditorView) {
	if (!segment?.links) return [];
	const current = preview?.result?.segment === segment.id && !preview.result.transition;
	const at = deck.segments.indexOf(segment);
	const absent = new Set(missing?.filter(item => item.segment === at).map(item => item.link));
	return segment.links.flatMap((item, index) => {
		const reason = isLost(item) ? '어느 글의 값인지 알 수 없음' : current && absent.has(index) ? '이 장면에 없음' : '';
		return reason ? [{ item, reason, index }] : [];
	});
}

/** 같은 장면과 버전의 다른 구간. 이어진 구간은 늘 함께 바뀌므로 뺀다 */
export function twinsOf({ deck, segment }: EditorView): string[] {
	if (!segment) return [];
	const { id, scene, sceneVersion, part } = segment;
	return deck.segments.filter((row) => row.id !== id && row.scene === scene && row.sceneVersion === sceneVersion && (part === undefined || row.part !== part))
		.map((row) => row.id);
}

/**
 * 고른 요소의 값을 같은 장면의 다른 구간에 적는 편집. 값이 없는 요소면 그 구간들에서도 지운다.
 * 「이 칸의 글 모두」(whole)여도 자리와 폭은 고른 글의 항목에 있으므로 칸의 값과 함께 적는다. 한쪽에만 값이 있으면 다른 쪽은 건드리지 않는다
 */
export function spreadEdit(view: EditorView, picked: PickedJson, whole: boolean, { own, all }: { own?: AdjustJson; all?: AdjustJson }): SpreadJson | null {
	const ids = twinsOf(view);
	if (!view.segment || !ids.length) return null;
	const rows: { place: AdjustPlace; item?: AdjustJson }[] = [{ place: picked.place, item: own }];
	if (whole && picked.list) rows.unshift({ place: { at: picked.list.at }, item: all });
	const written = rows.filter(({ item }) => item);
	const items = (written.length ? written : rows).map(({ place, item }) => {
		const { at, text, tag, of, ...values } = item ?? place;
		return { place: { at, text, tag, of }, values: item ? values : null };
	});
	return { kind: 'spreadAdjust', id: view.segment.id, ids, items };
}

/** 두 덱에서 덧씌운 값이 달라진 구간의 수 */
export const changedCount = (before: DeckJson, after: DeckJson): number =>
	after.segments.filter((row, index) => JSON.stringify(row.adjust) !== JSON.stringify(before.segments[index]?.adjust)).length;

/** 퍼뜨리고 값이 달라진 구간의 수를 낸다. 하지 못했으면 속성 칸에 적을 까닭이다 */
export function commitSpread(part: EditorPart, op: EditJson): number | string {
	const { deck, generation } = part.actions.current();
	const issue = submit(part, op);
	if (!issue) return changedCount(deck, part.actions.current().deck);
	const tried = applyEdit(deck, op, generation.sceneMetas);
	return tried.ok && changedCount(deck, tried.deck) === 0 ? '모양이 같은 다른 슬라이드는 이미 이 값과 같습니다.' : issue;
}
