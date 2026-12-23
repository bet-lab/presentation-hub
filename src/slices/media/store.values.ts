/** 원격 저장소에 닿지 못한 실패. 라이브 동기화는 다음 주기에 다시 시도한다. 경로는 화면에 넘기지 않는다. */
export class MediaStoreUnavailable extends Error {
	declare private readonly nominal: void;
	constructor(cause?: unknown) {
		super('매체 저장소에 접근할 수 없습니다.', { cause });
	}

	static from(cause: unknown): MediaStoreUnavailable {
		return cause instanceof MediaStoreUnavailable ? cause : new MediaStoreUnavailable(cause);
	}
}
