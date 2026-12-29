/**
 * 매체 파일 하나의 최대 크기. GitHub는 100 MiB를 1바이트라도 넘는 파일이 섞인 push를 통째로 거절한다.
 * 매체를 폴더로 주고받는 허브도 같은 한도로 넣는다. 나중에 Git 원격으로 옮길 때 올릴 수 없는 파일이 남지 않게 한다.
 */
export const MEDIA_FILE_LIMIT = 100 * 1024 * 1024;

/** 저장소에 접근한 뒤 개별 파일이 없거나 실제 바이트가 등록과 다를 때에만 쓴다. */
export class InvalidMediaBytes extends Error {
	declare private readonly nominal: void;

	/** 파일 하나의 실패만 해시와 함께 알린다. 저장소가 준 오류 원문은 받지 않는다. */
	static of(hash: string, reason:
		'매체가 없습니다.' | '매체의 크기가 다릅니다.' | '매체가 중간에 끊겼습니다.' |
		'매체 크기를 초과했습니다.' | '매체의 크기·해시·형식이 메타와 다릅니다.'
	): InvalidMediaBytes {
		return new InvalidMediaBytes(reason + ' ' + hash);
	}
}

/** 원격 저장소에 닿지 못한 실패. 라이브 동기화는 다음 주기에 다시 시도한다. 경로는 화면에 넘기지 않는다. */
export class MediaStoreUnavailable extends Error {
	declare private readonly nominal: void;
	constructor(cause?: unknown) {
		super('그림·영상 저장소에 접근할 수 없습니다.', { cause });
	}

	static from(cause: unknown): MediaStoreUnavailable {
		return cause instanceof MediaStoreUnavailable ? cause : new MediaStoreUnavailable(cause);
	}
}

/** 로그 한 줄에 담을 만큼만 적는다. */
const listed = (hashes: readonly string[]) =>
	hashes.slice(0, 10).join(', ') + (hashes.length > 10 ? ` 외 ${hashes.length - 10}개` : '');

/** 저장소에는 닿았지만 커밋이 가리키는 매체가 아직 없다. 그 매체를 가진 허브가 올리면 풀린다. 어느 매체인지는 화면에 넘기지 않는다. */
export class MediaNotUploaded extends Error {
	declare private readonly nominal: void;

	static of(hashes: readonly string[]): MediaNotUploaded {
		return new MediaNotUploaded('저장소에 아직 올라오지 않은 그림·영상이 있습니다. ' + listed(hashes));
	}
}

/** 저장소가 받지 않는 크기다. 다시 시도해도 풀리지 않는다. 어느 매체인지는 화면에 넘기지 않는다. */
export class MediaTooLarge extends Error {
	declare private readonly nominal: void;

	static of(hashes: readonly string[]): MediaTooLarge {
		return new MediaTooLarge('저장소가 받지 않는 크기의 그림·영상이 있습니다. ' + listed(hashes));
	}
}
