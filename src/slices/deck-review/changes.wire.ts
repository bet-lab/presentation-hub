/** 비교와 돌려보내기, 승인의 답을 읽는다. 구간은 서버가 이미 확인한 덱의 것이라 화면이 쓰는 칸만 본다. */
import * as v from 'valibot';

const text = v.string();
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const pair = v.tuple([v.number(), v.number()]);
const canvas = v.object({ w: v.number(), h: v.number(), fit: v.exactOptional(text) });
const beat = v.looseObject({
	at: v.number(), dur: v.exactOptional(v.number()), ease: v.exactOptional(text), auto: v.exactOptional(v.number()), notes: v.exactOptional(text)
});
const adjust = v.object({
	at: text, text: v.exactOptional(text), tag: v.exactOptional(text), of: v.exactOptional(v.number()),
	font: v.exactOptional(text), size: v.exactOptional(v.number()), weight: v.exactOptional(v.number()),
	align: v.exactOptional(v.picklist(['left', 'center', 'right'])), move: v.exactOptional(pair), width: v.exactOptional(v.number()),
	cols: v.exactOptional(pair), swap: v.exactOptional(v.literal(true))
});
const segment = v.looseObject({
	id: text, scene: text, sceneVersion: v.exactOptional(v.number()), seed: v.exactOptional(v.number()),
	props: v.record(text, v.unknown()), beats: v.array(beat), range: v.exactOptional(pair),
	enter: v.exactOptional(v.looseObject({ kind: text, dur: v.exactOptional(v.number()), ease: v.exactOptional(text) })),
	part: v.exactOptional(text), notes: v.exactOptional(text), source: v.exactOptional(text), pageFrame: v.exactOptional(v.boolean()),
	canvas: v.exactOptional(canvas), adjust: v.exactOptional(v.array(adjust)),
	skip: v.exactOptional(v.literal(true)), section: v.exactOptional(text), take: v.exactOptional(text),
	links: v.exactOptional(v.array(v.object({
		at: text, text: v.exactOptional(text), tag: v.exactOptional(text), of: v.exactOptional(v.number()),
		to: v.exactOptional(v.union([v.object({ segment: text }), v.object({ url: text })]))
	}))),
	marks: v.exactOptional(v.array(v.object({
		at: text, text, nth: v.exactOptional(v.number()), bold: v.exactOptional(v.literal(true)), accent: v.exactOptional(v.literal(true))
	}))),
	/** 구간의 버전. 이름만 온다 */
	takes: v.exactOptional(v.array(v.object({ id: text, name: text, use: v.exactOptional(v.literal(true)) })))
});
const side = v.object({ number: count, first: count, count, segment, picture: v.exactOptional(v.pipe(text, v.regex(/^[a-f0-9]{64}$/))) });
const cause = v.picklist(['props', 'scene', 'code', 'theme', 'adjust', 'canvas', 'beats', 'enter', 'source', 'pageFrame', 'notes', 'takes', 'skip', 'section', 'links', 'marks']);
const change = v.object({
	id: text, kind: v.picklist(['changed', 'added', 'removed', 'moved']), moved: v.boolean(), causes: v.array(cause),
	both: v.boolean(), behind: v.boolean(), now: v.nullable(side), next: v.nullable(side)
});
const deck = v.object({
	id: text, title: text, kind: v.picklist(['changed', 'added', 'removed']),
	canvas: v.object({ now: v.nullable(canvas), next: v.nullable(canvas) }),
	settings: v.array(text), theme: v.boolean(), both: v.boolean(), segments: v.array(change)
});
const changes = v.object({
	live: text, head: text, base: text, tag: text, owner: v.picklist(['hub', 'files']),
	blocks: v.array(v.object({ code: text, message: text, waiting: v.optional(v.literal(true)) })),
	/** 라이브와 실험의 그림을 그린 세대다. 아직 없으면 빈 글이다. */
	built: v.object({ now: text, next: text }), decks: v.array(deck), outside: v.array(text),
	files: v.array(text), setup: v.array(v.picklist(['.gitignore', 'tsconfig.json']))
});

export type ChangeCause = v.InferOutput<typeof cause>;
export type ChangeSide = v.InferOutput<typeof side>;
export type SegmentChange = v.InferOutput<typeof change>;
export type DeckChange = v.InferOutput<typeof deck>;
export type ChangesJson = v.InferOutput<typeof changes>;

function read<T>(schema: v.GenericSchema<unknown, T>, raw: unknown): T | null {
	const result = v.safeParse(schema, raw);
	return result.success ? result.output : null;
}

