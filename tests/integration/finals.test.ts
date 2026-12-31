/** 최종본의 보관·이름·삭제·되돌리기와 새 덱 만들기를 실제 Git 저장소에서 확인한다. 굽기와 촬영의 답만 시험이 정한다. */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { media, text } from '@presentation-hub/scene-kit/core';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { htmlDocument, jsonForScript } from '../../src/slices/bake/inline-code.server.ts';
import { bindCheckout } from '../../src/slices/content-landing/checkout.server.ts';
import { verifyObjects } from '../../src/slices/content-landing/drop-archive.server.ts';
import { createDeckFile } from '../../src/slices/deck-editing/save.client.ts';
import { sceneSvelte } from '../helpers/pinned.ts';
import { experiment, format } from './deck-save-fixture.ts';
import { deckFile, metaOf, openFinals, page, picture, ready, row, sha, tagOf, type Baked, type Cover } from './finals-fixture.ts';

const LIMIT = 64 * 1024 * 1024 - 1024;

/** 브랜치를 옮긴 바로 뒤에 시험이 끼어드는 자리다. 던지면 저장 결과를 확인하지 못한 채 끊긴 것과 같다. */
const move = vi.hoisted(() => ({ after: async () => {} }));
vi.mock(import('../../src/platform/git.server.ts'), async (load) => {
	const real = await load();
	return {
		...real,
		moveBranch: async (...args: Parameters<typeof real.moveBranch>) => {
			await real.moveBranch(...args);
			await move.after();
		}
	};
});
beforeEach(() => { move.after = async () => {}; });
vi.setConfig({ testTimeout: 120_000 });

/** 닿으면 알리고, 열어 줄 때까지 멈춘다. */
function gate() {
	const reached = Promise.withResolvers<void>();
	const open = Promise.withResolvers<void>();
	onTestFinished(() => open.resolve());
	return { reached: reached.promise, open: open.resolve, wait: async () => { reached.resolve(); await open.promise; } };
}

