// 슬라이스가 따로 적은 구운 덱의 꼴을 양방향으로 대입한다. 한쪽만 바꾸면 svelte-check 가 여기서 실패한다.
import { describe, expect, it } from 'vitest';
import type { PhDataJson } from '../../src/slices/bake/index.server.ts';
import type { BakedPresenterJson, FrameDeck } from '../../src/slices/presenter-view/index.ts';
import type { BakedDeckDataJson as WrittenDeck } from '../../src/slices/stage-build/index.server.ts';
import type { BakedBootJson, BakedDeckDataJson as ReadDeck, DeckWindow } from '../../src/slices/stage/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// bake 는 시험용 셸에도 쓰이므로 data 의 꼴은 덱을 굽는 쪽이 정한다.
type WrittenBoot = Omit<PhDataJson, 'data'> & { data: WrittenDeck };
const sameDeck: Same<WrittenDeck, ReadDeck> = true;
const sameBoot: Same<WrittenBoot, BakedBootJson> = true;
const samePresenter: Same<WrittenDeck['presenter'], BakedPresenterJson> = true;
const sameFrame: Same<Pick<DeckWindow, keyof FrameDeck>, FrameDeck> = true;

describe('구운 덱의 계약', () => {
	it('빌더가 싣는 덱과 ph-data 의 매체 표를 무대가 같은 꼴로 읽는다', () => {
		expect([sameDeck, sameBoot]).toEqual([true, true]);
	});

	it('발표자 보기의 덱과 지금·다음 틀이 쓰는 캡처 창구가 맞는다', () => {
		expect([samePresenter, sameFrame]).toEqual([true, true]);
	});
});
