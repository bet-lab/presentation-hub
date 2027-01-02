// 경계. 모든 덱의 슬라이드 목록(/slides.json)의 꼴과, 브라우저가 받은 값을 읽는 일. 목록은 서버의 slideList 가 짓는다.
import * as v from 'valibot';

/**
 * 슬라이드 한 장. 내용(props)은 싣지 않는다. 넣거나 지울 때 그 덱의 파일을 다시 읽는다.
 * name 은 장면을 만들 때 붙인 설명이다. stops 는 멈춤 지점의 수, look 은 그 모습의 그림 이름, same 은 내용의 이름이다(picture-look).
 * whole 은 노트와 버전까지 든 온 구간의 이름이고, 지우기 전에 본 것과 견준다. kept 는 쓰지 않는 버전의 수이고, 없으면 적지 않는다
 */
export type SlideJson = {
	id: string;
	title: string;
	name: string;
	scene: string;
	texts: string[];
	notes: string[];
	source?: string;
	stops: number;
	look: string;
	same: string;
	whole: string;
	kept?: number;
	section?: string;
	skip?: true;
};

/** 덱 하나와 그 차례의 슬라이드. derivedFrom 은 복제한 덱의 원본, since 는 이 이름의 덱이 생긴 커밋이다. 둘 다 id 를 이어 쓴 다른 덱을 가리는 데 쓴다. edited 는 덱을 마지막으로 고친 때(1970년부터의 ms)다. 모르면 없다 */
export type SlideDeckJson = { id: string; title: string; theme: string; language?: 'ko' | 'en' | 'mixed'; canvas: { w: 1280; h: 720 | 800 }; derivedFrom?: string; since?: string; edited?: number; slides: SlideJson[] };

/** generation 이 null 이면 아직 성공한 빌드가 없어 그림을 청할 수 없다. 읽지 못한 덱은 unreadable 에 있다 */
export type SlideListJson = { generation: string | null; decks: SlideDeckJson[]; unreadable: { id: string }[] };

const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const SlideShape = v.object({
	id: v.string(),
	title: v.string(),
	name: v.string(),
	scene: v.string(),
	texts: v.array(v.string()),
	notes: v.array(v.string()),
	source: v.optional(v.string()),
	stops: Count,
	look: v.string(),
	same: v.string(),
	whole: v.string(),
	kept: v.optional(Count),
	section: v.optional(v.string()),
	skip: v.optional(v.literal(true))
});
const ListShape = v.object({
	generation: v.nullable(v.string()),
	decks: v.array(v.object({
		id: v.string(),
		title: v.string(),
		theme: v.string(),
		language: v.exactOptional(v.picklist(['ko', 'en', 'mixed'])),
		canvas: v.object({ w: v.literal(1280), h: v.picklist([720, 800]) }),
		derivedFrom: v.optional(v.string()),
		since: v.optional(v.string()),
		// 차례와 날짜에만 쓴다. 날짜로 적을 수 없는 값은 그 덱에서만 버린다
		edited: v.fallback(v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(8.64e15))), undefined),
		slides: v.array(SlideShape)
	})),
	unreadable: v.array(v.object({ id: v.string() }))
});

/** 받은 목록을 읽는다. 꼴이 틀리면 null 이다. 모르는 열쇠는 버린다 */
export function readSlideList(raw: unknown): SlideListJson | null {
	const parsed = v.safeParse(ListShape, raw);
	if (!parsed.success) return null;
	const list: SlideListJson = parsed.output;
	return list;
}

const Built = v.object({ ok: v.literal(true), generation: v.string() });
const Changed = v.object({ revision: v.string(), saved: v.optional(v.unknown()) });
const Access = v.object({ writable: v.boolean(), held: v.boolean() });

function parsed<T>(schema: v.GenericSchema<unknown, T>, text: string): T | null {
	try {
		const read = v.safeParse(schema, JSON.parse(text));
		return read.success ? read.output : null;
	} catch {
		return null;
	}
}

/** 빌드 알림의 글에서 새 세대를 읽는다. 실패한 빌드면 null 이다 */
export const builtGeneration = (text: string): string | null => parsed(Built, text)?.generation ?? null;

/** 덱이 바뀌었다는 알림인지. 이미 알린 것을 커밋했다는 알림(saved)은 새로 읽을 것이 없다 */
export function decksChanged(text: string): boolean {
	const notice = parsed(Changed, text);
	return notice !== null && notice.saved === undefined;
}

/** 이 공간에 저장할 수 있는지(/api/access). held 는 허브 밖의 변경 때문에 잠긴 것이다. 꼴이 틀리면 null 이다 */
export function readAccess(raw: unknown): { writable: boolean; held: boolean } | null {
	const read = v.safeParse(Access, raw);
	return read.success ? read.output : null;
}