describe('보관', () => {
	it('기록과 구운 파일, 그때의 덱과 그림을 커밋 하나에 넣고 내용 검사는 다시 돌리지 않는다', async () => {
		const f = await openFinals();
		const before = await f.head();
		const day = new Date();
		const { status, etag, body } = await f.keep();
		expect(status, JSON.stringify(body)).toBe(201);
		const { id, made } = body.final;
		const local = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
		expect(id).toMatch(new RegExp('^' + local + '-[0-9a-f]{8}$'));
		expect(Math.abs(Date.parse(made) - day.getTime())).toBeLessThan(60_000);
		const html = page(sha(format(f.deck)));
		const at = 'finals/' + id + '/';
		const record = {
			v: 1, id, name: '봄 학회', made, deck: { id: 'talk', title: '발표' }, commit: before, html: { sha256: sha(html), size: html.length }, slides: 3, stops: 5
		};
		const text = JSON.stringify(record, null, '\t') + '\n';
		expect(body).toEqual({
			state: 'kept', final: {
				id, name: '봄 학회', made, deck: { id: 'talk', title: '발표', exists: true }, slides: 3, stops: 5, size: html.length, cover: true, etag: tagOf(text)
			}
		});
		expect(etag).toBe(body.final.etag);
		expect(await f.last()).toEqual([
			'최종본 ' + id + ' 보관 (덱 talk)', ...['cover.webp', 'deck.html', 'deck.json', 'final.json'].map((file) => 'A\t' + at + file)
		]);
		expect((await f.git('rev-parse', 'HEAD^')).trim()).toBe(before);
		expect(await f.git('show', 'HEAD:' + at + 'final.json')).toBe(text);
		expect(await readFile(join(f.root, at, 'deck.html'))).toEqual(html);
		expect(await readFile(join(f.root, at, 'cover.webp'), 'utf8')).toBe('그림');
		// 내용 저장소의 장면은 그때 마지막으로 장면을 바꾼 커밋에 묶고, 허브의 장면은 이름 그대로 둔다. 쓰지 않는 버전은 없다.
		expect(await readFile(join(f.root, at, 'deck.json'), 'utf8')).toBe(format({
			...f.deck, segments: [row('cover', 'title', { notes: '쓰는 노트' }), row('chart', 'chart@' + f.scenes), row('map', 'map@' + f.old)]
		}));
		expect(f.validated).toEqual([]);
		expect(f.bake.asked.at(-1)).toEqual({ id: 'talk', deck: sha(format(f.deck)), limit: LIMIT });
		expect(f.bake.changed).toBe(1);
		expect((await f.list()).body).toEqual({ writable: true, finals: [body.final], unreadable: [] });
		await f.clean();
	});

	it('덱을 고치고 버전과 장면을 지우고 덱까지 지워도 구운 파일과 기록이 바이트까지 그대로다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const seen = async () => ({
			tree: await f.tree(final.id), html: Buffer.from(await (await f.get(final.id)).arrayBuffer()).toString('base64'),
			cover: await (await f.cover(final.id)).text()
		});
		const before = await seen();
		expect(Buffer.from(before.html, 'base64')).toEqual(page(sha(format(f.deck))));
		expect(before.cover).toBe('그림');

		const [first, chart, map] = f.deck.segments;
		await f.save({ ...f.deck, title: '고친 발표', segments: [{ ...first, props: { title: '고친 글' } }, { ...chart, takes: undefined }, map] });
		expect(await seen()).toEqual(before);
		await f.land({ 'scenes/chart/Scene.svelte': sceneSvelte('고친 그래프'), 'scenes/map': null });
		expect(await seen()).toEqual(before);
		const removed = await f.answer(await f.decks('DELETE', 'talk', null, { 'if-match': await f.tag() }));
		expect(removed.status).toBe(200);
		expect(await seen()).toEqual(before);
		expect((await f.list()).body.finals).toEqual([{ ...final, deck: { ...final.deck, exists: false } }]);
		// 같은 id 로 만든 다른 덱도 이 최종본을 바꾸지 않는다.
		expect((await f.create('talk', { deck: { ...f.deck, title: '다른 덱' } })).status).toBe(201);
		expect(await seen()).toEqual(before);
		expect((await f.list()).body.finals).toEqual([final]);
		await f.clean();
	});

	it('지금 저장된 덱으로 구운 파일이 없으면 기다리게 하고, 누른 뒤 덱이 바뀌었으면 담지 않는다', async () => {
		const f = await openFinals();
		const before = await f.head();
		f.bake.answer = async () => ({ state: 'checking' });
		expect(await f.keep()).toEqual({ status: 202, etag: null, body: { state: 'checking' } });
		// 읽는 도중 난 오류도 다음 요청이 이어받는다.
		f.bake.answer = async () => { throw new Error('읽지 못했다'); };
		expect((await f.keep()).status).toBe(503);
		expect(f.bake.covers).toBe(0);
		expect(await f.head()).toBe(before);

		f.bake.answer = async (deck) => ready(page(deck));
		const old = await f.tag();
		await f.save({ ...f.deck, title: '고친 발표' });
		const saved = await f.head();
		const stale = { status: 412, etag: null, body: { message: '그 사이 덱이 바뀌었습니다. 지금 내용을 확인하고 다시 보관해 주세요.' } };
		expect(await f.keep({ etag: old })).toEqual(stale);
		// 그림을 찍는 사이에 저장된 것도 같다.
		const taking = gate();
		const { cover } = f.bake;
		f.bake.cover = async () => { await taking.wait(); return cover(); };
		const keeping = f.keep();
		await taking.reached;
		await f.save({ ...f.deck, title: '또 고친 발표' });
		taking.open();
		expect(await keeping).toEqual(stale);
		expect(await f.folders()).toEqual([]);
		expect((await f.git('rev-parse', 'HEAD^')).trim()).toBe(saved);
		await f.clean();
	});

	it('그림을 찍는 사이 같은 덱이 다른 장면으로 다시 구워졌으면 앞 판의 그림과 섞지 않는다', async () => {
		const f = await openFinals();
		let version = '처음 장면';
		f.bake.answer = async (deck) => ready(page(deck, version));
		f.bake.cover = async () => {
			const taken = picture(version, 'image/png');
			version = '고친 장면';
			return taken;
		};
		expect((await f.keep()).status).toBe(202);
		expect(await f.folders()).toEqual([]);
		const final = await f.kept();
		expect(await (await f.get(final.id)).text()).toContain('고친 장면');
		expect(await (await f.cover(final.id)).text()).toBe('고친 장면');
	});

	it('답을 잃고 다시 보내거나 동시에 보내도 최종본은 하나이고, 이름이 다르면 따로 남긴다', async () => {
		const f = await openFinals();
		const both = await Promise.all([f.keep(), f.keep()]);
		expect(both.map(({ status }) => status).sort()).toEqual([200, 201]);
		expect(both[0].body).toEqual(both[1].body);
		const head = await f.head();
		const covers = f.bake.covers;
		const again = await f.keep({ name: ' 봄 학회 ' });
		expect(again).toEqual({ status: 200, etag: both[0].etag, body: both[0].body });
		expect(await f.head()).toBe(head);
		expect(f.bake.changed).toBe(1);
		expect(f.bake.covers).toBeGreaterThanOrEqual(covers);
		const { final } = both[0].body;
		const other = await f.kept({ name: '여름 학회' });
		expect(await f.folders()).toEqual([final.id, other.id].sort());
		// 새것이 먼저다.
		expect((await f.list()).body.finals.map(({ name }: { name: string }) => name)).toEqual(['여름 학회', '봄 학회']);
	});

	it('보관할 수 없는 까닭을 나눠 답하고, 대조에 걸린 판은 본 그 파일을 그대로 보관하겠다고 할 때만 받는다', async () => {
		const f = await openFinals();
		const html = page('덱');
		const before = await f.head();
		const refused = async (baked: Baked, code: string, message: string | RegExp, more: object = {}, stops?: number[]) => {
			f.bake.answer = async () => baked;
			const { status, body } = await f.keep(more);
			expect([status, body.state, body.code, body.stops], JSON.stringify(body)).toEqual([409, 'refused', code, stops]);
			expect(body.message).toMatch(message);
			// 그대로 보관할 수 있는 거절만 어느 파일을 보았는지 준다.
			expect(body.sha256).toBe('html' in baked ? baked.sha256 : undefined);
		};
		for (const more of [{}, { anyway: sha(html) }]) {
			await refused({ state: 'empty' }, 'empty', '슬라이드가 없는 덱은 보관할 수 없습니다.', more);
			await refused({ state: 'failed', message: '없는 장면입니다.' }, 'failed', '없는 장면입니다.', more);
			await refused({ state: 'too-large', size: 70 * 1024 * 1024 }, 'too-large', /70MB.*64MB/, more);
		}
		await refused(ready(html, { state: 'placeholder' }), 'placeholder', '비워 둔 칸이 남아 있습니다.');
		const differs = ready(html, { state: 'differs', different: [4, 2], unchecked: [3], places: [
			{ reason: 'different', label: '2번 슬라이드의 1·3번째 장면' }, { reason: 'unchecked', label: '2번 슬라이드의 2번째 장면' }
		] });
		await refused(differs, 'differs', '다르게 그려진 곳 2번 슬라이드의 1·3번째 장면 · 확인하지 못한 곳 2번 슬라이드의 2번째 장면', {}, [2, 3, 4]);
		await refused(ready(html, { state: 'differs' }), 'differs', '화면과 같은지 확인하지 못했습니다.');
		// 까닭이 둘이면 둘 다 말한다.
		const both = ready(html, { state: 'differs', different: [2], places: [{ reason: 'different', label: '2번 슬라이드의 1번째 장면' }], placeholder: true });
		await refused(both, 'differs', /다르게 그려진 곳 2번 슬라이드의 1번째 장면\. 비워 둔 칸도 남아 있습니다\. 이대로/, {}, [2]);
		// 까닭을 본 뒤에 다시 구워져 다른 파일이 되었으면 새 까닭으로 다시 묻는다.
		const seen = { anyway: sha(html) };
		const rebaked = page('덱', '다시 구움');
		await refused(ready(rebaked, { state: 'differs', different: [1], places: [{ reason: 'different', label: '1번 슬라이드' }] }), 'differs', '다르게 그려진 곳 1번 슬라이드', seen, [1]);
		await refused(ready(rebaked, { state: 'placeholder', placeholder: true }), 'placeholder', '비워 둔 칸이 남아 있습니다.', seen);
		expect(await f.head()).toBe(before);
		expect(f.bake.covers).toBe(0);
		f.bake.answer = async () => differs;
		const final = await f.kept(seen);
		expect(await (await f.get(final.id)).text()).toBe(html.toString());
	});

	it('한도에 딱 맞는 파일을 보관한 뒤에도 저장하고 열고 실험을 버릴 수 있다', async () => {
		const f = await openFinals();
		const html = randomBytes(LIMIT);
		f.bake.answer = async () => ready(html);
		const final = await f.kept();
		await f.save({ ...f.deck, title: '이어서 고친 발표' });
		expect((await f.list()).body).toMatchObject({ writable: true, finals: [{ id: final.id, size: LIMIT }] });
		expect(Buffer.from(await (await f.get(final.id)).arrayBuffer()).equals(html)).toBe(true);
		// 실험을 버리기 전에는 그 커밋의 객체를 머리줄까지 붙여 한꺼번에 읽는다.
		const site = await bindCheckout({ root: f.root, commonDir: join(f.root, '.git'), branch: 'main' });
		await verifyObjects(site, await f.head());
		await f.clean();
	});

	it('그림을 찍지 못해도 보관은 하고, 떠난 화면의 요청은 남기지 않는다', async () => {
		const f = await openFinals();
		const failures: Cover[] = [async () => { throw new Error('찍지 못했다'); }, async () => null, async () => picture('그림', 'image/gif')];
		for (const [i, failed] of failures.entries()) {
			f.bake.cover = failed;
			const final = await f.kept({ name: '그림 없는 ' + i });
			expect(final.cover).toBe(false);
			expect(await readdir(join(f.root, 'finals', final.id))).toEqual(['deck.html', 'deck.json', 'final.json']);
			const none = await f.cover(final.id);
			expect([none.status, none.headers.get('content-type')]).toEqual([404, 'text/plain; charset=utf-8']);
		}
		const before = await f.head();
		const leaving = new AbortController();
		f.bake.cover = async () => { leaving.abort(); return picture('그림', 'image/png'); };
		const request = new Request(f.send('POST', '/api/finals', { deck: 'talk', etag: await f.tag(), name: '떠난 화면' }), { signal: leaving.signal });
		expect((await f.service.finals.keep(request)).status).toBe(202);
		expect(await f.head()).toBe(before);
	});

	it('본문과 덱, 이름이 맞지 않으면 굽기를 묻기 전에 거절한다', async () => {
		const f = await openFinals();
		const before = await f.head();
		const etag = await f.tag();
		const full = { deck: 'talk', etag, name: '이름' };
		for (const [body, status] of [
			[{ deck: 'talk', etag }, 400], [{ ...full, more: 1 }, 400], [{ ...full, etag: 'W/' + etag }, 400], [{ ...full, etag: sha('') }, 400],
			[{ ...full, anyway: true }, 400], [{ ...full, anyway: 'yes' }, 400], [{ ...full, anyway: etag }, 400], ['{"deck":"talk","deck":"talk","etag":' + JSON.stringify(etag) + ',"name":"이름"}', 400], ['[]', 400],
			[{ ...full, name: '' }, 400], [{ ...full, name: ' \u200b ' }, 400], [{ ...full, name: '두\n줄' }, 400], [{ ...full, name: '가'.repeat(61) }, 400],
			[{ ...full, deck: '../talk' }, 404], [{ ...full, name: 'a'.repeat(5000) }, 413]
		] as const) {
			const response = await f.service.finals.keep(f.send('POST', '/api/finals', body));
			expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(status);
			expect(await response.json()).toEqual({ message: expect.any(String) });
		}
		expect(f.bake.asked).toEqual([]);
		expect((await f.service.finals.keep(f.send('POST', '/api/finals', full, { origin: 'https://other.example' }))).status).toBe(403);
		expect((await f.service.finals.keep(f.send('POST', '/api/finals', full, { 'content-type': 'text/plain' }))).status).toBe(415);
		// 덱이 없으면 구운 파일이 남아 있어도 보관하지 않는다.
		expect(await f.keep({ deck: 'none' })).toMatchObject({ status: 404, body: { message: '덱을 찾지 못했습니다.' } });
		expect(await f.head()).toBe(before);
		const long = await f.kept({ name: '가'.repeat(60) });
		expect(long.name).toBe('가'.repeat(60));
		// 풀어 적은 한글도 완성형으로 남긴다.
		expect((await f.kept({ name: '마지막'.normalize('NFD') })).name).toBe('마지막'.normalize('NFC'));
	});

	it('외부 변경이 있거나 읽기 전용이면 다른 저장과 같은 답을 준다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const stray = join(f.root, 'finals', final.id, 'memo.txt');
		await writeFile(stray, '손으로 둔 파일');
		const paused = await f.others();
		expect(paused).toEqual({ status: 409, body: { message: '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.' } });
		expect(await f.keep({ name: '잠긴 때' })).toMatchObject(paused);
		expect(await f.change('PUT', final.id, { name: '새 이름' }, { 'if-match': final.etag })).toMatchObject(paused);
		expect(await f.change('DELETE', final.id, null, { 'if-match': final.etag })).toMatchObject(paused);
		// 멈춰 있어도 목록과 구운 파일은 연다.
		expect((await f.list()).body).toEqual({ writable: false, finals: [final], unreadable: [] });
		expect((await f.get(final.id)).status).toBe(200);
		await rm(stray);
		expect((await f.list()).body.writable).toBe(true);
		const marker = join(f.root, '.git/presentation-hub-writer');
		await rename(marker, marker + '.saved');
		const refused = await f.others();
		expect(refused.status).toBe(403);
		expect(await f.keep({ name: '허가가 사라진 때' })).toMatchObject(refused);
		await rename(marker + '.saved', marker);
		await f.clean();
	});

	it('쓰기를 켜지 않은 허브는 목록과 파일만 열고 finals 자리에 파일이 있으면 까닭을 준다', async () => {
		const reading = await openFinals({ writer: false });
		const refused = await reading.others();
		expect(refused.status).toBe(403);
		expect(await reading.keep()).toMatchObject(refused);
		expect(await reading.change('DELETE', '2026-12-28-1a2b3c4d', null, { 'if-match': tagOf('') })).toMatchObject(refused);
		expect((await reading.list()).body).toEqual({ writable: false, finals: [], unreadable: [] });
		const blocked = await openFinals({ files: { finals: '폴더가 아닌 파일' } });
		expect(await blocked.keep()).toMatchObject({ status: 409, body: { message: expect.stringContaining('finals 를 확인해 주세요') } });
		expect((await blocked.list()).body).toEqual({ writable: true, finals: [], unreadable: [] });
	});

	it('브랜치를 옮긴 뒤 끊기면 저장됐는지 모른다고 답하고, 다음 요청이 이어서 마친 그 최종본을 준다', async () => {
		const f = await openFinals();
		move.after = async () => { throw new Error('끊겼다'); };
		const lost = await f.keep();
		expect(lost).toMatchObject({ status: 503, body: { message: '저장 결과를 확인할 수 없습니다. 현재 상태를 다시 확인해 주세요.' } });
		expect(existsSync(join(f.root, '.git/hub-write.json'))).toBe(true);
		expect(f.bake.changed).toBe(0);
		move.after = async () => {};
		const again = await f.keep();
		expect(again.status, JSON.stringify(again.body)).toBe(200);
		expect(await f.folders()).toEqual([again.body.final.id]);
		expect(await readdir(join(f.root, 'finals', again.body.final.id))).toEqual(['cover.webp', 'deck.html', 'deck.json', 'final.json']);
		await f.clean();
	});
});

