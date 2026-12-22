/** 본문을 온전히 읽지 못하면 브라우저가 나머지를 그릴 수 있어도 수집을 중단한다. */
const messages = {
	requestLimit: '웹 요청 수 한도를 넘었다.',
	partial: '압축된 부분 응답은 수집할 수 없다.',
	encoding: '지원하지 않는 HTTP 본문 인코딩이다.',
	transferLimit: '웹 응답 전송 크기 한도를 넘었다.',
	chunk: 'HTTP 응답 본문을 읽지 못했다.',
	decodedLimit: '웹 응답 해제 크기 한도를 넘었다.',
	decompression: 'HTTP 응답의 압축을 풀지 못했다.',
	incomplete: 'HTTP 응답 본문을 끝까지 읽지 못했다.'
};

/** HTTP 응답이나 압축기가 남긴 세부 내용은 원인에만 두고, 사용자에게는 정해진 문구를 전한다. */
export class WebBodyError extends Error {
	declare private readonly nominal: void;

	private constructor(reason: keyof typeof messages, options?: ErrorOptions) {
		super(messages[reason], options);
	}

	static from(reason: keyof typeof messages, options?: ErrorOptions) {
		return new WebBodyError(reason, options);
	}
}
