// PDF 명령의 본체(pdfMain)가 인자를 읽고, 내용 폴더를 빌드해 덱을 열고, 캡처 문서를 지어 찍는 함수에 넘긴 뒤 파일을 쓰는 길.
// 실제 빌더로 예제 내용의 복사본을 빌드하고 덱은 배선이 쓰는 함수로 연다. 찍는 일은 가짜에 맡긴다(브라우저가 필요 없다).
// 실제 브라우저로 찍은 PDF 는 e2e(tests/e2e/pdf.spec.ts)가 본다.
import { mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { openPrintDeck } from '../../src/apps/cli/print-deck.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { pdfMain, type CapturePdf, type PdfRequestJson, type PdfResultJson } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});
afterEach(() => {
	vi.restoreAllMocks();
});

// 명령의 모듈 자리. 허브 안의 파일이면 허브를 찾는다. 내용 폴더의 .hub/pdf 가 이 파일로 가면 링크로 부른 것이다
const MODULE_FILE = join(HUB, 'package.json');
const MODULE = pathToFileURL(MODULE_FILE).href;
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 fake\n');

async function example(): Promise<string> {
	const copy = await copyExampleContent();
	cleanups.push(copy.cleanup);
	return copy.root;
}

async function scratch(): Promise<string> {
	const tmp = await tempDir('ph-pdf-test-');
	cleanups.push(tmp.cleanup);
	return tmp.dir;
}

/** 받은 요청을 남기고 result 를 돌려주는 가짜. 부를 때 세대 폴더가 있는지도 적는다 */
const fakeCapture = (result: PdfResultJson = { ok: true, pdf: PDF_BYTES, pages: 9 }) => {
	const asked: (PdfRequestJson & { generationExists: boolean })[] = [];
	const capture: CapturePdf = async (o) => {
		const generationExists = await stat(o.generationDir).then(
			(s) => s.isDirectory(),
			() => false
		);
		asked.push({ ...o, generationExists });
		return result;
	};
	return { capture, asked };
};

/** 표준 출력과 표준 오류에 쓴 글을 모으며 명령의 본체를 돌린다 */
async function run(
	args: string[],
	o: { capture: CapturePdf; env?: NodeJS.ProcessEnv; cwd?: string }
): Promise<{ code: number; out: string; err: string }> {
	const out: string[] = [];
	const err: string[] = [];
	vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
		out.push(String(chunk));
		return true;
	});
	vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
		err.push(String(chunk));
		return true;
	});
	const code = await pdfMain(args, o.env ?? {}, o.cwd ?? HUB, MODULE, {
		listScenes: scanScenes,
		themeContract: HUB_THEME_CONTRACT,
		openDeck: openPrintDeck,
		expandDeck,
		capturePdf: o.capture
	});
	return { code, out: out.join(''), err: err.join('') };
}

/** 문서의 부트 값(#ph-boot) */
const bootOf = (html: string): unknown => {
	const found = /<script type="application\/json" id="ph-boot">(.*?)<\/script>/s.exec(html);
	if (found?.[1] === undefined) throw new Error('문서에 부트 값이 없다');
	return JSON.parse(found[1]);
};