describe('여는 주소', () => {
	it('열 때마다 같은 파일인지 확인하게 하고, 지운 뒤에는 연 적이 있는 브라우저에도 주지 않는다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const again = async () => {
			const html = await f.get(final.id, '', { 'if-none-match': tagOf(page(sha(format(f.deck)))) });
			const cover = await f.cover(final.id, { 'if-none-match': tagOf('그림') });
			return [html, cover].map(({ status, headers }) => [status, headers.get('cache-control')]);
		};
		const same = [304, 'no-cache, no-transform'];
		expect(await again()).toEqual([same, same]);
		expect((await f.cover(final.id)).headers.get('cache-control')).toBe('no-cache, no-transform');
		expect((await f.change('DELETE', final.id, null, { 'if-match': final.etag })).status).toBe(200);
		const gone = [404, 'no-store'];
		expect(await again()).toEqual([gone, gone]);
	});

	it('구운 파일을 바이트 그대로의 HTML 로, 내려받을 때는 이름을 붙여 준다', async () => {
		const f = await openFinals();
		const final = await f.kept({ name: '봄/여름: "최종" (1)' });
		const html = page(sha(format(f.deck)));
		const opened = await f.get(final.id);
		expect(Object.fromEntries(opened.headers)).toEqual({
			'content-type': 'text/html; charset=utf-8', 'content-length': String(html.length), etag: tagOf(html),
			'cache-control': 'no-cache, no-transform', 'x-content-type-options': 'nosniff'
		});
		expect(Buffer.from(await opened.arrayBuffer())).toEqual(html);
		expect((await f.get(final.id, '', { 'if-none-match': tagOf(html) })).status).toBe(304);
		// 발표자 보기의 두 화면은 조각을 달리해 같은 주소를 읽는다. 모르는 물음도 같은 파일이다.
		expect(Buffer.from(await (await f.get(final.id, '?view=next')).arrayBuffer())).toEqual(html);
		const download = await f.get(final.id, '?download');
		expect(download.headers.get('content-disposition')).toBe(
			'attachment; filename="' + final.id + '.html"; filename*=UTF-8\'\'' + encodeURIComponent('봄-여름- -최종- ') + '%281%29.html'
		);
		expect(download.headers.get('cache-control')).toBe('private, no-store, no-transform');
		expect(Buffer.from(await download.arrayBuffer())).toEqual(html);
		const cover = await f.cover(final.id);
		expect([cover.headers.get('content-type'), cover.headers.get('etag')]).toEqual(['image/webp', tagOf('그림')]);
		for (const id of ['2026-12-28-1a2b3c4d', '..', 'talk']) {
			const none = await f.get(id);
			expect([none.status, none.headers.get('content-type'), none.headers.get('cache-control')]).toEqual([404, 'text/plain; charset=utf-8', 'no-store']);
			expect((await f.cover(id)).status).toBe(404);
		}
	});

	it('노트를 빼고 내려받으면 보관한 파일은 그대로 두고 사본에서만 빼며, 뺄 수 없으면 까닭을 알린다', async () => {
		const f = await openFinals();
		const data = (notes: string | null) => jsonForScript({ data: {
			deck: { segments: [{ id: 'cover', props: { title: '표지' }, beats: [], ...(notes !== null && { notes }) }] },
			presenter: { stops: [{ segment: 0, beat: 0, notes, beatNotes: null }] }
		}, media: {} });
		const baked = (notes: string | null) => Buffer.from(htmlDocument({ style: '', phData: data(notes), script: 'run()' }));
		f.bake.answer = async () => ready(baked('적어 둔 노트'));
		const final = await f.kept();
		const silent = await f.get(final.id, '?download&notes=off');
		expect([silent.status, silent.headers.get('content-disposition')]).toEqual([200, (await f.get(final.id, '?download')).headers.get('content-disposition')]);
		expect(Buffer.from(await silent.arrayBuffer())).toEqual(baked(null));
		// 여는 주소는 물음이 붙어도 보관한 파일이다
		for (const query of ['?download', '?notes=off']) expect(Buffer.from(await (await f.get(final.id, query)).arrayBuffer())).toEqual(baked('적어 둔 노트'));

		f.bake.answer = async (deck) => ready(page(deck));
		const old = await f.kept({ name: '꼴이 다른 파일' });
		const refused = await f.get(old.id, '?download&notes=off');
		expect([refused.status, await refused.text()]).toEqual([409, expect.stringContaining('노트를 뺄 수 없습니다')]);
	});

	it('기록과 다른 파일은 까닭을 알리고 열지 않으며, 다른 최종본과 목록은 그대로 연다', async () => {
		const f = await openFinals();
		const [good, other] = [await f.kept(), await f.kept({ name: '손댄 것' })];
		const at = (id: string, file: string) => 'finals/' + id + '/' + file;
		const record = await readFile(join(f.root, at(other.id, 'final.json')), 'utf8');
		const html = await readFile(join(f.root, at(other.id, 'deck.html')), 'utf8');
		const opened = async (id = other.id) => {
			const response = await f.get(id);
			return { status: response.status, text: await response.text() };
		};
		const cases: [Record<string, string | null>, string, boolean][] = [
			// 크기까지 같은 다른 바이트는 열 때의 해시로만 안다.
			[{ [at(other.id, 'deck.html')]: html.replace('title', 'TITLE') }, '보관할 때의 것과 달라', true],
			[{ [at(other.id, 'deck.html')]: html + ' ' }, '크기가 기록과 다릅니다', false],
			[{ [at(other.id, 'deck.html')]: null }, '구운 파일이 없습니다', false],
			[{ [at(other.id, 'final.json')]: record.replace('"v": 1', '"v": 2') }, '새로운 버전', false],
			[{ [at(other.id, 'final.json')]: record.replace('"slides": 3', '"slides": "셋"') }, 'slides', false],
			[{ [at(other.id, 'final.json')]: record.replace(other.id, good.id) }, 'id 가 폴더의 이름과 다릅니다', false],
			[{ [at(other.id, 'final.json')]: '기록이 아니다' }, 'JSON', false]
		];
		for (const [changes, reason, listed] of cases) {
			await f.restart({ [at(other.id, 'final.json')]: record, [at(other.id, 'deck.html')]: html, ...changes });
			const found = await opened();
			expect(found.status, reason).toBe(409);
			expect(found.text).toContain(reason);
			const { body } = await f.list();
			expect(body.finals.map(({ id }: { id: string }) => id).sort(), reason).toEqual(listed ? [good.id, other.id].sort() : [good.id]);
			expect(body.unreadable).toEqual(listed ? [] : [{ id: other.id, message: expect.stringContaining(reason) }]);
			expect((await opened(good.id)).status).toBe(200);
			const renamed = await f.change('PUT', other.id, { name: '새 이름' }, { 'if-match': await f.tag(at(other.id, 'final.json')) });
			expect([renamed.status, renamed.etag !== null], reason).toEqual(listed ? [200, true] : [422, false]);
		}
	});
});

