/** 요청한 범위의 응답. 본문을 읽지 않고 끝낼 때에도 흐름을 취소한다. */
export type ServeMedia = (sha256: string, range: string | null) => Promise<{
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array> | null;
}>;

/** 브라우저 안에서 캔버스 넘침을 재는 함수. 측정할 수 없으면 까닭 한 줄이다. quote 를 주면 넘친 글의 앞부분도 적고 투명한 요소는 재지 않는다. */
export type InspectScreen = (canvas: { w: number; h: number; quote?: boolean }) => string | string[];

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
