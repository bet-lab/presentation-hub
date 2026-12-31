// Node 어댑터가 만든 요청에서 쓰기 도착과 연결 종료만 관찰한다. 취소 신호는 어댑터가 보낸다.
globalThis.Request = class extends Request {
	constructor(input: RequestInfo | URL, init?: RequestInit) {
		super(input, init);
		if (new URL(this.url).pathname === '/api/hub/request' && this.headers.has('if-match')) {
			console.log('받기 도착');
			this.signal.addEventListener('abort', () => console.log('받기 연결 종료'), { once: true });
		}
	}
};
