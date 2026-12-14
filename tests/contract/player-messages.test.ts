// 허브 화면과 플레이어가 주고받는 메시지의 계약. 받는 쪽 stage(message.wire.ts)가 꼴의 정본이고, 보내는 쪽 scene-catalog 는
// stage 를 import하지 않으므로 꼴을 따로 적는다(catalog.wire.ts 의 load, embed.wire.ts 의 deck·key·theme 과 답).
// 여기서 둘이 맞는지 본다. 한쪽만 고치면 svelte-check 가 이 파일에서 실패하고, 답을 읽는 함수가 stage 의 답을 모두 읽는지는 값으로 본다.
// 시험용 페이지의 데이터(stage-build 의 EmbedPageJson)가 scene-catalog 가 받는 꼴에 대입되는지도 본다.
import { describe, expect, it } from 'vitest';
import type {
	DeckMessageJson as SentDeck,
	EmbedPageJson as ShownPage,
	EmbedReplyJson,
	KeyMessageJson as SentKey,
	LoadMessageJson as SentLoad,
	LoadReplyJson,
	ThemeMessageJson as SentTheme
} from '../../src/slices/scene-catalog/index.ts';
import type { EmbedPageJson as ServedPage } from '../../src/slices/stage-build/index.server.ts';
import type {
	DeckMessageJson,
	KeyMessageJson,
	LoadMessageJson,
	PlayerReplyJson,
	ThemeMessageJson
} from '../../src/slices/stage/index.ts';
import { readEmbedReply } from '../../src/slices/scene-catalog/embed.wire.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assignable<A, B> = [A] extends [B] ? true : false;

// 보내는 메시지는 받는 쪽의 꼴에 대입된다. stage 는 deck 의 덱과 장면 메타를 뜯어보지 않으므로(unknown) deck 은 한쪽으로만 본다
const deck: Assignable<SentDeck, DeckMessageJson> = true;
const load: Assignable<SentLoad, LoadMessageJson> = true;
const key: Same<SentKey, KeyMessageJson> = true;
const theme: Same<SentTheme, ThemeMessageJson> = true;
// 플레이어의 답은 load 의 답과 deck·key·theme 의 답을 합친 것과 같다
const replies: Same<PlayerReplyJson, LoadReplyJson | EmbedReplyJson> = true;
// 서버가 내는 시험용 페이지의 데이터는 화면이 받는 꼴에 대입된다
const page: Assignable<ServedPage, ShownPage> = true;

describe('허브 화면과 플레이어의 메시지', () => {
	it('타입이 맞는다(svelte-check 가 본다)', () => {
		expect([deck, load, key, theme, replies, page]).toEqual([true, true, true, true, true, true]);
	});

	it('플레이어를 넣은 화면은 deck·key·theme 의 답 다섯 가지를 모두 읽고, load 의 답은 읽지 않는다', () => {
		const embed: EmbedReplyJson[] = [
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'theme-unavailable', seq: 1, theme: 'x' },
			{ type: 'font-unavailable', seq: 1, theme: 'x', fonts: ['/g/0123456789abcdef/themes/x/a.woff2'] },
			{ type: 'deck-rejected', seq: 1, message: 'm' },
			{ type: 'stop-failed', seq: 1, at: 0, message: 'm' }
		];
		const loadReplies: PlayerReplyJson[] = [
			{ type: 'mounted', seq: 1, scene: 's' },
			{ type: 'failed', seq: 1, scene: 's', message: 'm' }
		];
		expect(embed.map((reply) => readEmbedReply(reply))).toEqual(embed);
		expect(loadReplies.map((reply) => readEmbedReply(reply))).toEqual([null, null]);
	});
});
