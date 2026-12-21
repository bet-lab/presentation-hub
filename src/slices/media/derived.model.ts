import type { ByteSize } from './byte-range.values.ts';
import type { DerivedRole, PolicyVersion } from './derived.values.ts';
import type { MediaHash } from './media-hash.values.ts';

// 원본과 파생본의 관계. 관계 파일 하나가 관계 하나다(media/derived/<원본 sha256>/<역할>.v<판>.<파생본 sha256>.json).

/** 한 원본의 파생본 하나. 어느 원본의 것인지는 관계 파일이 든 폴더가 정한다 */
export class Derivative {
	declare private readonly nominal: void;
	constructor(
		readonly role: DerivedRole,
		readonly version: PolicyVersion,
		readonly hash: MediaHash
	) {}
}

/** 같은 그림을 표시하는 후보 하나. 메타 파일의 기록 대신 이 기기의 바이트를 잰 크기다 */
export class ImageCandidate {
	declare private readonly nominal: void;
	constructor(
		readonly hash: MediaHash,
		readonly size: ByteSize
	) {}
}
