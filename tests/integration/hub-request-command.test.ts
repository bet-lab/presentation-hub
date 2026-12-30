/** 빌드한 hub request list·show가 서버 없이 작업 파일의 요청과 대상을 읽는다. */
import { createHash } from 'node:crypto';
import { rename, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { deckCommands, put, runHub } from '../helpers/deck-commands.ts';

const ids = [1, 2, 3, 4, 5, 6].map((n) => `0000000${n}-10d1-45a3-9dfd-1fb2a3827302`);
const [first, second, third, fourth, fifth, sixth] = ids;
const segment = (id: string, more: object = {}) => ({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { title: id + ' 지도' }, beats: [{ at: 0.25 }, { at: 0.5 }], ...more });
const deck = (id: string, ...segments: object[]) => JSON.stringify({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const request = (id: string, day: number, target: object, text: string, more: object = { status: 'open' }) =>
	JSON.stringify({ id, at: `2026-12-0${day}T03:04:05.000Z`, target, text, ...more });
const files = {
	'scenes/map/scene.ts': 'export {};', 'scenes/map/Scene.svelte': '<p></p>',
	'decks/talk/deck.json': deck('talk', segment('a'), segment('kept', {
		canvas: { w: 1280, h: 800 }, props: { title: '강\u001b[31m\n지도', points: ['하나', { text: '둘' }] }
	}), segment('c', { scene: 'title' })),
	'decks/other/deck.json': deck('other', segment('z')),
	[`decks/talk/requests/${first}.json`]: request(first, 1, { segment: 'a' }, '\n  화살표를\t키워 주세요.\n둘째 줄'),
	[`decks/talk/requests/${second}.json`]: request(second, 3, { segment: 'kept', beat: 0.5, region: { x: 64, y: 0, w: 576, h: 360 } }, '강 이름을\r\n고쳐 주세요.', { status: 'doing' }),
	[`decks/talk/requests/${third}.json`]: request(third, 5, { segment: 'c' }, '끝난 일', { status: 'done', reply: '고쳤습니다.\n확인하세요.' }),
	[`decks/other/requests/${fourth}.json`]: request(fourth, 2, { segment: 'gone' }, '지운 구간'),
	[`library/requests/${fifth}.json`]: request(fifth, 4, { theme: 'none' }, '테마')
};
const row1 = `${first} · 열림 · talk · 1번 「a 지도」 (a) · 도착 · 화살표를 키워 주세요.`;
const row2 = `${second} · 진행 중 · talk · 2번 「강 [31m 지도」 (kept) · 멈춤점 2 · 강 이름을`;
const row3 = `${third} · 완료 · talk · 3번 「c 지도」 (c) · 도착 · 끝난 일`;
const row4 = `${fourth} · 열림 · other · 없어진 구간 (gone) · 도착 · 지운 구간`;
const row5 = `${fifth} · 열림 · 참고 · theme:none · 테마`;

it('열린 요청과 하는 중인 요청만 새것부터 적고, --all과 --deck으로 고른다', async () => {
	const { live, root, calls } = await deckCommands(files);
	const list = async (args: string[], cwd = root) => {
		const { code, stdout, stderr } = await runHub(['request', 'list', ...args], cwd);
		expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
		return stdout;
	};
	expect(await list([])).toBe([row5, row2, row4, row1, ''].join('\n'));
	expect(await list([], live)).toBe([row5, row2, row4, row1, ''].join('\n'));
	expect(await list(['--all', '--deck', 'talk'])).toBe([row3, row2, row1, ''].join('\n'));
	expect(JSON.parse(await list(['--json', '--deck', 'talk']))).toEqual({ requests: [
		expect.objectContaining({
			file: `decks/talk/requests/${second}.json`, deck: 'talk', id: second, issues: [],
			request: expect.objectContaining({ status: 'doing', target: { segment: 'kept', beat: 0.5, region: { x: 64, y: 0, w: 576, h: 360 } } }),
			segment: expect.objectContaining({ id: 'kept', number: 2, stop: 2, scene: 'map' })
		}),
		expect.objectContaining({ id: first, segment: expect.objectContaining({ number: 1, stop: 0 }) })
	] });
	// 저장하지 않은 요청과 읽을 수 없는 파일도 작업 파일에서 본다.
	await put(root, { 'decks/other/requests/bad.json': '{', [`decks/other/requests/${fourth}.json`]: request(fourth, 2, { segment: 'z' }, '바꾼 글') });
	const changed = await list(['--deck', 'other']);
	expect(changed.split('\n')).toEqual([
		`${fourth} · 열림 · other · 1번 「z 지도」 (z) · 도착 · 바꾼 글`, expect.stringMatching(/^decks\/other\/requests\/bad\.json · 읽을 수 없음 · /), ''
	]);
	expect(await list(['--deck', 'none'])).toBe('남은 요청이 없습니다.\n');
	expect(calls).toEqual([]);
}, 60_000);

it('하나를 볼 때 장면 파일, 지금 칸의 값, 두 좌표의 영역, 글과 답을 적는다', async () => {
	const { root } = await deckCommands(files);
	const show = (...args: string[]) => runHub(['request', 'show', ...args], root);
	expect(await show(second)).toEqual({ code: 0, stderr: '', stdout: [
		row2.split(' · ').slice(0, 3).join(' · ') + ' · 2026-12-03 12:04',
		`파일 · decks/talk/requests/${second}.json`,
		'요청 판 · --revision ' + createHash('sha256').update(files[`decks/talk/requests/${second}.json`]).digest('hex'),
		'구간 · 2번 「강 [31m 지도」 (kept)',
		'장면 · map · scenes/map/Scene.svelte · scenes/map/scene.ts',
		'멈춤점 · 2 · 진행도 0.5',
		'영역 · x 64 · y 0 · w 576 · h 360 · 1280×720 화면 기준',
		'장면 안의 영역 · x 0 · y 0 · w 640 · h 400 · 1280×800 화면 기준',
		String.raw`칸 · title · "강\u001b[31m\n지도"`,
		'칸 · points · ["하나",{"text":"둘"}]',
		'글 · 강 이름을', '글 · 고쳐 주세요.', ''
	].join('\n') });
	const done = await show(third, '--deck', 'talk');
	expect(done.stdout).toContain(`장면 · title · ${join(HUB, 'src/scenes/title/Scene.svelte')}`);
	expect(done.stdout).toContain('멈춤점 · 도착\n');
	expect(done.stdout).toMatch(/글 · 끝난 일\n답 · 고쳤습니다\.\n답 · 확인하세요\.\n$/);
	expect((await show(fourth)).stdout).toContain('구간 · 없어진 구간 (gone) · 가리키는 곳이 이 덱에 없다\n');
	expect((await show(fifth)).stdout).toContain('대상 · theme:none · 테마를 찾을 수 없다 (none)\n');
	expect(JSON.parse((await show(second, '--json')).stdout)).toMatchObject({
		id: second, segment: { number: 2, props: { points: ['하나', { text: '둘' }] }, files: ['scenes/map/Scene.svelte', 'scenes/map/scene.ts'], region: { x: 0, y: 0, w: 640, h: 400 } }
	});
	expect(await show('99999999-10d1-45a3-9dfd-1fb2a3827302')).toEqual({
		code: 1, stdout: '', stderr: 'hub: 이 작업 공간에 없는 요청입니다. 요청자가 거두었을 수 있습니다. hub request list --all로 id를 확인하세요.\n'
	});
}, 60_000);

it('다시 연 요청은 이번에 더 필요한 점으로 알리고, 볼 때는 지나온 글과 답을 모두 적는다', async () => {
	const text = '끝난 일\n\n[이전 답]\n고쳤습니다.\n\n[더 필요한 점]\n\n왼쪽도 맞춰 주세요.\n위쪽은 그대로 두세요.';
	const file = `decks/talk/requests/${sixth}.json`;
	const { root } = await deckCommands({ ...files, [file]: request(sixth, 6, { segment: 'c' }, text) });
	const newest = async () => (await runHub(['request', 'list', '--deck', 'talk'], root)).stdout.split('\n')[0];
	expect(await newest()).toBe(`${sixth} · 다시 열림 · talk · 3번 「c 지도」 (c) · 도착 · 왼쪽도 맞춰 주세요.`);
	expect((await runHub(['request', 'show', sixth], root)).stdout).toMatch(
		/ · 열림 · talk · [^]*\n글 · 끝난 일\n글 · \[이전 답\]\n글 · 고쳤습니다\.\n글 · \[더 필요한 점\]\n글 · 왼쪽도 맞춰 주세요\.\n글 · 위쪽은 그대로 두세요\.\n$/
	);
	await put(root, { [file]: request(sixth, 6, { segment: 'c' }, text, { status: 'doing' }) });
	expect(await newest()).toBe(`${sixth} · 진행 중 · talk · 3번 「c 지도」 (c) · 도착 · 왼쪽도 맞춰 주세요.`);
}, 60_000);

it('덱 파일 하나가 링크여도 그 덱의 요청은 읽을 수 없는 덱으로 적고 다른 덱의 요청을 읽는다', async () => {
	const { root } = await deckCommands(files);
	await put(root, { [`decks/other/requests/${fourth}.json`]: request(fourth, 2, { segment: 'z' }, '멀쩡한 덱') });
	await rename(join(root, 'decks/talk/deck.json'), join(root, 'decks/talk/moved.json'));
	await symlink('moved.json', join(root, 'decks/talk/deck.json'));
	const list = await runHub(['request', 'list'], root);
	expect(list).toMatchObject({ code: 0, stderr: '' });
	expect(list.stdout).toContain(`${fourth} · 열림 · other · 1번 「z 지도」 (z) · 도착 · 멀쩡한 덱\n`);
	expect(list.stdout).toContain(`${first} · 열림 · talk · 읽을 수 없는 덱의 구간 (a) · 도착 · `);
	expect(await runHub(['request', 'show', fourth], root)).toMatchObject({
		code: 0, stderr: '', stdout: expect.stringContaining('구간 · 1번 「z 지도」 (z)\n')
	});
}, 60_000);

it('같은 id가 두 덱에 있으면 덱을 고르라고 하고, 쓰는 법이 틀리면 2로 끝난다', async () => {
	const { root } = await deckCommands({ ...files, [`decks/other/requests/${first}.json`]: request(first, 1, { segment: 'z' }, '베낀 요청') });
	const run = (...args: string[]) => runHub(['request', ...args], root);
	expect(await run('show', first)).toEqual({
		code: 1, stdout: '', stderr: 'hub: 같은 id의 요청이 여러 곳에 있습니다. other, talk 가운데 하나를 --deck <덱>으로 고르세요.\n'
	});
	expect((await run('show', first, '--deck', 'other')).stdout).toContain('글 · 베낀 요청\n');
	for (const args of [['list', 'talk'], ['list', '--deck', '../x'], ['list', '--done'], ['show'], ['show', 'x'], ['show', first, second], ['show', first, '--all']]) {
		expect(await run(...args), args.join(' ')).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining(`사용법: hub request ${args[0]}`) });
	}
	expect(await run('list', '--help')).toMatchObject({ code: 0, stderr: '', stdout: expect.stringContaining('--all') });
}, 60_000);

it('목록·show·wait가 원본 자료의 변경과 라이브 참고, 정지 그림의 상대 영역을 같은 주소와 번호로 알린다', async () => {
	const region = { x: 10, y: 20, w: 30, h: 40 };
	const object = { name: '문구', from: '/title' };
	const revision = 'a'.repeat(40);
	const target = {
		segment: 'a', marks: [{ n: 1, object, region }],
		reference: { segment: 'a', revision, canvas: { w: 1280, h: 800 }, marks: [{ n: 2, region: { ...region, y: 750 } }] }
	};
	const focus = { canvas: { w: 1, h: 1 }, picture: 'cover', marks: [{ n: 3, region: { x: 0, y: 0, w: 0.25, h: 0.5 } }] };
	const { root } = await deckCommands({
		...files, [`decks/talk/requests/${first}.json`]: request(first, 1, target, '①은 ②처럼'),
		[`library/requests/${sixth}.json`]: request(sixth, 6, { item: 'deck-rules', piece: 'page-1', focus }, '③을 줄여 주세요.')
	});
	await put(root, { 'decks/talk/deck.json': deck('talk', segment('a', { props: { title: '다른 글' } })) });
	const cmd = async (...args: string[]) => {
		const result = await runHub(['request', ...args], root);
		expect(result, result.stderr).toMatchObject({ code: 0, stderr: '' });
		return result.stdout;
	};
	for (const output of [await cmd('list'), await cmd('show', first), await cmd('wait', '--deck', 'talk')]) {
		expect(output).toContain('위치만 보고 수정하지 마세요');
		expect(output).toContain('수정 ① · 문구 · 덱의 자리 props/title');
		expect(output).toContain('참고 ② 영역 · x 10 · y 750 · w 30 · h 40 · 1280×800');
		expect(output).toContain(revision);
	}
	expect(JSON.parse(await cmd('wait', '--json', '--deck', 'talk'))).toMatchObject({
		request: { id: first, target, issues: [{ path: '/target/marks/0/object/from' }] }
	});
	expect(await cmd('show', sixth)).toContain('원본 1×1 기준 상대 영역');
	expect(JSON.parse(await cmd('show', sixth, '--json'))).toMatchObject({
		address: 'item:deck-rules/page-1', target: { focus }
	});
}, 60_000);