describe('이름 바꾸기와 삭제', () => {
	it('이름만 바꾸고 모르는 칸은 남기며, 지운 뒤 다른 저장이 이어져도 그대로 되돌린다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const at = 'finals/' + final.id + '/';
		// 다음 판의 허브가 더한 칸이다.
		await f.restart({ [at + 'final.json']: JSON.stringify({ ...JSON.parse(await readFile(join(f.root, at + 'final.json'), 'utf8')), place: '서울' }, null, '\t') + '\n' });
		const etag = await f.tag(at + 'final.json');
		const start = await f.head();
		const changed = f.bake.changed;
		const wrong = [[{}, 428], [{ 'if-match': final.etag }, 412], [{ 'if-match': '*' }, 412]] as const;
		for (const [headers, status] of wrong) {
			expect((await f.change('PUT', final.id, { name: '새 이름' }, headers)).status).toBe(status);
			expect((await f.change('DELETE', final.id, null, headers)).status).toBe(status);
		}
		for (const body of [{ name: '' }, { name: '두\n줄' }, { name: 1 }, { name: '이름', more: 1 }, { title: '이름' }]) {
			expect((await f.change('PUT', final.id, body, { 'if-match': etag })).status, JSON.stringify(body)).toBe(400);
		}
		const same = await f.change('PUT', final.id, { name: '봄 학회' }, { 'if-match': etag });
		expect(same).toMatchObject({ status: 200, etag, body: { final: { name: '봄 학회', etag } } });
		expect([await f.head(), f.bake.changed]).toEqual([start, changed]);

		const renamed = await f.change('PUT', final.id, { name: '새 이름' }, { 'if-match': etag });
		expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
		expect(await f.last()).toEqual(['최종본 ' + final.id + ' 이름 바꾸기', 'M\t' + at + 'final.json']);
		const record = await readFile(join(f.root, at + 'final.json'), 'utf8');
		expect(JSON.parse(record)).toMatchObject({ name: '새 이름', place: '서울', made: final.made });
		expect(renamed.body.final).toEqual({ ...final, name: '새 이름', etag: tagOf(record) });
		expect(renamed.etag).toBe(tagOf(record));
		expect((await f.list()).body.finals).toEqual([renamed.body.final]);
		expect(f.bake.changed).toBe(changed + 1);

		const tree = await f.tree(final.id);
		const removed = await f.change('DELETE', final.id, null, { 'if-match': renamed.body.final.etag });
		expect(removed).toMatchObject({ status: 200, body: { commit: await f.head() } });
		expect(await f.last()).toEqual([
			'최종본 ' + final.id + ' 삭제', ...['cover.webp', 'deck.html', 'deck.json', 'final.json'].map((file) => 'D\t' + at + file)
		]);
		expect(existsSync(join(f.root, 'finals'))).toBe(true);
		expect(await f.folders()).toEqual([]);
		expect((await f.list()).body.finals).toEqual([]);
		expect((await f.get(final.id)).status).toBe(404);
		expect((await f.change('DELETE', final.id, null, { 'if-match': renamed.body.final.etag })).status).toBe(404);
		expect((await f.change('PUT', final.id, { name: '없는 것' }, { 'if-match': renamed.body.final.etag })).status).toBe(404);

		await f.save({ ...f.deck, title: '이어서 고친 발표' });
		const other = await f.kept({ name: '그 뒤에 보관한 것' });
		const undelete = (body: object, id = final.id) => f.change('POST', id, body, { 'if-none-match': '*' });
		const back = await undelete({ undelete: removed.body.commit });
		expect(back).toEqual({ status: 201, etag: renamed.etag, body: { final: renamed.body.final } });
		expect(await f.last()).toEqual([
			'최종본 ' + final.id + ' 삭제 되돌리기', ...['cover.webp', 'deck.html', 'deck.json', 'final.json'].map((file) => 'A\t' + at + file)
		]);
		expect(await f.tree(final.id)).toBe(tree);
		expect((await f.list()).body.finals.map(({ id }: { id: string }) => id)).toEqual([other.id, final.id]);
		expect(await undelete({ undelete: removed.body.commit })).toMatchObject({
			status: 412, body: { message: '같은 최종본이 이미 있습니다. 목록을 다시 확인해 주세요.' }
		});
		expect(f.validated).toHaveLength(1);
		await f.clean();
	});

	it('그 최종본만 지운 커밋이 아니면 되돌리지 않는다', async () => {
		const f = await openFinals();
		const [one, two] = [await f.kept(), await f.kept({ name: '둘째' })];
		const made = await f.head();
		const undelete = (body: object, id = one.id, headers: Record<string, string> = { 'if-none-match': '*' }) => f.change('POST', id, body, headers);
		// 다른 파일까지 함께 바꾼 커밋과 일부만 지운 커밋이다.
		await f.restart({ ['finals/' + one.id]: null, 'README.md': '다른 파일\n' });
		const mixed = await f.head();
		expect((await undelete({ undelete: mixed })).status).toBe(400);
		const removed = (await f.change('DELETE', two.id, null, { 'if-match': two.etag })).body.commit;
		const start = await f.head();
		for (const value of [made, mixed, removed.slice(0, 12), 'HEAD', '', 3, null]) {
			expect((await undelete({ undelete: value }, two.id)).status, String(value)).toBe(400);
		}
		expect((await undelete({ undelete: removed }, one.id)).status).toBe(400);
		expect((await undelete({ undelete: removed, more: 1 }, two.id)).status).toBe(400);
		expect((await undelete({ undelete: removed }, two.id, {})).status).toBe(428);
		expect((await undelete({ undelete: removed }, 'talk')).status).toBe(404);
		expect(await f.head()).toBe(start);
		expect((await undelete({ undelete: removed }, two.id)).status).toBe(201);
	});

	it('Finder 가 남긴 파일은 함께 지우고, 허브가 모르는 파일이 있으면 지우지 않는다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const folder = join(f.root, 'finals', final.id);
		await mkdir(join(folder, 'mine'));
		const before = await f.head();
		expect(await f.change('DELETE', final.id, null, { 'if-match': final.etag })).toMatchObject({
			status: 409, body: { message: '최종본 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: mine' }
		});
		expect(await f.head()).toBe(before);
		await rm(join(folder, 'mine'), { recursive: true });
		await writeFile(join(folder, '.DS_Store'), 'Finder');
		expect((await f.change('DELETE', final.id, null, { 'if-match': final.etag })).status).toBe(200);
		expect(existsSync(folder)).toBe(false);
		await f.clean();
	});

	it('브랜치를 옮긴 뒤 끊긴 삭제는 다음 쓰기가 폴더까지 마저 지운다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		move.after = async () => { throw new Error('끊겼다'); };
		expect((await f.change('DELETE', final.id, null, { 'if-match': final.etag })).status).toBe(503);
		move.after = async () => {};
		expect((await f.change('DELETE', final.id, null, { 'if-match': final.etag })).status).toBe(404);
		expect(await f.folders()).toEqual([]);
		await f.clean();
	});
});

