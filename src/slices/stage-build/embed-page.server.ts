// 시험용 페이지(/test-pages/embed)의 서버 쪽. 허브 설정이 시험용 페이지를 열지 않았으면 404 로 답하고, 열었으면 지금 세대와
// 주소로 고른 덱을 페이지 데이터로 낸다. 막는 분기는 배선이 아니라 여기 둔다(배선에는 분기가 없다).
// 404 를 던지는 법(SvelteKit 의 error)은 배선이 notFound 로 건다. 이 슬라이스의 공개 면은 빌더와 CLI 도 실으므로 SvelteKit 을 import하지 않는다.
import {
	deckNotChosen,
	embedPage,
	sceneMetasOf,
	startStopOf,
	type EmbedPageJson,
	type GenerationsJson,
	type OpenedDeckJson,
	type SceneMetaListJson
} from './generation.wire.ts';

/** 덱 하나를 지금 세대의 장면 메타로 연다. 배선이 deck-catalog 의 openDeck 에 내용 뿌리를 묶어 건다 */
export type OpenDeck = (o: { id: string; scenes: SceneMetaListJson }) => Promise<OpenedDeckJson>;

/**
 * settings.testPages 가 거짓이면 notFound 로 404 를 던진다(세대와 덱 파일을 보지 않는다). deck 은 주소의 ?deck= 값이고,
 * 없으면 덱을 열지 않고 그 거절을 싣는다. at 은 주소의 ?at= 값이고 처음 그릴 정지 자리다(읽지 못하면 0). 첫 빌드가 끝날 때까지 기다린다
 */
export async function embedTestPage(
	settings: { testPages: boolean },
	o: { current(): Promise<GenerationsJson>; openDeck: OpenDeck; deck: string | null; at: string | null; notFound(): never }
): Promise<EmbedPageJson> {
	if (!settings.testPages) o.notFound();
	const current = await o.current();
	const deck = o.deck === null ? deckNotChosen() : await o.openDeck({ id: o.deck, scenes: sceneMetasOf(current) });
	return embedPage(current, deck, startStopOf(o.at));
}
