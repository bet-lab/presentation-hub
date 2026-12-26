import { expect, it } from 'vitest';
import { newReferenceText, readAddress } from './new-reference.client.ts';

it('주소창에서 복사한 글과 앞을 빼고 적은 주소를 받고, 모을 수 없는 주소는 거절한다', () => {
	expect(readAddress('  https://example.com/a?b=1#c \n')).toBe('https://example.com/a?b=1#c');
	expect(readAddress('example.com/work')).toBe('https://example.com/work');
	expect(readAddress('http://example.com')).toBe('http://example.com');
	expect(readAddress('https://한글.kr/작업')).toBe('https://한글.kr/작업');
	for (const value of ['', '  ', '첫 화면이 좋은 곳', 'example', 'ftp://example.com/a', 'file:///a.pdf', 'javascript:alert(1)',
		'https://localhost:3000/', 'https://name:secret@example.com/', 'https://example.com/a b']) expect(readAddress(value), value).toBeNull();
});

it('요청 글은 할 일, 주소, 설명의 차례이고 설명은 비워도 된다', () => {
	expect(newReferenceText('https://example.com/', ' 첫 화면의 여백이 좋습니다. '))
		.toBe('새 참고를 추가해 주세요.\nhttps://example.com/\n첫 화면의 여백이 좋습니다.');
	expect(newReferenceText('https://example.com/', ' ')).toBe('새 참고를 추가해 주세요.\nhttps://example.com/');
});
