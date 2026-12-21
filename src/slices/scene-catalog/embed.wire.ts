// 경계. 플레이어를 넣은 화면(/test-pages/embed)이 받는 페이지 데이터와, 플레이어와 주고받는 deck·key·theme 메시지와 그 답.
// 꼴의 정본은 받는 쪽 stage 의 message.wire.ts 다. 이 슬라이스는 stage 를 import하지 않으므로 꼴을 여기 다시 적고,
// 계약 시험(tests/contract/player-messages.test.ts)이 두 쪽이 맞는지 본다.
import * as v from 'valibot';
import type { JsonValue } from './json.values.ts';

// ---------- 페이지 데이터(stage-build 의 EmbedPageJson 과 같은 꼴) ----------

/** 덱 파일에서 찾은 것 하나 */
export type DeckIssueJson = { rule: string; path: string; message: string };

/** deck.json 그대로. 화면은 title 을 적고 theme 을 처음 고른 테마로 보이며, 나머지는 뜯어보지 않고 플레이어에 넘긴다 */
export type DeckFileJson = { title: string; theme: string; [key: string]: unknown };

/** 주소의 ?deck= 로 고른 덱을 연 결과 */
export type EmbedDeckJson = { ok: true; deck: DeckFileJson; warnings: DeckIssueJson[] } | { ok: false; errors: DeckIssueJson[] };

/**
 * 지금 세대. player 는 플레이어 문서 주소, playerFiles 는 그 문서가 싣는 js·css 의 세대 안 이름이다(다시 띄우기 판정이 견준다).
 * scenes·themes 의 주소는 /g/<세대 id>/ 아래다
 */
export type EmbedGenerationJson = {
	id: string;
	player: string;
	playerFiles: string[];
	scenes: Record<string, { js: string; css: string[] }>;
	themes: Record<string, { css: string; fonts: string[] }>;
	sceneMetas: JsonValue;
};

/** 플레이어를 넣은 화면이 그리는 것. 세대가 아직 없다는 것과 덱 오류를 따로 보인다(빌드 거절과 테마 오류는 그리지 않는다) */
export type EmbedPageJson = {
	generation: EmbedGenerationJson | null;
	deck: EmbedDeckJson;
	/** 처음 그릴 정지 자리 번호(주소의 ?at=) */
	at: number;
};

// ---------- 허브 → 플레이어 ----------

/** deck: 덱을 펴서 정지 자리 at 을 그린다. seq 는 답을 맞추는 번호다 */
export type DeckMessageJson = {
	type: 'deck';
	seq: number;
	deck: DeckFileJson;
	sceneMetas: JsonValue;
	scenes: Record<string, { js: string; css: string[] }>;
	themes: Record<string, { css: string; fonts: string[] }>;
	at: number;
};

/** key: 덮개가 받은 플레이어의 키(물리 키 code) */
export type KeyMessageJson = { type: 'key'; code: string; shiftKey: boolean };

/** theme: 지금 덱의 테마를 바꿔 지금 자리를 다시 그린다 */
export type ThemeMessageJson = { type: 'theme'; theme: string };

export function deckMessage(seq: number, generation: EmbedGenerationJson, deck: DeckFileJson, at: number): DeckMessageJson {
	return {
		type: 'deck',
		seq,
		deck,
		sceneMetas: generation.sceneMetas,
		scenes: generation.scenes,
		themes: generation.themes,
		at
	};
}

export function themeMessage(theme: string): ThemeMessageJson {
	return { type: 'theme', theme };
}

// ---------- 플레이어 → 허브 ----------

/** 들어오는 구간의 실제 전환. 이동마다 한 번 보내며 정지 자리 도착이나 준비 실패의 답과 구분한다. */
export type TransitionJson = {
	type: 'transition';
	seq: number;
	move: number;
	segment: string;
	requested: 'morph' | 'continue';
	actual: 'morph' | 'continue' | 'crossfade';
	matched: string[];
	excluded: { name: string; reason: string }[];
	reason: string | null;
};

/**
 * deck 과, 지금 덱에 대한 key·theme 의 답. key·theme 의 답도 지금 덱의 seq 로 온다. 같은 seq 의 stop 이 여럿 오므로
 * 마지막 stop 이 지금 자리다. theme-unavailable·font-unavailable 은 그 자리의 stop 보다 먼저 온다
 */
export type EmbedReplyJson =
	| TransitionJson
	| { type: 'stop'; seq: number; at: number }
	| { type: 'theme-unavailable'; seq: number; theme: string }
	| { type: 'font-unavailable'; seq: number; theme: string; fonts: string[] }
	| { type: 'deck-rejected'; seq: number; message: string }
	| { type: 'stop-failed'; seq: number; at: number; message: string };

const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const text = v.pipe(v.string(), v.nonEmpty());
const ReplyShape = v.variant('type', [
	v.object({
		type: v.literal('transition'), seq: counter, move: counter, segment: text,
		requested: v.picklist(['morph', 'continue']), actual: v.picklist(['morph', 'continue', 'crossfade']),
		matched: v.array(text), excluded: v.array(v.object({ name: text, reason: text })), reason: v.nullable(text)
	}),
	v.object({ type: v.literal('stop'), seq: v.number(), at: v.number() }),
	v.object({ type: v.literal('theme-unavailable'), seq: v.number(), theme: v.string() }),
	v.object({ type: v.literal('font-unavailable'), seq: v.number(), theme: v.string(), fonts: v.array(v.string()) }),
	v.object({ type: v.literal('deck-rejected'), seq: v.number(), message: v.string() }),
	v.object({ type: v.literal('stop-failed'), seq: v.number(), at: v.number(), message: v.string() })
]);

/** 플레이어의 답. load 의 답(mounted·failed)과 꼴이 맞지 않는 것은 null 이다 */
export function readEmbedReply(data: unknown): EmbedReplyJson | null {
	const result = v.safeParse(ReplyShape, data);
	if (!result.success) return null;
	const reply = result.output;
	if (reply.type === 'transition') {
		if (reply.actual !== 'crossfade' && reply.actual !== reply.requested) return null;
		if ((reply.actual === 'crossfade') !== (reply.reason !== null)) return null;
		if ((reply.actual === 'morph') !== (reply.matched.length > 0)) return null;
		if (reply.requested === 'continue' && reply.excluded.length > 0) return null;
		const names = [...reply.matched, ...reply.excluded.map((item) => item.name)];
		if (new Set(names).size !== names.length) return null;
	}
	return reply;
}
