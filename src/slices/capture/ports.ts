/** 요청한 범위의 응답. 본문을 읽지 않고 끝낼 때에도 흐름을 취소한다. */
export type ServeMedia = (sha256: string, range: string | null) => Promise<{
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array> | null;
}>;

/** 브라우저 안에서 캔버스 넘침을 재는 함수. 측정할 수 없으면 까닭 한 줄이다. quote 를 주면 넘친 글의 앞부분도 적고 투명한 요소는 재지 않는다. */
export type InspectScreen = (canvas: { w: number; h: number; quote?: boolean }) => string | string[];

type SkippedJson = { reason: 'no-subtitle' | 'intentional-overlap' | 'no-figure' | 'disabled' | 'uncertain-subtitle' };
type ClearanceJson = { gap: number; minimum: number } | SkippedJson | null;
/** 간격을 잴 때는 겹침을 확인하도록 부제 위 한 줄부터 찍는다. balance 는 쏠림을 잴 첫 줄이다 */
type BodyClipJson = {
	x: number; y: number; width: number; height: number; scale: number;
	balance: number | null; clearance: { minimum: number; left: number; right: number; origin: number; before: number; first: number } | SkippedJson | null;
};
export type BodyResultJson = { body?: { above: number; below: number }; clearance: ClearanceJson };

/** 이미 그린 자리에서 부제 간격을 재고, 다 든 자리라면 같은 그림으로 쏠림도 잰다 */
export type MeasureBody = {
	find: (settled: boolean) => BodyClipJson | SkippedJson | null;
	measure(png: Uint8Array, clip: BodyClipJson): Promise<BodyResultJson>;
};

/**
 * 테마가 글자 크기로 정한 값(steps)과 화면에 보이는 글의 크기(texts). 논리 캔버스 px 다. plot 은 장면이 그래프 글자라고 밝힌 글의 역할과
 * 강약이고, heavy 는 테마가 굵은 글자로 정한 굵기다
 */
export type TextSizesJson = {
	steps: { name: string; px: number }[]; texts: { text: string; px: number; plot: boolean }[];
	plot: { role: string; text: string; px: number | null; weight: number; contrast: number | null }[]; heavy: number;
};

/** 브라우저 안에서 글의 크기를 읽는 함수와, 거기에 건네는 테마의 글자 크기 이름. 보이는 구간이 없으면 null 이다 */
export type ReadTextSizes = { tokens: readonly string[]; read: (tokens: readonly string[]) => TextSizesJson | null };

/** 세대·입력 서명은 매번 다시 확인한다. cacheable이 참일 때만 같은 서명의 그림과 촬영 작업을 함께 쓴다. */
export type ThumbnailInput = {
	generation: string;
	dir: string;
	signature: string;
	cacheable: boolean;
	canvas: { w: number; h: number };
	stops: number;
	index: number;
	html: string | null;
};
export type ReadThumbnail = (document: boolean) => Promise<ThumbnailInput | { status: number; message: string }>;
