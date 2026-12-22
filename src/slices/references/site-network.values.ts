/** 본문을 온전히 읽지 못하면 브라우저가 나머지를 그릴 수 있어도 수집을 중단한다. */
export class WebBodyError extends Error {
	declare private readonly nominal: void;
}
