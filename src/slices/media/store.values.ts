/** 동기화가 자동 재시도를 멈춰야 하는 원격 저장소 접근 실패. 경로는 화면에 넘기지 않는다. */
export class MediaStoreUnavailable extends Error {
	declare private readonly nominal: void;
	constructor(cause?: unknown) {
		super('매체 저장소에 접근할 수 없습니다.', { cause });
	}

	static from(cause: unknown): MediaStoreUnavailable {
		return cause instanceof MediaStoreUnavailable ? cause : new MediaStoreUnavailable(cause);
	}
}
