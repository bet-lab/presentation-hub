// 덱 검사 명령(hub deck check)을 프로세스로 돌려 실제 화면에서 찾은 문제가 맞는 구간과 멈춤점에 적히는지 본다.
// 명령이 스스로 Chrome을 띄워 그리므로 시험의 page는 쓰지 않는다. 덱의 값과 종료 코드는 통합 시험이 본다.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { DeckCheckJson } from '../../src/slices/stage-build/deck-check.wire.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { run } from '../helpers/hub-commands.ts';

const COMMAND = join(HUB, 'build/hub.js');
let content: { root: string; cleanup(): Promise<void> } | undefined;

/** 준비 약속을 끝내지 않는 장면. 진행도 0.5에서만 멈춘다 */
const STUCK = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'stuck-half', version: 1, name: '중간에 멈추는 장면', kind: 'slide', props: {} });\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import { useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, progress }: SceneInput = $props();
	const hold = useHold();
	$effect(() => {
		if (progress === 0.5) hold(new Promise<void>(() => {}));
	});
</script>

<div style:width="{canvas.width}px" style:height="{canvas.height}px">{progress}</div>
`
};

/** 도착 화면(진행도 0)의 준비 약속을 끝내지 않는 장면 */
const STUCK_START = {
	...STUCK,
	'scene.ts': STUCK['scene.ts'].replace("id: 'stuck-half'", "id: 'stuck-start'").replace('중간에', '도착에서'),
	'Scene.svelte': STUCK['Scene.svelte'].replace('progress === 0.5', 'progress === 0')
};

/** 끝 진행도까지 투명한 채로 캔버스 밖에서 기다리다가 들어오는 글이 있는 장면 */
const WAITS = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'waits-outside', version: 1, name: '밖에서 기다리는 글', kind: 'slide', props: {} });\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, progress }: SceneInput = $props();
	const shown = $derived(progress === 1);
</script>

<div style:position="relative" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<p style:position="absolute" style:top="100px" style:width="300px" style:left={shown ? '100px' : '1500px'} style:opacity={shown ? 1 : 0}>들어오는 글</p>
	<div style:position="absolute" style:top="200px" style:width="300px" style:left="1100px" style:opacity={shown ? 1 : 0}><p>걸쳐서 나타나는 글</p></div>
</div>
`
};