describe('최종본으로 새 덱 만들기', () => {
	it('코드가 그대로인 장면은 이름으로 풀고, 그 뒤에 고친 장면은 그때의 커밋에 묶어 둔다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const removed = await f.answer(await f.decks('DELETE', 'talk', null, { 'if-match': await f.tag() }));
		expect(removed.status).toBe(200);
		const segments = (chart: string) => [row('cover', 'title', { notes: '쓰는 노트' }), row('chart', chart), row('map', 'map@' + f.old)];
		const first = await f.create('again', { final: final.id, title: '다시 하는 발표' });
		expect(first.status, JSON.stringify(first.body)).toBe(201);
		const text = await readFile(join(f.root, 'decks/again/deck.json'), 'utf8');
		expect(JSON.parse(text)).toEqual({ ...f.deck, id: 'again', title: '다시 하는 발표', derivedFrom: 'talk', segments: segments('chart') });
		expect(first.etag).toBe(tagOf(text));
		expect(await f.last()).toEqual(['덱 again 생성 (최종본 ' + final.id + ')', 'A\tdecks/again/deck.json']);

		await f.land({ 'scenes/chart/Scene.svelte': sceneSvelte('고친 그래프') });
		expect((await f.create('later', { final: final.id, title: '나중 발표' })).status).toBe(201);
		expect(JSON.parse(await readFile(join(f.root, 'decks/later/deck.json'), 'utf8'))).toMatchObject({ segments: segments('chart@' + f.scenes) });
		// 지운 원래 덱의 id 로도 만든다. 자기 자신을 원본으로 적지 않는다.
		expect((await f.create('talk', { final: final.id, title: '되살린 발표' })).status).toBe(201);
		expect(JSON.parse(await readFile(join(f.root, deckFile), 'utf8'))).not.toHaveProperty('derivedFrom');
		expect((await f.create('talk', { final: final.id, title: '겹치는 id' })).status).toBe(412);
		await f.clean();
	});

	it('지금 장면의 칸과 맞지 않는 구간은 빼지 않고 그 자리를 알리며 덱을 만들지 않는다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const before = await f.head();
		const [title] = f.metas.scenes;
		f.metas.scenes = [metaOf('title', { year: text({ label: '연도' }) }), metaOf('chart'), metaOf('map')];
		const refused = await f.create('again', { final: final.id, title: '다시 하는 발표' });
		expect(refused).toMatchObject({
			status: 422, body: { issues: [{ path: '/segments/0/props/year', message: expect.any(String) }] }
		});
		expect(await f.head()).toBe(before);
		f.metas.scenes = [title, metaOf('chart'), metaOf('map')];
		expect(await f.create('again', { final: final.id, title: '' })).toMatchObject({ status: 422, body: { issues: [{ path: '/title' }] } });
		expect(await f.create('again', { final: '2026-12-28-1a2b3c4d', title: '없는 것' })).toMatchObject({
			status: 404, body: { message: '최종본을 찾지 못했습니다.' }
		});
		for (const body of [{ final: 'talk', title: '제목' }, { final: final.id }, { final: final.id, title: 1 }, { final: final.id, title: '제목', from: 'talk' }]) {
			expect((await f.create('again', body)).status, JSON.stringify(body)).toBe(400);
		}
		expect(await f.head()).toBe(before);
		expect(existsSync(join(f.root, 'decks/again'))).toBe(false);
	});

	/** 화면이 쓰는 함수로 만들고, 창에 보일 글을 준다. */
	const told = async (f: Awaited<ReturnType<typeof openFinals>>, final: string) => {
		const result = await createDeckFile({
			id: 'again', source: { final, title: '다시 하는 발표' }, signal: new AbortController().signal,
			request: async (url, init) => f.service.decks(f.send(init?.method ?? '', String(url), String(init?.body), { 'if-none-match': '*' }), { id: 'again' })
		});
		return result.ok ? null : result.message;
	};

	it('만들지 못한 까닭을 화면이 읽는 글에 몇 번 슬라이드의 어느 칸인지까지 적는다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		f.metas.scenes = [metaOf('title', { year: text({ label: '연도' }) }), metaOf('chart'), metaOf('map')];
		expect(await told(f, final.id)).toBe('최종본으로 덱을 만들지 못했습니다. 1번 슬라이드의 「연도」 칸: 지금 컴포넌트에 필요한 값이 없습니다.');
	});

	it('테마나 매체가 없어 저장 검사가 막으면 무엇이 없는지 적고, 다른 까닭이면 다른 저장과 같게 답한다', async () => {
		const f = await openFinals();
		f.metas.scenes = [metaOf('title', { image: media({ label: '그림' }) }), metaOf('chart'), metaOf('map')];
		await f.save({ ...f.deck, segments: [row('cover', 'title', { props: { title: '표지', image: 'media:' + 'a'.repeat(64) } }), row('chart', 'chart')] });
		const pictured = await f.kept();
		await f.save({ ...f.deck, segments: [row('chart', 'chart')] });
		const plain = await f.kept({ name: '그림 없는 것' });
		const before = await f.head();
		f.checks.valid = false;
		const start = '최종본으로 덱을 만들지 못했습니다. ';
		const lost = '1번 슬라이드의 「그림」 칸: 그림·영상의 등록 기록이나 파일이 없습니다.';
		expect(await told(f, pictured.id)).toBe(start + lost);
		const { body } = await f.create('blank', { deck: { ...f.deck, id: 'blank', segments: [] } });
		expect(await told(f, plain.id)).toBe(body.message);
		f.checks.themes = ['other'];
		expect(await told(f, pictured.id)).toBe(start + '테마 「default」: 없거나 테마 검사에 걸려 쓸 수 없습니다. ' + lost);
		expect(await f.head()).toBe(before);
		await f.clean();
	});

	it('작업 공간에서는 만들지 않는다', async () => {
		const f = await openFinals();
		const final = await f.kept();
		const paper = await experiment(f.root);
		const request = f.send('POST', '/api/w/paper/decks/again', { final: final.id, title: '실험의 덱' }, { 'if-none-match': '*' });
		const { status, body } = await f.answer(await f.service.decks(request, { id: 'again', name: 'paper' }));
		expect([status, body.message]).toEqual([400, '새 덱이나 복제할 원본과 태그, 되돌릴 커밋을 확인해 주세요.']);
		expect(existsSync(join(paper.root, 'decks/again'))).toBe(false);
	});
});
