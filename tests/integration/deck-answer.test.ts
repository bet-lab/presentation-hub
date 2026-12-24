/** 저장이 브랜치를 옮기기 전과 뒤에 막혔을 때 덱을 쓰는 요청이 돌려주는 답을 실제 Git에서 고정한다. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tracingChannel } from 'node:diagnostics_channel';
import { writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { expect, it } from 'vitest';
import title from '../../src/scenes/title/scene.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { article, book, fixture, format, original } from './deck-save-fixture.ts';

const origin = 'https://hub.example';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const tag = tagOf(original);
const requests = {
	저장: () => ({
		method: 'PUT', body: format({ ...book, title: '고친 책' }), headers: { 'if-match': tag }
	}),
	삭제: () => ({ method: 'DELETE', headers: { 'if-match': tag } }),
	'삭제 되돌리기': (removal: string) => ({
		method: 'POST', body: JSON.stringify({ undelete: removal }), headers: { 'if-none-match': '*' }
	}),
	이동: () => ({
		method: 'POST', headers: { 'if-match': tag },
		body: JSON.stringify({
			to: { id: 'article', etag: tagOf(format(article)) }, count: 1, undo: false,
			from: { ...book, segments: [] }, deck: { ...article, segments: [...article.segments, { ...book.segments[0], id: 'b' }] }
		})
	})
};
type Kind = keyof typeof requests;

/** 그 요청이 통할 판이 담긴 저장소를 연다. 후보를 검사하는 동안 할 일은 시험이 바꿔 끼운다. */
async function open(kind: Kind) {
	const repo = await fixture();
	let removal = '';
	if (kind === '삭제 되돌리기') {
		await repo.git('rm', '-qr', 'decks/book');
		await repo.git('commit', '-qm', '덱 book 삭제');
		removal = await repo.head();
	}
	const scenes = async () => ({ scenes: [sceneMeta(title)] });
	const checks = { run: async () => true };
	const service = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
		readCheckout, validate: () => checks.run(),
		decks: { ...deckSaveApi(scenes, scenes), workspaceChanged() {}, workspaceSaved() {} }
	}, { testResources: false });
	repo.close.push(service.close);
	await service.ready;
	const send = async () => {
		const { headers, ...init } = requests[kind](removal);
		const response = await service.decks(new Request(origin + '/api/decks/book', {
			...init, headers: { origin, 'content-type': 'application/json', ...headers }
		}), { id: 'book', ...(kind === '이동' && { move: true }) });
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('etag')).toBeNull();
		return { status: response.status, ...await response.json() };
	};
	return { ...repo, checks, send, stray: join(repo.root, 'memo.txt') };
}

/** 브랜치를 옮긴 바로 다음 Git 명령을 띄우기 전에 한 번만 한다. */
async function afterMove<T>(run: () => Promise<T>, act: () => void) {
	type Spawn = { options: { file: string; args: string[] } };
	const channel = tracingChannel<Spawn>('child_process.spawn');
	let moved = false;
	let done = false;
	const observer = {
		start({ options: { file, args } }: Spawn) {
			if (file !== 'git' || done) return;
			if (!moved) {
				moved = args.includes('update-ref') && args.includes('refs/heads/main');
				return;
			}
			done = true;
			act();
		}
	};
	channel.subscribe(observer);
	try {
		return await run();
	} finally {
		channel.unsubscribe(observer);
		expect(done).toBe(true);
	}
}

const refused = { status: 422, message: '파일 형식과 필수 값, 참조하는 자료를 확인하세요.' };
const stale = { status: 412, message: '내용이 바뀌었습니다. 최신 내용을 다시 확인해 주세요.' };
const paused = { status: 409, message: '외부 변경이나 중단 기록을 먼저 확인해 주세요.' };
const uncertain = { status: 503, message: '저장 결과를 확인할 수 없습니다. 현재 상태를 다시 확인해 주세요.' };

it.each<[Kind, object, object]>([
	['저장', refused, stale],
	['삭제', { status: 422, message: '내용 검사를 통과하지 못해 덱을 지우지 않았습니다.' }, uncertain],
	['삭제 되돌리기', { status: 422, message: '내용 검사를 통과하지 못해 덱을 되돌리지 않았습니다.' }, uncertain],
	['이동', { status: 422, message: '내용 검사를 통과하지 못해 구간을 옮기지 않았습니다.' }, uncertain]
])('%s의 답은 브랜치를 옮기기 전의 거절과 옮긴 뒤의 문제를 구분한다', async (kind, invalid, moved) => {
	const { root, head, checks, send, stray } = await open(kind);
	const start = await head();
	checks.run = async () => false;
	expect(await send()).toEqual(invalid);

	// 후보를 검사하는 동안 덱 밖에 새 파일이 생겼다.
	checks.run = async () => { writeFileSync(stray, '메모'); return true; };
	expect(await send()).toEqual(stale);
	expect(await head()).toBe(start);
	await rm(stray);

	// 옮긴 직후 다른 프로세스가 그 위에 커밋했다.
	checks.run = async () => true;
	const git = (...args: string[]) => execFileSync('git', [
		// CI 기기에는 커밋 작성자 설정이 없다.
		'-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', ...args
	], { cwd: root, encoding: 'utf8' }).trim();
	let next = '';
	expect(await afterMove(send, () => {
		next = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', '다른 커밋');
		git('update-ref', 'refs/heads/main', next);
	})).toEqual(moved);
	expect(await head()).toBe(next);
}, 60_000);

it.each<[Kind, object]>([['저장', paused], ['삭제', uncertain], ['삭제 되돌리기', uncertain], ['이동', uncertain]])(
	'%s 도중 브랜치를 옮긴 뒤 모르는 파일이 생겼을 때의 답', async (kind, expected) => {
		const { head, send, stray } = await open(kind);
		const start = await head();
		expect(await afterMove(send, () => writeFileSync(stray, '메모'))).toEqual(expected);
		expect(await head()).not.toBe(start);
	}, 60_000
);
