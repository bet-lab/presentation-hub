/** 문자열 안의 JSON 구두점은 값의 일부이고, 필드를 두 번 보내면 동작을 선택하지 않는다. */
import { expect, it } from 'vitest';
import { reviewAction, singleStringField } from './write-request.wire.ts';

it('동작이 없거나 알 수 없는 필드, 중복 필드, 잘못된 JSON은 거절한다', () => {
	expect(reviewAction(' { "action" : "accept" } ')).toBe('accept');
	expect(reviewAction('{"action":"discard"}')).toBe('discard');
	for (const input of ['{}', 'null', '[]', '{', '{"action":"accept","path":"a"}', '{"action":"drop"}',
		'{"action":"accept","action":"discard"}', '{"action":1}', '{"action":false}', '{"action":"accept","a\\u0063tion":"accept"}']) {
		expect(reviewAction(input)).toBeNull();
	}
});

it('따옴표와 이스케이프가 뒤섞인 제목을 보존하고 키를 덧붙인 입력은 거절한다', () => {
	let seed = 890;
	const chars = '":{ }a,한글\n\u0000\\';
	for (let i = 1; i <= 256; i++) {
		const title = Array.from({ length: i }, () => {
			seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
			return chars[seed % chars.length];
		}).join('');
		const text = JSON.stringify({ title });
		expect(singleStringField(text, 'title')).toBe(title);
		expect(singleStringField(text.slice(0, -1) + ',"title":"덧붙임"}', 'title')).toBeNull();
	}
});