/** 판 1로 적은 구간의 값을 옮기다가 던지는 장면 */
const BAD_MIGRATE = {
	'scene.ts': `import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({\n\tid: 'bad-migrate', version: 2, name: '옮기지 못하는 장면', kind: 'slide', props: {},\n\tmigrate: () => { throw new Error('옛 값을 읽을 수 없다'); }\n});\n`,
	'preview.json': '{}\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<div style:width="{canvas.width}px" style:height="{canvas.height}px"></div>
`
};

const text = (value: string, over: object = {}) =>
	({ kind: 'text', x: 80, y: 80, width: 600, height: 120, rotation: 0, appear: 0, text: value, font: '--font-sans', color: '--color-text-primary', ...over });
const segment = (id: string, scene: string, props: object, over: object = {}) => ({ id, scene, sceneVersion: 1, seed: 1, props, beats: [], ...over });
const title = (id: string, over: object = {}) => segment(id, 'title', { title: id }, over);
const put = (root: string, id: string, segments: unknown[]) =>
	putDeck(root, id, JSON.stringify({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments }));

const check = async (deck: string) => {
	const ran = await run(process.execPath, [COMMAND, 'deck', 'check', deck, '--json', '--content', content!.root], HUB);
	return { code: ran.code, report: JSON.parse(ran.output) as DeckCheckJson };
};
const places = (report: DeckCheckJson) => report.issues.map(({ level, rule, segment: at, stop, path }) => [level, rule, at?.number, stop, path]);

test.beforeAll(async ({ browserName }, info) => {
	test.skip(info.project.name !== 'chrome', `덱 검사는 Chrome으로 그린다(${browserName} 프로젝트에서는 돌리지 않는다)`);
	content = await copyExampleContent();
	for (const [id, files] of [['stuck-half', STUCK], ['stuck-start', STUCK_START], ['waits-outside', WAITS], ['bad-migrate', BAD_MIGRATE]] as const) {
		const scene = join(content.root, 'scenes', id);
		await mkdir(scene, { recursive: true });
		for (const [name, source] of Object.entries(files)) await writeFile(join(scene, name), source);
	}
});
test.beforeEach(() => test.setTimeout(180_000));
test.afterAll(() => content?.cleanup());

for (const [deck, stops] of [['demo', 9], ['pages', 11]] as const) {
	test(`넘치지 않는 예제 덱 ${deck}은 모든 멈춤점을 그려 보고 경고 없이 끝난다`, async () => {
		const { code, report } = await check(deck);
		expect(report).toMatchObject({ stops, drawn: stops, issues: [] });
		expect(code).toBe(0);
	});
}

test('넘친 글과 걸지 못한 값을 맞는 구간, 멈춤점과 칸에 적는다', async () => {
	// 둘째 구간의 글은 첫 멈춤점에서 나타난다. 셋째 구간은 16:10으로 만들어 줄여 놓았고, 만든 비율의 아래쪽(720~800)은 안에 든다
	await put(content!.root, 'spills', [
		title('첫 장'),
		segment('boxes', 'free-layout', { boxes: [text('안에 있는 글'), text('밖으로 나간 글', { x: 1200, appear: 1 })] }, { beats: [{ at: 1 }] }),
		segment('tall', 'free-layout', { boxes: [text('안에 드는 글', { y: 705 }), text('아래로 나간 글', { y: 780 })] }, { canvas: { w: 1280, h: 800 } }),
		title('넷째', { adjust: [{ at: '/title', size: 60 }, { at: '9', tag: 'img', width: 200 }] })
	]);
	const { code, report } = await check('spills');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'overflow', 2, 1, '/props/boxes/1/text'],
		['warning', 'overflow', 3, 0, '/props/boxes/1/text'],
		['warning', 'adjust-not-applied', 4, null, '/adjust/1']
	]);
	expect(report.issues[0]?.message).toContain('캔버스(1280×720)');
	expect(report.issues[1]?.message).toContain('캔버스(1280×800)');
	expect(report).toMatchObject({ stops: 5, drawn: 5 });
	expect(code).toBe(0);
});

test('투명한 채로 밖에서 기다리는 글은 알리지 않고, 나타난 멈춤점에서 나간 글은 담은 상자 말고 그 글만 알린다', async () => {
	await put(content!.root, 'waits', [segment('waits', 'waits-outside', {}, { beats: [{ at: 0.5 }, { at: 1 }] })]);
	const { report } = await check('waits');
	expect(places(report), JSON.stringify(report.issues)).toEqual([['warning', 'overflow', 1, 2, null]]);
	expect(report.issues[0]?.message).toContain('걸쳐서 나타나는 글');
});

test('준비하지 못한 멈춤점만 오류로 적고 그 뒤와 이웃 구간은 이어서 그려 본다', async () => {
	await put(content!.root, 'stuck', [
		title('첫 장'),
		segment('stuck', 'stuck-half', {}, { beats: [{ at: 0.5 }, { at: 1 }] }),
		segment('last', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] })
	]);
	const { code, report } = await check('stuck');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['error', 'stop-not-ready', 2, 1, null],
		['warning', 'overflow', 3, 0, '/props/boxes/0/text']
	]);
	expect(report).toMatchObject({ stops: 5, drawn: 4 });
	expect(code).toBe(1);
});

test('장면 대신 안내 상자가 그려지는 구간은 오류로 적고 이웃 구간은 그려 본다', async () => {
	const spill = segment('after', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] });
	await put(content!.root, 'older', [
		segment('before', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] }),
		segment('old', 'bad-migrate', {}, { beats: [{ at: 1 }] }),
		spill
	]);
	const { code, report } = await check('older');
	expect(places(report), JSON.stringify(report.issues)).toEqual([
		['warning', 'overflow', 1, 0, '/props/boxes/0/text'],
		['error', 'scene-not-migrated', 2, null, '/props'],
		['warning', 'overflow', 3, 0, '/props/boxes/0/text']
	]);
	expect(report.issues[1]?.message).toBe('장면 bad-migrate 를 그리지 못했습니다. 옮기는 함수(migrate)가 던졌다: 옛 값을 읽을 수 없다');
	expect(report).toMatchObject({ stops: 4, drawn: 2 });
	expect(code).toBe(1);
});

// 문서는 늘 자리 0에서 열리고 둘째 구간도 미리 그려, 첫째와 둘째 구간의 도착은 문서를 새로 열 때마다 다시 실패한다
for (const number of [1, 2]) {
	test(`${number}번 구간의 도착이 준비되지 않으면 그 도착만 준비 실패로 적고 뒤 구간까지 그려 본다`, async () => {
		const segments: unknown[] = [title('첫 장'), segment('last', 'free-layout', { boxes: [text('밖으로 나간 글', { x: 1200 })] })];
		segments.splice(number - 1, 0, segment('stuck', 'stuck-start', {}, { beats: [{ at: 0.5 }, { at: 1 }] }));
		await put(content!.root, `stuck-${number}`, segments);
		const { code, report } = await check(`stuck-${number}`);
		expect(places(report), JSON.stringify(report.issues)).toEqual([
			['error', 'stop-not-ready', number, 0, null],
			['error', 'stops-not-drawn', number, null, null],
			['warning', 'overflow', 3, 0, '/props/boxes/0/text']
		]);
		expect(report.issues[1]?.message).toContain('이 구간의 정지 자리 2개를 그려 보지 못했습니다.');
		expect(report).toMatchObject({ stops: 5, drawn: 2 });
		expect(code).toBe(1);
	});
}

test('그리다가 중단해도 브라우저와 임시 폴더를 남기지 않는다', async () => {
	// 함께 도는 다른 시험의 브라우저 폴더와 섞이지 않게 임시 폴더를 따로 준다
	const temp = await mkdtemp(join(tmpdir(), 'deck-check-spec-'));
	try {
		const child = spawn(process.execPath, [COMMAND, 'deck', 'check', 'pages', '--content', content!.root], {
			cwd: HUB, stdio: 'ignore', env: { ...process.env, TMPDIR: temp }
		});
		const ended = new Promise<number | null>((resolve) => child.once('close', resolve));
		const browser = async () => (await readdir(temp)).some((name) => name.startsWith('playwright_chromiumdev_profile-'));
		// 브라우저가 뜬 뒤에 끊는다
		await expect.poll(browser, { timeout: 60_000 }).toBe(true);
		expect((await readdir(temp)).some((name) => name.startsWith('ph-deck-check-'))).toBe(true);
		child.kill('SIGINT');
		expect(await ended).toBe(130);
		// Linux에서는 강제로 끝낸 Chrome의 소켓 폴더와 Node의 node-compile-cache가 남는다. 명령의 결함이 아니므로 명령이 만든 것만 본다
		const made = async () => (await readdir(temp)).filter((name) => /^(ph-deck-check-|playwright_chromiumdev_profile-)/.test(name));
		await expect.poll(made, { timeout: 10_000 }).toEqual([]);
		const { output } = await run('ps', ['-axo', 'command='], HUB);
		expect(output.split('\n').filter((line) => line.includes(temp))).toEqual([]);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
});
