/** 프록시가 적어 준 사람의 이름을 커밋에 쓸 수 있는 글로 읽는지, 그 이름이 그 요청에서 시작한 일에만 닿는지 본다. */
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { byEditor, byHub, editorName, editorOf, forwarded, HUB_NAME, nameOfEditor } from './editor.server.ts';

const user = (name: string, login = 'someone@example.com') =>
	new Headers({ 'x-forwarded-for': '100.64.0.1', 'tailscale-user-login': login, 'tailscale-user-name': name });

/** Tailscale이 ASCII 밖의 이름을 적는 꼴이다. 한 낱말이 75자를 넘으면 빈칸으로 나눈다. */
const encoded = (...words: string[]) => words.map((word) =>
	'=?utf-8?q?' + [...Buffer.from(word)].map((byte) => byte === 0x20 ? '_' : '=' + byte.toString(16).padStart(2, '0')).join('') + '?=').join(' ');

describe('사람의 이름', () => {
	it.each([
		['Hong Gildong', 'Hong Gildong'], ['  Hong   Gildong ', 'Hong Gildong'], [encoded('홍길동'), '홍길동'], [encoded('홍 길동'), '홍 길동'],
		[encoded('아주 긴 ', '이름'), '아주 긴 이름'], ['=?UTF-8?Q?=EA=B9=80_A?=', '김 A'], ['a_b', 'a_b'], ['100%', '100%']
	])('%j를 %j로 읽는다', (raw, name) => {
		expect(editorName(user(raw))).toBe(name);
	});

	it('커밋의 저자 줄을 깨뜨리는 글자는 뺀다', () => {
		expect(editorName(user(encoded('홍길동 <a>\n\0\u202e x')))).toBe('홍길동 a x');
	});

	it('이메일은 @ 앞만 남긴다', () => {
		expect(editorName(user('hong@example.com'))).toBe('hong');
		expect(editorName(user('Hong Gildong (hong@example.com)'))).toBe('Hong Gildong (hong)');
	});

	it.each(['', '...', '=?utf-8?q?=ff?=', '=?utf-8?q?=zz?='])('이름으로 쓸 수 없는 %j 대신 로그인의 @ 앞을 쓴다', (raw) => {
		expect(editorName(user(raw))).toBe('someone');
	});

	it('아주 긴 이름은 글자를 쪼개지 않고 자른다', () => {
		expect(editorName(user(encoded('a' + '😀'.repeat(200))))).toBe('a' + '😀'.repeat(79));
		expect(editorName(user(encoded('가'.repeat(200))))).toBe('가'.repeat(80));
	});

	it('Tailscale이 사람을 적지 않은 요청에는 이름이 없다', () => {
		expect(editorName(new Headers({ 'x-forwarded-for': '100.64.0.1' }))).toBeNull();
		expect(editorName(new Headers({ 'tailscale-user-login': '@', 'tailscale-user-name': '' }))).toBeNull();
	});

	it('이력에 보이는 저자에서도 이메일은 @ 앞만 남기고, 허브의 이름은 사람으로 읽지 않는다', () => {
		expect([HUB_NAME, '', '홍길동', 'hong@example.com', 'Hong (hong@example.com)'].map(editorOf)).toEqual([null, null, '홍길동', 'hong', 'Hong (hong)']);
	});
});

it('프록시가 붙이는 헤더가 하나라도 있으면 거쳐 온 요청이다', () => {
	expect(forwarded(new Headers({ host: '127.0.0.1:18460', origin: 'http://127.0.0.1:18460' }))).toBe(false);
	for (const name of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'tailscale-user-login', 'tailscale-user-name']) {
		expect(forwarded(new Headers({ [name]: '' })), name).toBe(true);
	}
});

it('이름은 그 요청에서 시작한 일에만 닿고, 겹친 요청끼리 섞이지 않는다', async () => {
	const seen: (string | null)[] = [];
	const job = (ms: number) => async () => {
		await sleep(ms);
		seen.push(nameOfEditor());
	};
	await Promise.all([byEditor('느린 사람', job(20)), byEditor('빠른 사람', job(1)), job(5)()]);
	expect(seen).toEqual(['빠른 사람', null, '느린 사람']);
	expect(nameOfEditor()).toBeNull();
});

it('사람의 요청 안에서도 허브가 대신 하는 일에는 이름이 닿지 않고, 그 일이 끝나면 돌아온다', async () => {
	await byEditor('요청한 사람', async () => {
		expect(await byHub(async () => {
			await sleep(1);
			return nameOfEditor();
		})).toBeNull();
		expect(nameOfEditor()).toBe('요청한 사람');
	});
});
