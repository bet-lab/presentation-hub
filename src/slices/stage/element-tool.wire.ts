// 편집기가 무대의 요소를 고르고 재는 명령과 그 답. 좌표와 길이는 모두 장면이 받는 캔버스의 px 다.
import * as v from 'valibot';

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const coordinate = v.pipe(v.number(), v.finite());
const words = v.pipe(v.string(), v.nonEmpty());
const stamp = {
	type: v.literal('element-tool'),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	segment: words, load: positive, seq: positive, batch: positive, serial: positive
};
// of 가 0 인 잃은 값도 묻는다. 찾은 요소가 없다고 답한다
const place = v.strictObject({ at: words, text: v.optional(words), tag: v.optional(words), of: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))) });
const command = v.variant('act', [
	v.strictObject({ ...stamp, act: v.literal('look'), place: v.nullable(place) }),
	v.strictObject({ ...stamp, act: v.literal('pick'), x: coordinate, y: coordinate }),
	v.strictObject({ ...stamp, act: v.literal('up') }),
	v.strictObject({ ...stamp, act: v.literal('next-text') }),
	v.strictObject({ ...stamp, act: v.literal('hover'), x: coordinate, y: coordinate }),
	// 목록의 항목은 덱의 판독기(deck-plan.wire.ts 의 readAdjust)가 읽는다
	v.strictObject({ ...stamp, act: v.literal('try'), adjust: v.nullable(v.array(v.unknown())) })
]);

/** 요소를 가리키는 자리. 덱 파일의 adjust 항목이 적는 네 칸과 같다 */
export type PlaceJson = v.InferOutput<typeof place>;
export type ElementCommandJson = v.InferOutput<typeof command>;

export type BoxJson = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** 글자의 값. family 는 테마 id 를 뺀 가족의 이름이고, 테마가 싣지 않는 글꼴이면 null 이다. size 는 요소에 걸 값의 단위다 */
export type LettersJson = {
	readonly family: string | null;
	/** 테마의 세 역할 중 첫 글꼴이 하나에만 맞을 때 그 역할 */
	readonly role?: 'heading' | 'sans' | 'mono';
	readonly size: number;
	readonly weight: number;
	readonly align: 'left' | 'center' | 'right';
};

/** 옮긴 자리의 가로 1 과 세로 1 이 캔버스에서 옮기는 거리 [가로, 세로]. 돌리거나 기울인 묶음 안에서는 값의 가로가 화면의 가로가 아니다 */
export type ShiftJson = { readonly x: readonly [number, number]; readonly y: readonly [number, number] };

export type ElementWarningJson = 'outside' | 'overlap' | 'pushes';

/** 고른 요소. own 과 all 은 지금 건 목록에서의 차례이고, try 로 건 목록이 있으면 그 목록의 차례다 */
export type PickedJson = {
	/** 이 요소 하나만 가리키는 자리 */
	readonly place: PlaceJson;
	readonly link?: number | undefined;
	/** 글 목록의 항목이면 목록의 자리와, 그 목록의 다른 항목을 지금 보이는 요소의 수 */
	readonly list: { readonly at: string; readonly shown: number } | null;
	/** 이 요소의 항목과 목록 칸 전체의 항목이 몇 번째인지 */
	readonly own: number | null;
	readonly all: number | null;
	/** 첫 글에 글자 값을 건 항목 번호. 무대가 덮어쓴 순서다 */
	readonly letterItems?: readonly number[];
	readonly name: string;
	readonly text: string;
	/** 더 올라갈 묶음이 없다 */
	readonly top: boolean;
	readonly box: BoxJson;
	/** 요소에 건 폭 1 이 캔버스의 몇 px 인지 */
	readonly unit: number;
	/** 끈 거리를 옮긴 자리의 값으로 바꾸는 데 쓴다. 옮겨지지 않는 요소면 null 이다 */
	readonly shift: ShiftJson | null;
	/** 끌 때 붙을 자리 */
	readonly lines: { readonly x: readonly number[]; readonly y: readonly number[] };
	/** without 은 own 을 뺀 값이고 scene 은 요소에 덧씌운 값을 모두 뺀 값이다 */
	readonly letters: { readonly now: LettersJson; readonly without: LettersJson; readonly scene: LettersJson } | null;
	/** 도형 안의 요소처럼 폭이 듣지 않으면 null 이다 */
	readonly width: { readonly now: number; readonly without: number } | null;
	/** 정렬을 바꾸면 글이 움직이는지. 글 폭만큼만 놓여 옮길 자리가 없는 요소는 거짓이다 */
	readonly aligns: boolean;
	readonly warn: readonly ElementWarningJson[];
};

/** 두 단으로 나눈 묶음 */
export type ColumnsJson = {
	readonly place: PlaceJson;
	readonly own: number | null;
	readonly box: BoxJson;
	/** 두 단 사이 가운데의 x */
	readonly split: number;
	/** 화면에 놓인 차례의 두 단 폭. base 는 이 묶음의 항목을 뺀 폭이다 */
	readonly widths: readonly [number, number];
	readonly base: readonly [number, number];
	/** 보이는 자식이 둘이라 좌우를 바꿀 수 있다 */
	readonly pair: boolean;
	readonly swapped: boolean;
};

export type ElementAnswerJson =
	| { readonly act: 'look' | 'pick' | 'up' | 'next-text'; readonly picked: PickedJson | null; readonly columns: ColumnsJson | null }
	| { readonly act: 'hover'; readonly over: BoxJson | null }
	| { readonly act: 'try'; readonly box: BoxJson | null };

type Stamp = Omit<{ [K in keyof typeof stamp]: v.InferOutput<(typeof stamp)[K]> }, 'type'>;
export type ElementStateJson = { readonly type: 'element-state' } & Readonly<Stamp> & ElementAnswerJson;

/** 모양이 맞는 명령만 읽는다. 다른 메시지이거나 틀린 명령이면 null 이다 */
export function readElementCommand(data: unknown): ElementCommandJson | null {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'element-tool') return null;
	const read = v.safeParse(command, data);
	return read.success && read.output.load <= read.output.seq ? read.output : null;
}

/** 명령의 표식을 그대로 단 답 */
export function elementReply({ generation, document, segment, load, seq, batch, serial }: ElementCommandJson, answer: ElementAnswerJson): ElementStateJson {
	return { type: 'element-state', generation, document, segment, load, seq, batch, serial, ...answer };
}
