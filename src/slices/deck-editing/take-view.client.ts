/** 버전 줄·메뉴·단축키·고르기 화면이 함께 쓰는 것. 바꾸는 규칙은 takes.client.ts가, 그림의 이름은 picture-look.client.ts가 정한다. */
import type { EditorPart, EditorView } from './editor.client.ts';
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import { lookName, pictureUrl, shownTake, type DocumentLanguage } from './picture-look.client.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { writtenScene, type TakeEditJson } from './take-edit.client.ts';
import { isPinned, partnersOf, usedId, type TakeCode } from './takes.client.ts';

export const usedTake = (segment: SegmentJson | null): TakeJson | null => segment?.takes?.find(({ use }) => use) ?? null;

/** 구간에 적는 글의 주인. 같은 구간이어도 쓰는 버전이 바뀌면 다른 글이다 */
export const lookOwner = (segment: SegmentJson | null): string => JSON.stringify([segment?.id, segment && usedId(segment)]);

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
type Written = { scene: string; at?: string; sceneVersion: number };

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

/** 그 모습을 지금 그릴 수 없는 까닭. 그릴 수 있으면 null이다. 명령(take-command의 sceneFor)도 새 판의 모습은 거절한다 */
export function unready(generation: Drawing & Pick<PreviewGenerationJson, 'sceneMetas'>, look: Written): string | null {
	const drawn = sceneIn(generation)(look);
	if (drawn === null) {
		const written = writtenScene(look);
		return generation.failedPins?.find(({ name }) => name === written)?.message ?? `지금 목록에 없는 컴포넌트입니다: ${look.scene}`;
	}
	const version = generation.sceneMetas.scenes.find(({ id }) => id === drawn)?.version ?? look.sceneVersion;
	return version < look.sceneVersion ? `이 버전을 만든 컴포넌트(버전 ${look.sceneVersion})가 현재 컴포넌트(버전 ${version})보다 새것입니다.` : null;
}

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
	for (const [at, { number, take: row }] of changing(deck, segment, take).entries()) {
		const why = row.use ? null : unready(generation, row);
		if (why !== null) return `${at ? `함께 바뀌는 ${number}번을` : '지금'} 그릴 수 없습니다. ${why}`;
	}
	return null;
}

/** 그 버전들로 바꾸는 데 쓸 장면의 이름과 커밋. 장면을 그릴 이름은 지금 세대에서 정한다 */
export function drawing({ deck, generation }: EditorView, wanted: readonly { segment: SegmentJson; take: TakeJson }[]) {
	const sceneOf = sceneIn(generation);
	const drawn = Object.fromEntries(wanted.flatMap(({ segment, take }) => changing(deck, segment, take)).flatMap(({ take: row }) => {
		const scene = row.use ? null : sceneOf(row);
		return row.use || scene === null ? [] : [[writtenScene(row), scene]];
	}));
	return { drawn, commit: generation.commit ?? null };
}

/** 그 버전으로 바꾸는 연산 */
const useOf = (view: EditorView, segment: SegmentJson, take: TakeJson): TakeEditJson =>
	({ kind: 'useTake', id: segment.id, take: take.id, ...drawing(view, [{ segment, take }]) });

/** 장면의 커밋을 안 뒤에 그 구간을 바꾼다. 묻는 동안 덱이 바뀌었을 수 있으므로 지금 덱에서 구간을 다시 찾는다 */
function change(
	{ actions }: EditorPart, id: string | undefined, make: (now: EditorView, segment: SegmentJson) => TakeEditJson | null,
	done?: (now: EditorView, segment: SegmentJson) => void
) {
	actions.withCommit(() => {
		const now = actions.current();
		const segment = now.deck.segments.find((row) => row.id === id);
		const edit = segment && now.writable ? make(now, segment) : null;
		if (segment && edit && actions.commit(edit)) done?.(now, segment);
	});
}

/** 그 버전으로 바꾼다. 보던 단계에 머물고, 단계가 더 적은 버전이면 마지막 단계로 간다 */
export function switchTake(part: EditorPart, id: string, home = part.view.segment?.id, done?: () => void): void {
	change(part, home, (now, segment) => {
		const take = segment.takes?.find((row) => row.id === id);
		return take && !take.use ? useOf(now, segment, take) : null;
	}, done);
}

/** 다음이나 앞 버전으로 바꾼다. 끝에서는 처음으로 돌아가고, 그릴 수 없는 버전은 건너뛴다 */
export function stepTake(part: EditorPart, step: 1 | -1): void {
	const home = part.view.segment;
	if (!home?.takes) return;
	change(part, home.id, (now, segment) => {
		const { takes = [] } = segment;
		const at = takes.findIndex(({ use }) => use);
		const others = [...takes.slice(at + 1), ...takes.slice(0, at)];
		const next = (step === 1 ? others : others.reverse()).find((take) => undrawable(now, segment, take) === null);
		return next ? useOf(now, segment, next) : null;
	});
}

/** 지금 모습을 버전으로 남기고, 이어서 고칠 새 버전을 쓴다 */
export function keepLook(part: EditorPart): void {
	const { actions } = part;
	change(part, part.view.segment?.id, ({ generation }, { id }) => ({
		kind: 'keepTake', id, kept: actions.freshId(), made: today(), commit: generation.commit ?? null
	}), ({ generation }, { scene }) => {
		if (!generation.commit && !isPinned(scene)) {
			actions.notify('컴포넌트가 아직 커밋되지 않아, 수정하면 지금 남긴 버전도 함께 바뀝니다.');
		}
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

/** 저장된 덱의 구간을 받는 덱의 테마와 문서 언어로 그린 그림. 저장하지 않고 미리 볼 때 쓴다 */
export function themedShot(view: Pictured, home: SegmentJson, theme: string, lang: DocumentLanguage): Shot | null {
	const shot = shotOf(view, home);
	return shot && { key: `${shot.key}-${theme}-${lang}`, url: shot.url && `${shot.url}&${new URLSearchParams({ theme, lang })}` };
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
