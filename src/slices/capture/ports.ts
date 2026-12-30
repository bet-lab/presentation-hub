/** 요청한 범위의 응답. 본문을 읽지 않고 끝낼 때에도 흐름을 취소한다. */
export type ServeMedia = (sha256: string, range: string | null) => Promise<{
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array> | null;
}>;

/** 브라우저 안에서 캔버스 넘침을 재는 함수. 측정할 수 없으면 까닭 한 줄이다. quote 를 주면 넘친 글의 앞부분도 적고 투명한 요소는 재지 않는다. */
export type InspectScreen = (canvas: { w: number; h: number; quote?: boolean }) => string | string[];

/** 화면에서 본문 자리만 잘라 낸 네모(화면 px)와, 화면 px 하나가 논리 캔버스 px 의 몇 배인지 */
export type BodyClipJson = { x: number; y: number; width: number; height: number; scale: number };

/** 본문 자리에서 그림의 위와 아래에 남은 빈자리. 논리 캔버스 px 다 */
export type BodyGapsJson = { above: number; below: number };

/**
 * 본문의 세로 균형을 재는 두 함수. find 는 브라우저 안에서 본문 자리를 찾고 measure 는 그 자리만 찍은 그림(PNG)에서 빈자리를 잰다. 재지
 * 않을 장이면 둘 다 null 이다
 */
export type MeasureBody = {
	find: () => BodyClipJson | null;
	measure(png: Uint8Array, clip: BodyClipJson): Promise<BodyGapsJson | null>;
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
