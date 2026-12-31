/** 새 발표에서 가리켜 남길 때만 선택적으로 그림을 대조한다. 파일 본문과 기존 명령은 바꾸지 않는다. */
import { expect, it } from 'vitest';
import { requestInput } from './request-input.wire.ts';

it('이전 등록 형식과 새 그림 확인 값을 받되 빈 값이나 상태 변경에 붙인 값은 거절한다', () => {
	const legacy = { deck: 'demo', target: { segment: 'shape', marks: [] }, text: '옮기기' };
	const picture = '1a'.repeat(32);
	expect(requestInput(legacy, true)).toEqual(legacy);
	expect(requestInput({ ...legacy, picture }, true)).toEqual({ ...legacy, picture });
	for (const bad of [null, '', picture.slice(1), picture.toUpperCase(), {}, []]) {
		expect(requestInput({ ...legacy, picture: bad }, true)).toBeNull();
	}
	expect(requestInput({ status: 'doing', picture }, false)).toBeNull();
});

it('있는 요청에는 글만 보내거나 상태를 보낸다. 둘을 섞거나 대상을 바꾸는 입력은 거절한다', () => {
	expect(requestInput({ text: '고친 글' }, false)).toEqual({ text: '고친 글' });
	for (const bad of [{ text: 3 }, { text: '글', status: 'open' }, { text: '글', target: { segment: 'a' } }, {}]) expect(requestInput(bad, false)).toBeNull();
	expect(requestInput({ text: '고친 글' }, true)).toBeNull();
});
