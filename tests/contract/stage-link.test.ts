// 무대와 presenter-link 사이의 계약. 무대(stage/ports.ts)는 presenter-link 를 import하지 않으므로, 발표 주소의 해시와 발표자 보기를
// 잇는 쪽에 내는 면(LinkSource)과 해시에 자리를 적는 함수(RememberPlace)의 꼴을 따로 적는다. 배선(src/apps/player/main.ts)이 무대의
// 면을 startStageLink 에 넘기고, 그것이 돌려준 자리와 함수를 무대의 start 에 넘긴다. 여기서 둘이 맞는지 본다: 면과 그 안의 자리·명령
// 꼴이 두 방향으로 대입되고, startStageLink 가 돌려준 것이 무대의 start 가 받는 꼴에 대입된다.
// 값으로는 무대가 내는 자리의 꼴 그대로 startStageLink 가 해시에 자리를 적는지 본다.
import { describe, expect, it } from 'vitest';
import {
	startStageLink,
	type StageHandle,
	type StageOrder,
	type StageSnapshot,
	type StageSource
} from '../../src/slices/presenter-link/index.ts';
import type {
	LinkOrderJson,
	LinkSnapshotJson,
	LinkSource,
	OpenPresenter,
	RememberPlace,
	startPlayer
} from '../../src/slices/stage/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assignable<A, B> = [A] extends [B] ? true : false;

// 두 쪽의 꼴이 서로 대입된다. 한쪽만 고치면 svelte-check 가 여기서 실패한다
const sameSource: Same<LinkSource, StageSource> = true;
const sameSnapshot: Same<LinkSnapshotJson, StageSnapshot> = true;
const sameOrder: Same<LinkOrderJson, StageOrder> = true;
// startStageLink 가 돌려준 자리와 함수가 무대의 start 가 받는 꼴에 대입된다(배선이 하는 넘김)
type Start = ReturnType<typeof startPlayer>['start'];
const startTakes: Assignable<
	[StageHandle['initialAt'], StageHandle['remember'], StageHandle['openPresenter'], StageHandle['initialElapsedMs']],
	Parameters<Start>
> = true;
const sameRemember: Same<RememberPlace, StageHandle['remember']> = true;
const sameOpen: Same<OpenPresenter, StageHandle['openPresenter']> = true;
// 무대가 내는 발표자 보기의 주소가 startStageLink 가 받는 꼴에 대입된다
const presenterGoes: Assignable<ReturnType<typeof startPlayer>['presenter'], Parameters<typeof startStageLink>[2]> = true;
// 무대가 내는 면이 startStageLink 가 받는 꼴에 대입된다
const sourceGoes: Assignable<ReturnType<typeof startPlayer>['linkSource'], Parameters<typeof startStageLink>[1]> = true;

/** 해시와 주소만 있는 창. startStageLink 가 쓰는 만큼만 흉내 낸다 */
function fakeWindow(hash: string): Parameters<typeof startStageLink>[0] & { location: { hash: string; href: string } } {
	const base = 'https://hub.test/decks/demo/present';
	const location = { hash, href: base + hash };
	return {
		opener: null,
		location,
		history: {
			replaceState: (_data, _unused, url) => {
				location.href = url;
				location.hash = url.slice(base.length);
			}
		},
		addEventListener: () => {},
		removeEventListener: () => {},
		open: () => null
	};
}

describe('무대와 presenter-link 의 계약', () => {
	it('무대가 내는 면과 presenter-link 가 받는 면, 자리와 명령의 꼴이 같고, 돌려준 자리와 함수가 무대의 start 에 대입된다', () => {
		expect([sameSource, sameSnapshot, sameOrder, startTakes, sameRemember, sameOpen, presenterGoes, sourceGoes]).toEqual([
			true,
			true,
			true,
			true,
			true,
			true,
			true,
			true
		]);
	});

	it('무대가 내는 자리 그대로 해시에 토큰과 자리를 적고, 연 덱이 없을 때의 자리(정지 자리 0 개)는 적지 않는다', () => {
		const win = fakeWindow('');
		let place: LinkSnapshotJson = { at: 0, total: 0, time: 0, elapsedMs: 0 };
		const source: LinkSource = { state: () => place, onCommand: () => {} };
		const link = startStageLink(win, source);
		expect(link.initialAt).toBeNull();
		link.remember();
		expect(win.location.hash).toBe('');
		place = { at: 4, total: 9, time: 1.25, elapsedMs: 0 };
		link.remember();
		expect(win.location.hash).toBe(`#s=${link.token}&at=4`);
		expect(win.location.href).toBe(`https://hub.test/decks/demo/present#s=${link.token}&at=4`);
		link.close();
	});
});
