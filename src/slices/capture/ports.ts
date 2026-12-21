/** 요청한 범위의 응답. 본문을 읽지 않고 끝낼 때에도 흐름을 취소한다. */
export type ServeMedia = (sha256: string, range: string | null) => Promise<{
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array> | null;
}>;

/** 브라우저 안에서 캔버스 넘침을 재는 함수. 측정할 수 없으면 까닭 한 줄이다. */
export type InspectScreen = (canvas: { w: number; h: number }) => string | string[];
