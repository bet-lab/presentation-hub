/** 빌드한 허브의 저장·조회와 다른 프로세스의 git status를 겹친다. 기기의 속도와 상관없이 응답의 종류만 본다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { keepAsking } from '../helpers/outside-git.ts';
import { book, fixture, format } from './deck-save-fixture.ts';

const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const titled = (title: string) => format({ ...book, segments: [{ ...book.segments[0], props: { title } }] });

async function open() {
	const repo = await fixture();
	const hub = await repo.start();
	const route = hub.url + '/api/decks/book';
	const get = async () => {
		const response = await fetch(route);
		const text = await response.text();
		return { status: response.status, writable: response.headers.get('x-deck-writable'), text };
	};
	const put = (from: string, body: string) => fetch(route, {
		method: 'PUT', body, headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': tagOf(from) }
	});
	return { ...repo, hub, get, put, record: join(repo.root, '.git/hub-write.json') };
}

it('다른 프로세스가 쉬지 않고 git status를 불러도 잇단 저장은 모두 204, 조회는 모두 쓸 수 있는 200이다', async () => {
	const { root, git, get, put, record, head, initial } = await open();
	const stop = keepAsking(root);
	const answers: unknown[] = [];
	let last = '';
	try {
		for (let i = 0; i < 6; i++) {
			const { status, writable, text } = await get();
			answers.push([status, writable]);
			last = titled('판 ' + i);
			const saved = await put(text, last);
			answers.push(saved.status);
			await saved.arrayBuffer();
		}
	} finally {
		expect(await stop()).toBeGreaterThan(0);
	}
	expect(answers).toEqual(Array.from({ length: 6 }, () => [[200, '1'], 204]).flat());
	expect(await get()).toEqual({ status: 200, writable: '1', text: last });
	expect(existsSync(record)).toBe(false);
	expect(await git('rev-list', '--count', initial + '..' + await head())).toBe('6\n');
	expect(await git('status', '--porcelain')).toBe('');
}, 60_000);

it('기다림보다 오래간 잠금으로 끊긴 저장은 잠금을 치우면 새 쓰기 요청 없이 조회가 풀린다', async () => {
	const { root, git, get, put, record } = await open();
	const lock = join(root, '.git/index.lock');
	await writeFile(join(root, '.git/hooks/reference-transaction'), [
		'#!/bin/sh', 'test "$1" = committed || exit 0', 'dir=$(git rev-parse --absolute-git-dir) || exit 1',
		'test ! -f "$dir/hold-next" || mv "$dir/hold-next" "$dir/index.lock"', ''
	].join('\n'), { mode: 0o700 });
	const { text } = await get();
	await writeFile(join(root, '.git/hold-next'), '다른 작업');
	const next = titled('끊긴 저장');
	expect((await put(text, next)).status).toBe(503);
	expect(existsSync(lock)).toBe(true);
	expect((await get()).status).toBe(503);
	await unlink(lock);
	let answer = await get();
	for (const until = Date.now() + 20_000; answer.status !== 200 && Date.now() < until; answer = await get()) await delay(50);
	expect(answer).toEqual({ status: 200, writable: '1', text: next });
	expect(existsSync(record)).toBe(false);
	expect(await git('status', '--porcelain')).toBe('');
}, 60_000);
