// 지금 판(v: 1)의 덱 파일 꼴. 글로 쓰는 일은 format.wire.ts, 읽는 일은 deck.wire.ts, 구간의 버전을 다루는 일은 takes.wire.ts 가 맡는다.
import type { JsonObject, JsonValue } from './props.values.ts';

/** 멈춤점. at 은 진행도, dur·auto 는 ms 다 */
export type BeatJson = { at: number; dur?: number; ease?: string; auto?: number; notes?: string };

/**
 * 들어오는 전환. 알려진 종류(cut, fade, crossfade, push, zoom, morph, continue)는 아래 열쇠만 갖는다.
 * 이 허브가 모르는 종류는 적힌 열쇠를 모두 그대로 둔다.
 */
export type TransitionJson = {
	kind: string;
	dur?: number;
	ease?: string;
	params?: JsonObject;
	[key: string]: JsonValue | undefined;
};

/** 글꼴과 굵기. font 는 역할(heading, sans, mono)이거나 덱의 테마가 싣는 가족 이름(테마 id 없이)이다 */
export type FontChoiceJson = { font?: string; weight?: number };

/** 덱 전체 글자. scale 은 테마의 글자 크기 단계에 곱하고, title·body 는 제목과 본문의 글꼴·굵기를 바꾼다 */
export type DeckTypeJson = { scale?: number; title?: FontChoiceJson; body?: FontChoiceJson };

/** 구간을 만든 비율. 덱과 다르면 만든 모양을 줄여 가운데에 놓고, fit 이 redraw 면 덱의 비율로 다시 그린다 */
export type SegmentCanvasJson = { w: 1280; h: 720 | 800; fit?: 'redraw' };

/**
 * 요소 하나에 덧씌운 값. at 은 props 에서 시작하는 JSON 포인터(칸의 자리)나 장면 안의 자식 차례(1/2/3)이고, text·tag·of 는 그 요소를
 * 다시 찾을 때 견주는 값이다. size·move·width 는 장면이 받는 캔버스의 px 이다
 */
export type AdjustJson = {
	at: string;
	text?: string;
	tag?: string;
	of?: number;
	font?: string;
	size?: number;
	weight?: number;
	align?: 'left' | 'center' | 'right';
	move?: [number, number];
	width?: number;
	cols?: [number, number];
	swap?: true;
};

/** 구간의 모습. 버전마다 다른 것이고, 구간의 id 와 part 는 버전이 함께 쓴다 */
export type LookJson = {
	/** 장면 id. `<장면>@<커밋>` 은 그 커밋의 장면 코드로 그린다는 뜻이다 */
	scene: string;
	sceneVersion: number;
	seed: number;
	props: JsonObject;
	range?: [number, number];
	beats: BeatJson[];
	enter?: TransitionJson;
	notes?: string;
	/** 출처 줄. 쪽 틀이 이 구간의 화면 아래에 적는다 */
	source?: string;
	/** 이 구간에서 쪽 틀을 끈다. 켜는 것은 덱의 pageFrame 이라 false 만 적는다 */
	pageFrame?: false;
	canvas?: SegmentCanvasJson;
	adjust?: AdjustJson[];
};

/** 버전의 이름표. made 는 만든 날(YYYY-MM-DD), pair 가 같은 다른 구간의 버전은 함께 쓴다 */
export type TakeLabelJson = { id: string; name: string; made?: string; why?: string; pair?: string };
/** 쓰는 버전. 모습은 구간 자신이 갖고 여기에는 자리만 둔다 */
export type UsedTakeJson = TakeLabelJson & { use: true };
/** 쓰지 않는 버전. at 은 이 모습을 남길 때 장면 코드가 있던 커밋이고, 장면 이름이 커밋에 묶이지 않았을 때만 적는다 */
export type KeptTakeJson = TakeLabelJson & LookJson & { at?: string; use?: never };
/** 화면에서는 「버전」이라고 부른다 */
export type TakeJson = UsedTakeJson | KeptTakeJson;

/** takes 는 둘 이상이고 그 가운데 하나만 쓴다. part 가 있는 구간에는 두지 않는다 */
export type SegmentJson = LookJson & { id: string; part?: string; takes?: TakeJson[] };

/** 덱 파일 하나(decks/<id>/deck.json). 지금 판이다 */
export type DeckJson = {
	v: 1;
	id: string;
	title: string;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	derivedFrom?: string;
	/** 쪽 틀. true 면 구간마다 쪽 번호(구간 차례)와 출처 줄을 그린다. 적지 않으면 그리지 않는다 */
	pageFrame?: boolean;
	type?: DeckTypeJson;
	segments: SegmentJson[];
};
