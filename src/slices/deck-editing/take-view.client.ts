/** 버전 줄·메뉴·단축키·고르기 화면이 함께 쓰는 것. 바꾸는 규칙은 takes.client.ts가, 그림의 이름은 picture-look.client.ts가 정한다. */
import type { EditorPart, EditorView } from './editor.client.ts';
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import { lookName, pictureUrl, shownTake } from './picture-look.client.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { writtenScene, type TakeEditJson } from './take-edit.client.ts';
import { partnersOf, type TakeCode } from './takes.client.ts';

export const usedTake = (segment: SegmentJson | null): TakeJson | null => segment?.takes?.find(({ use }) => use) ?? null;

/** 이 기기의 날짜(YYYY-MM-DD) */
export function today(now = new Date()): string {
	const two = (value: number) => String(value).padStart(2, '0');
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** 2026-12-25를 12월 25일로 적는다 */
export function dayOf(made: string | undefined): string {
	const [, month, day] = made?.split('-').map(Number) ?? [];
	return month && day ? `${month}월 ${day}일` : '';
}

/** 이 구간의 버전을 바꾸면 함께 바뀌는 슬라이드. 없으면 빈 글이다 */
export function partnerText({ segments }: DeckJson, { id, takes = [] }: SegmentJson): string {
	const numbers = new Set(takes.flatMap((take) => partnersOf(segments, id, take.id).map(({ index }) => index + 1)));
	return numbers.size ? [...numbers].sort((a, b) => a - b).map((number) => number + '번').join(', ') + '과 함께 바뀝니다' : '';
}

type Drawing = Pick<PreviewGenerationJson, 'scenes' | 'failedPins'>;

/**
 * 버전이 적은 장면을 이 세대의 어느 장면으로 그릴지. 재생이 쓰는 규칙(timeline의 drawnScene)과 같고, 그 장면이 세대에 없으면 그릴 수 없다.
 * 둘이 같은지는 tests/contract/drawn-scene.test.ts가 본다
 */
export const sceneIn = ({ scenes, failedPins = [] }: Drawing): TakeCode['sceneOf'] => ({ scene, at }) => {
	const pinned = `${scene}@${at}`;
	const name = at === undefined || scene.includes('@') ? scene : Object.hasOwn(scenes, pinned) ? pinned :
		failedPins.some(({ name }) => name === pinned) ? null : scene;
	return name !== null && Object.hasOwn(scenes, name) ? name : null;
};

/** 그 버전과 함께 바뀌는 버전들. 첫째가 고른 것이고 number는 덱에서의 번호다 */
function changing({ segments }: DeckJson, segment: SegmentJson, take: TakeJson): { number: number; take: TakeJson }[] {
	return [
		{ number: segments.findIndex(({ id }) => id === segment.id) + 1, take },
		...partnersOf(segments, segment.id, take.id).flatMap(({ index, take: id }) => {
			const found = segments[index]?.takes?.find((row) => row.id === id);
			return found ? [{ number: index + 1, take: found }] : [];
		})
	];
}

/** 이 버전으로 지금 바꿀 수 없는 까닭. 바꿀 수 있으면 null이다 */
export function undrawable({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, segment: SegmentJson, take: TakeJson): string | null {
	const sceneOf = sceneIn(generation);
	for (const [at, { number, take: row }] of changing(deck, segment, take).entries()) {
		if (row.use || sceneOf(row) !== null) continue;
		const written = writtenScene(row);
		const why = generation.failedPins?.find(({ name }) => name === written)?.message ?? `${row.scene} 장면이 지금 목록에 없습니다.`;
		return `${at ? `함께 바뀌는 ${number}번을` : '지금'} 그릴 수 없습니다. ${why}`;
	}
	return null;
}

/** 그 버전으로 바꾸는 연산. 장면을 그릴 이름은 지금 세대에서 정한다 */
function useOf({ deck, generation }: EditorView, segment: SegmentJson, take: TakeJson): TakeEditJson {
	const sceneOf = sceneIn(generation);
	const drawn = Object.fromEntries(changing(deck, segment, take).flatMap(({ take: row }) => {
		const scene = row.use ? null : sceneOf(row);
		return row.use || scene === null ? [] : [[writtenScene(row), scene]];
	}));
	return { kind: 'useTake', id: segment.id, take: take.id, drawn, commit: generation.commit ?? null };
}

/** 그 버전으로 바꾼다. 보던 단계에 머물고, 단계가 더 적은 버전이면 마지막 단계로 간다. 이미 쓰고 있으면 참이다 */
export function switchTake({ view, actions }: EditorPart, id: string, segment = view.segment): boolean {
	const take = segment?.takes?.find((row) => row.id === id);
	if (!segment || !take || !view.writable) return false;
	return take.use ? true : actions.commit(useOf(view, segment, take));
}

/** 다음이나 앞 버전으로 바꾼다. 끝에서는 처음으로 돌아가고, 그릴 수 없는 버전은 건너뛴다 */
export function stepTake(part: EditorPart, step: 1 | -1): boolean {
	const { view } = part;
	const { segment } = view;
	const takes = segment?.takes ?? [];
	const at = takes.findIndex(({ use }) => use);
	for (let away = 1; segment && away < takes.length; away++) {
		const next = takes[(at + step * away + takes.length * away) % takes.length];
		if (undrawable(view, segment, next) === null) return switchTake(part, next.id);
	}
	return false;
}

/** 지금 모습을 버전으로 남기고, 이어서 고칠 새 버전을 쓴다 */
export function keepLook({ view, actions }: EditorPart, segment = view.segment): boolean {
	if (!segment || !view.writable) return false;
	return actions.commit({
		kind: 'keepTake', id: segment.id, kept: actions.freshId(), next: actions.freshId(), made: today(), commit: view.generation.commit ?? null
	});
}

/** 그림 하나의 이름과 받을 주소. 주소가 null이면 저장을 마쳐야 받을 수 있다 */
export type Shot = { key: string; url: string | null };
type Pictured = Pick<EditorView, 'deck' | 'generation' | 'stored' | 'workspace'>;

/** 저장된 덱에 같은 모습이 있으면 그것을 그린 그림의 주소를 준다. 쓰지 않는 버전이어도 된다 */
function addressOf({ stored, generation, workspace }: Pictured, segment: string, look: string, beat: number): string | null {
	const index = stored?.deck.segments.findIndex(({ id }) => id === segment) ?? -1;
	const home = stored?.deck.segments[index];
	if (!stored || !home) return null;
	const { deck, at } = stored;
	const same = (row: SegmentJson | null) => row !== null && lookName({ deck, generation }, { segment: row, index }) === look;
	const take = home.takes?.find((row) => same(shownTake(home, row, sceneIn(generation))));
	if (!take && !same(home)) return null;
	return pictureUrl({ id: deck.id, ...(workspace === undefined ? {} : { workspace }) }, {
		segment, beat, look, ...(take ? { take: take.id } : {}), ...(at === undefined ? {} : { at })
	});
}

/** 구간이나 그 버전의 한 단계를 그린 그림. 단계를 주지 않으면 다 펼친 마지막 단계다. 지금 그릴 수 없는 버전이면 null이다 */
export function shotOf(view: Pictured, home: SegmentJson, take: TakeJson | null = null, beat = Number.POSITIVE_INFINITY): Shot | null {
	const { deck, generation } = view;
	const segment = take ? shownTake(home, take, sceneIn(generation)) : home;
	if (!segment) return null;
	const step = Math.min(beat, segment.beats.length);
	const look = lookName({ deck, generation }, { segment, index: deck.segments.findIndex(({ id }) => id === home.id) });
	return { key: `${look}-${step}`, url: addressOf(view, home.id, look, step) };
}

/** 이 구간의 버전을 바꾸면 곧 보일 그림들. 지금 단계의 다른 버전과, 함께 바뀌는 구간의 목록 그림이다 */
export function nearShots(view: Pictured, segment: SegmentJson, beat: number): Shot[] {
	return (segment.takes ?? []).filter(({ use }) => !use).flatMap((take) => [
		shotOf(view, segment, take, beat), shotOf(view, segment, take),
		...partnersOf(view.deck.segments, segment.id, take.id).map(({ index, take: id }) => {
			const other = view.deck.segments[index];
			const theirs = other?.takes?.find((row) => row.id === id);
			return other && theirs ? shotOf(view, other, theirs) : null;
		})
	]).filter((shot) => shot !== null);
}
