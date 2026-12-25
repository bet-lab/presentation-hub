/** 매체를 나르다 실패한 까닭을 회차의 종류와 서버 로그의 글로 옮기는 규칙을 본다. */
import { expect, it } from 'vitest';
import { transferProblem, transferReason } from './sync-stores.server.ts';
import { MediaNotUploaded, MediaStoreUnavailable, MediaTooLarge } from './store.server.ts';

const hash = 'a'.repeat(64);

it('닿지 못함, 아직 없음, 너무 큼을 가르고 나머지는 전송 실패로 본다', () => {
	expect([new MediaStoreUnavailable(), MediaNotUploaded.of([hash]), MediaTooLarge.of([hash]), new Error(hash), null].map(transferProblem))
		.toEqual(['offline', 'absent', 'oversize', 'transfer', 'transfer']);
});

it('로그에는 매체의 해시를 남기고, 기기 경로가 든 시스템 오류는 코드만 남긴다', () => {
	expect(transferReason(MediaTooLarge.of([hash]))).toContain(hash);
	expect(transferReason(new Error('매체가 없습니다. ' + hash))).toBe('매체가 없습니다. ' + hash);
	const failure = Object.assign(new Error("ENOENT: no such file or directory, open '/기기/경로'"), { code: 'ENOENT' });
	expect(transferReason(failure)).toBe('매체를 나르지 못했습니다. (ENOENT)');
	expect(transferReason('글')).toBe('매체를 나르지 못했습니다.');
});