export const readChanges = (raw: unknown) => read(changes, raw);
/** 서버가 적은 까닭이다. 없으면 빈 글이다. */
export const readMessage = (raw: unknown) => read(v.object({ message: text }), raw)?.message ?? '';
/** 구간이 같아도 다른 그림에 쓴 글이면 보낸 차례로 가른다. */
export const readGone = (raw: unknown) =>
	read(v.object({ gone: v.array(v.object({ deck: text, segment: text, index: v.exactOptional(count) })) }), raw)?.gone ?? [];
/** parent는 요청을 더하기 바로 앞의 커밋이다. */
export const readReturned = (raw: unknown) =>
	read(v.object({ commit: v.pipe(text, v.nonEmpty()), parent: v.pipe(text, v.nonEmpty()), requests: v.array(text) }), raw);

const warning = v.strictObject({
	state: v.literal('warning'), token: v.pipe(text, v.regex(/^[a-f0-9]{64}$/)), message: v.pipe(text, v.nonEmpty())
});
/** 서버가 두 커밋을 검사하고 아직 반영하지 않은 응답만 확인에 쓴다. */
export const readWarning = (raw: unknown) => read(warning, raw);

const looks = v.object({
	state: v.picklist(['landed', 'unchanged']),
	kept: v.exactOptional(v.array(v.object({ segments: v.array(text) })), []),
	unkept: v.exactOptional(v.array(v.object({ deck: v.nullable(text), message: text })), [])
});
/** 합친 답이면 버전으로 남긴 앞 모습의 장수와 남기지 못한 까닭을 알리는 줄이다. 합친 답이 아니면 null이다. */
export function readLanded(raw: unknown): string[] | null {
	const found = read(looks, raw);
	if (!found) return null;
	const total = found.kept.reduce((sum, { segments }) => sum + segments.length, 0);
	return [...(total ? [`슬라이드 ${total}장의 앞 모습을 버전으로 남겼습니다.`] : []),
		...found.unkept.map(({ deck, message }) => (deck === null ? '' : deck + ': ') + message)];
}

const versions = v.object({ versions: v.array(v.object({ commit: v.pipe(text, v.nonEmpty()), tag: text })) });
/** 이력의 맨 위 판이다. 태그가 없으면 덱을 지운 판이라 열 것이 없다. */
export function readVersion(raw: unknown) {
	const last = read(versions, raw)?.versions.at(0);
	return last?.tag ? last.commit : null;
}
/** 덱의 한 판을 지금 장면으로 연 것이다. dropped는 읽을 수 없어 뺀 구간이고, 정지 자리의 번호는 뺀 뒤에 센다. */
export const readStops = (raw: unknown) => read(v.object({ generation: v.pipe(text, v.nonEmpty()), dropped: v.array(text), sourceStops: v.exactOptional(v.array(count)) }), raw);

const font = v.object({ font: v.exactOptional(text), weight: v.exactOptional(v.number()) });
const fullDeck = v.object({
	title: text, canvas, theme: text, derivedFrom: v.exactOptional(text), pageFrame: v.exactOptional(v.boolean()),
	type: v.exactOptional(v.object({ scale: v.exactOptional(v.number()), title: v.exactOptional(font), body: v.exactOptional(font) })),
	language: v.exactOptional(v.picklist(['ko', 'en', 'mixed'])),
	sections: v.exactOptional(v.array(v.object({ id: text, name: text }))),
	runs: v.exactOptional(v.array(v.object({ id: text, name: text, segments: v.array(text) }))),
	footer: v.exactOptional(v.object({ text: v.exactOptional(text), date: v.exactOptional(text) })), firstPage: v.exactOptional(v.number()),
	segments: v.array(v.object({ id: text, beats: v.array(v.unknown()) }))
});
export type FullDeck = v.InferOutput<typeof fullDeck>;
/** 덱 파일의 원문. 덱 설정의 앞뒤 값과 뺀 구간의 정지 자리를 셀 때만 읽는다. */
export const readDeck = (raw: unknown) => read(fullDeck, raw);
export const readThemes = (raw: unknown) => read(v.object({ themes: v.array(v.object({ id: text, name: text })) }), raw)?.themes ?? [];

/** 지금 보고 있는 한 덱의 슬라이드만 합쳐질 때는 이미 화면에 전체 범위가 보인다. */
export function needsConfirmation({ decks, files }: ChangesJson) {
	const [deck] = decks;
	return decks.length !== 1 || files.length !== 1 || files[0] !== 'decks/' + deck.id + '/deck.json' ||
		deck.kind !== 'changed' || deck.settings.length > 0 || !deck.segments.length ||
		deck.segments.some((item) => !item.next || item.behind || item.causes.includes('takes'));
}