describe('PDF 명령의 본체', { timeout: 300_000 }, () => {
	it('내용 폴더를 빌드해 덱을 열고, 캡처 모드의 부트 값과 캔버스·제목·엔진을 넘겨 찍은 PDF 를 --out 에 쓴다', async () => {
		const root = await example();
		const dir = await scratch();
		const { capture, asked } = fakeCapture();
		const ran = await run(['demo', '--content', root, '--out', join(dir, 'demo.pdf')], { capture });
		expect(ran.err).not.toContain('pdf: 찍지 못했다');
		expect(ran.code).toBe(0);
		expect(new Uint8Array(await readFile(join(dir, 'demo.pdf')))).toEqual(PDF_BYTES);
		expect(ran.out).toBe(`pdf: demo 덱의 9쪽(chromium)을 썼다: ${join(dir, 'demo.pdf')}\n`);
		expect(asked).toHaveLength(1);
		const [request] = asked;
		expect(request).toMatchObject({
			canvas: { w: 1280, h: 720 },
			title: '작은 규칙이 만드는 무늬',
			engine: 'chromium',
			contentRoot: root,
			hubRoot: HUB,
			generationExists: true
		});
		// 발표 화면과 같은 부트 값이다: 덱, 장면 메타, 세대, 파생본 표. 모드만 캡처다
		expect(bootOf(request?.document ?? '')).toMatchObject({
			mode: 'capture',
			deck: { id: 'demo' },
			generation: request?.generationId,
			derived: expect.any(Array)
		});
		// 세대는 이번 명령만의 임시 캐시에 썼고 끝나면 지운다
		expect(await stat(request?.generationDir ?? '').catch(() => null)).toBeNull();
	});

	it('--out 이 없으면 허브 캐시의 exports/<덱 id>.pdf 에 쓰고, --engine webkit 을 넘긴다', async () => {
		const root = await example();
		const cache = await scratch();
		const { capture, asked } = fakeCapture({ ok: true, pdf: PDF_BYTES, pages: 7 });
		const ran = await run(['pages', `--content=${root}`, '--engine', 'webkit'], { capture, env: { HUB_CACHE_DIR: cache } });
		expect(ran.code).toBe(0);
		expect(new Uint8Array(await readFile(join(cache, 'exports', 'pages.pdf')))).toEqual(PDF_BYTES);
		expect(ran.out).toContain(`7쪽(webkit)을 썼다: ${join(cache, 'exports', 'pages.pdf')}`);
		expect(asked[0]?.engine).toBe('webkit');
	});

	it('찍지 못하면 그 정지 자리 번호와 PDF 의 쪽을 알리고 파일을 쓰지 않는다. 있던 파일은 그대로다', async () => {
		const root = await example();
		const dir = await scratch();
		const fresh = join(dir, 'fresh.pdf');
		const old = join(dir, 'old.pdf');
		await writeFile(old, 'old');
		const failed = fakeCapture({ ok: false, stop: 3, message: 'ready-timeout: 15초 안에 준비되지 않았다' });
		const first = await run(['demo', '--content', root, '--out', fresh], { capture: failed.capture });
		expect(first.code).toBe(1);
		expect(first.err).toContain('정지 자리 4(PDF 4쪽)에서 멈췄다: ready-timeout: 15초 안에 준비되지 않았다');
		expect(first.err).toContain('파일을 쓰지 않았다');
		expect(await stat(fresh).catch(() => null)).toBeNull();
		const second = await run(['demo', '--content', root, '--out', old], { capture: failed.capture });
		expect(second.code).toBe(1);
		expect(await readFile(old, 'utf8')).toBe('old');
		const rejected = fakeCapture({ ok: false, stop: null, message: 'deck-rejected: 이 덱에는 정지 자리가 하나도 없다' });
		const third = await run(['demo', '--content', root, '--out', fresh], { capture: rejected.capture });
		expect(third.code).toBe(1);
		expect(third.err).toContain('덱을 열지 못했다: deck-rejected: 이 덱에는 정지 자리가 하나도 없다');
	});

	it('--pages slide 는 슬라이드마다 마지막 정지 자리만 찍게 하고, 멈춘 자리의 쪽도 그 차례로 센다', async () => {
		const root = await example();
		const out = join(await scratch(), 'demo.pdf');
		const whole = fakeCapture();
		await run(['demo', '--content', root, '--out', out], { capture: whole.capture });
		expect(whole.asked[0]?.path).toBeNull();
		// demo 의 정지 자리 아홉은 1·1·1·1·2·3·4·4·4번 슬라이드다
		const slides = fakeCapture({ ok: false, stop: 4, message: 'ready-timeout' });
		const ran = await run(['demo', '--content', root, '--out', out, '--pages', 'slide'], { capture: slides.capture });
		expect(slides.asked[0]?.path).toEqual({ stops: 9, indices: [3, 4, 5, 8] });
		expect(ran.err).toContain('정지 자리 5(PDF 2쪽)에서 멈췄다: ready-timeout');
	});

	it('제외 뒤의 경고와 멈춘 자리는 파일 번호, PDF 쪽은 내보낸 순서다', async () => {
		const root = await example();
		const file = join(root, 'decks/demo/deck.json');
		const deck = JSON.parse(await readFile(file, 'utf8'));
		deck.segments[0].skip = true;
		deck.segments[1].scene = 'absent';
		await writeFile(file, JSON.stringify(deck));
		const { capture } = fakeCapture({ ok: false, stop: 0, message: 'ready-timeout' });
		const ran = await run(['demo', '--content', root, '--out', join(await scratch(), 'x.pdf'), '--pages', 'slide'], { capture });
		expect(ran.err).toContain('pdf: 덱 demo · 2번');
		expect(ran.err).toContain('정지 자리 5(PDF 1쪽)에서 멈췄다');
	});

	it('세대에 없는 덱 테마는 다른 테마로 대체하지 않고 촬영 전에 실패한다', async () => {
		const root = await example();
		const deck = join(root, 'decks/demo/deck.json');
		await writeFile(deck, (await readFile(deck, 'utf8')).replace('"theme": "default"', '"theme": "absent"'));
		const { capture, asked } = fakeCapture();
		const ran = await run(['demo', '--content', root, '--out', join(await scratch(), 'x.pdf')], { capture });
		expect(ran.code).toBe(1);
		expect(ran.err).toContain('이 세대에 테마가 없다: absent');
		expect(asked).toEqual([]);
	});

	it('없는 덱과 덱 id 꼴이 아닌 이름은 찍지 않고 덱을 연 결과의 까닭을 알린다', async () => {
		const root = await example();
		const dir = await scratch();
		for (const [id, rule] of [
			['nope', 'deck-not-found'],
			['../demo', 'invalid-deck-id']
		] as const) {
			const { capture, asked } = fakeCapture();
			const ran = await run([id, '--content', root, '--out', join(dir, 'x.pdf')], { capture });
			expect(ran.code, id).toBe(1);
			expect(ran.err, id).toContain(`[${rule}]`);
			expect(asked, id).toEqual([]);
		}
		expect(await stat(join(dir, 'x.pdf')).catch(() => null)).toBeNull();
	});

	it('대본을 고른 경우에만 용지와 노트 범위를 받고 기본 파일 이름을 구분한다', async () => {
		const cache = await scratch();
		const { capture, asked } = fakeCapture();
		const ran = await run(['demo', '--pages', 'script', '--paper', 'Letter', '--notes', 'noted'], {
			capture, env: { HUB_CACHE_DIR: cache }
		});
		expect(ran.code, ran.err).toBe(0);
		expect(ran.out).toContain(join(cache, 'exports', 'demo-script.pdf'));
		expect(asked[0].script?.paper).toBe('Letter');
		expect(asked[0].script?.slides[0].text).toContain('격자의 칸');
		expect(asked[0].document).not.toContain('격자의 칸');
	});

	it('쓰는 법과 다른 인자는 2 로 끝나고 쓰는 법을 알린다', async () => {
		const { capture, asked } = fakeCapture();
		for (const args of [[], ['a', 'b'], ['demo', '--engine', 'chrome'], ['demo', '--pages', 'beat'],
			['demo', '--notes', 'all'], ['demo', '--pages', 'slide', '--paper', 'A4'],
			['demo', '--pages', 'script', '--notes', 'none'], ['demo', '--pages', 'script', '--paper', 'A3'], ['demo', '--out'], ['demo', '--x'], ['demo', '--out', 'a', '--out', 'b']]) {
			const ran = await run(args, { capture });
			expect(ran.code, args.join(' ')).toBe(2);
			expect(ran.err, args.join(' ')).toContain('쓰는 법:');
		}
		const missing = await run(['demo', '--content', join(HUB, 'nowhere')], { capture });
		expect(missing.code).toBe(2);
		expect(missing.err).toContain('내용 폴더가 없다');
		expect(asked).toEqual([]);
	});

	it('내용 폴더의 .hub/pdf 로 부르면 그 폴더의 덱을 찍고, 상대 경로는 그 폴더 기준이다', async () => {
		const root = await example();
		await mkdir(join(root, '.hub'), { recursive: true });
		await symlink(MODULE_FILE, join(root, '.hub', 'pdf'));
		const { capture, asked } = fakeCapture();
		const ran = await run(['demo', '--out', 'out/demo.pdf'], { capture, cwd: root, env: { INIT_CWD: HUB } });
		expect(ran.code).toBe(0);
		expect(asked[0]?.contentRoot).toBe(root);
		expect(new Uint8Array(await readFile(join(root, 'out', 'demo.pdf')))).toEqual(PDF_BYTES);
		await rm(join(root, 'out'), { recursive: true });
	});
});
