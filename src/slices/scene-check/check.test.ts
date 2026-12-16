import { describe, expect, it } from 'vitest';
import {
	CanvasOverflow,
	Checked,
	Jumped,
	NotDrawable,
	PathMismatch,
	PreviewMediaMissing,
	PreviewMediaUnreadable,
	RenderFailed,
	Returned,
	Revisited,
	RewindMismatch,
	Rewound,
	ScreensDiffer,
	Shot,
	Skipped,
	Walked,
	type Finding
} from './check.model.ts';
import { Canvas, Detail, InvalidValue, MediaHash, PixelCount, Progress, SceneName, Screen } from './check.values.ts';
import {
	deckOf,
	expandProblems,
	previewMedia,
	readScene,
	sceneCheckJson,
	sceneMetasOf,
	type Drawable,
	type Json,
	type ManifestJson
} from './check.wire.ts';

// 세대 목록에서 그려 볼 장면을 읽고, 미리보기로 한 구간짜리 덱을 만들고, 찾은 것을 결과 JSON 으로 쓰는 경계.

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

const meta = (id: string, fields: { [key: string]: Json }): { [key: string]: Json } => ({
	id,
	version: 3,
	name: id,
	kind: 'slide',
	fields,
	anchors: [],
	beats: null,
	beatDur: 600,
	continuable: false,
	variantOf: null
});

const manifestOf = (scenes: ManifestJson['scenes']): ManifestJson => ({
	id: 'g1',
	player: { html: 'player.html', js: 'player.js', css: [] },
	scenes,
	themes: {}
});

const entry = (preview: Json, fields: { [key: string]: Json } = {}, id = 'card'): ManifestJson['scenes'][string] => ({
	js: `${id}.js`,
	css: [],
	preview,
	meta: meta(id, fields)
});

const TEXT = { kind: 'text', label: '제목' };
const MEDIA = { kind: 'media', label: '그림', pixels: false };

function drawable(preview: Json, fields: { [key: string]: Json } = {}): Drawable {
	const read = readScene(manifestOf({ card: entry(preview, fields) }), 'card');
	if (read instanceof Skipped || read instanceof Checked) throw new Error('그려 볼 장면으로 읽히지 않았다');
	return read;
}

const [SMALL, TALL] = Canvas.ALL;
const [START, MIDDLE, END] = Progress.STEPS;
if (SMALL === undefined || TALL === undefined || START === undefined || MIDDLE === undefined || END === undefined) {
	throw new Error('캔버스 둘과 진행도 셋이 있어야 한다');
}

function screen(...rgba: number[]): Screen {
	const made = Screen.parse(rgba.length / 4, 1, Uint8Array.from(rgba));
	if (made instanceof InvalidValue) throw new Error(made.what);
	return made;
}

function hash(hex: string): MediaHash {
	const made = MediaHash.parseHex(hex);
	if (made instanceof InvalidValue) throw new Error(made.what);
	return made;
}

describe('readScene', () => {
	it('미리보기가 있는 장면은 그려 볼 장면, 없는(null) 장면은 Skipped 다', () => {
		const manifest = manifestOf({ card: entry({ title: '점' }, { title: TEXT }), bare: entry(null, {}, 'bare') });
		const read = readScene(manifest, 'card');
		expect(read).not.toBeInstanceOf(Skipped);
		expect(read).not.toBeInstanceOf(Checked);
		const skipped = readScene(manifest, 'bare');
		expect(skipped).toBeInstanceOf(Skipped);
		expect(skipped instanceof Skipped ? skipped.scene.text : '').toBe('bare');
	});

	it('세대에 없는 장면, 객체가 아닌 미리보기, 꼴이 맞지 않는 메타는 그리지 못한 장면(NotDrawable)이다', () => {
		const broken = { js: 'x.js', css: [], preview: { title: '점' }, meta: { id: 'broken' } };
		const manifest = manifestOf({ list: entry(['a']), text: entry('글'), broken });
		for (const id of ['missing', 'list', 'text', 'broken']) {
			const read = readScene(manifest, id);
			expect(read, id).toBeInstanceOf(Checked);
			const findings = read instanceof Checked ? read.findings : [];
			expect(findings, id).toHaveLength(1);
			expect(findings[0], id).toBeInstanceOf(NotDrawable);
		}
	});

	const whyNot = (preview: Json, fields: { [key: string]: Json }): string[] => {
		const read = readScene(manifestOf({ card: entry(preview, fields) }), 'card');
		if (!(read instanceof Checked)) return [];
		return read.findings.map((finding) => (finding instanceof NotDrawable ? finding.what.text : '다른 찾은 것'));
	};

	it('미리보기는 덱 구간의 props 와 같은 꼴이다: 선언한 칸이 빠졌거나 선언에 없는 열쇠가 있으면 그리지 않고 그 이름을 적는다', () => {
		const found = whyNot({ titel: '점' }, { title: TEXT, note: TEXT });
		expect(found).toHaveLength(3);
		expect(found[0]).toContain('title');
		expect(found[1]).toContain('note');
		expect(found[2]).toContain('titel');
	});

	it('칸의 값이 선언과 맞지 않으면 그리지 않고 그 자리와 값을 적는다', () => {
		const fields = {
			title: TEXT,
			size: { kind: 'number', label: '크기', min: 1, max: 9, step: null },
			tone: { kind: 'select', label: '결', options: ['warm', 'cool'] },
			ink: { kind: 'color', label: '색', options: ['text', 'accent'] },
			points: { kind: 'list', item: TEXT },
			rows: { kind: 'list', item: TEXT }
		};
		const good = { title: '점', size: 9, tone: 'cool', ink: 'accent', points: ['하나', '둘'], rows: [] };
		expect(whyNot(good, fields)).toEqual([]);
		const found = whyNot({ title: 3, size: 10, tone: 'hot', ink: 7, points: ['하나', 2], rows: '줄' }, fields);
		expect(found).toHaveLength(6);
		expect(found[0]).toContain('title');
		expect(found[0]).toContain('3');
		expect(found[1]).toContain('size');
		expect(found[2]).toContain('"hot"');
		expect(found[3]).toContain('ink');
		expect(found[4]).toContain('points[1]');
		expect(found[5]).toContain('rows');
		expect(whyNot({ ...good, size: '9' }, fields)).toHaveLength(1);
		expect(whyNot({ ...good, size: 0 }, fields)).toHaveLength(1);
	});

	it('매체 칸의 값은 여기서 보지 않는다(매체 확인이 참조 꼴과 있는지를 본다). 매체를 담을 목록이 배열이 아니면 그리지 않는다', () => {
		const fields = { image: MEDIA, shots: { kind: 'list', item: MEDIA } };
		expect(whyNot({ image: 'media:짧다', shots: [`media:${HASH_A}`] }, fields)).toEqual([]);
		expect(whyNot({ image: `media:${HASH_A}`, shots: `media:${HASH_A}` }, fields)).toHaveLength(1);
	});
});

describe('sceneMetasOf', () => {
	it('덱을 펼 때 넘길 장면 메타 목록은 꼴이 맞는 메타만 담는다', () => {
		const broken = { js: 'x.js', css: [], preview: null, meta: { id: 'broken' } };
		const metas = sceneMetasOf(manifestOf({ card: entry(null, { title: TEXT }), broken }));
		expect(metas.scenes.map((scene) => scene.id)).toEqual(['card']);
		expect(metas.scenes[0]?.fields).toEqual({ title: TEXT });
	});
});

describe('previewMedia', () => {
	it('메타의 매체 칸과, 매체를 담은 목록 칸에서 참조를 찾는다. 같은 매체는 한 번만 센다', () => {
		const found = previewMedia(
			drawable(
				{ title: `media:${HASH_B}`, image: `media:${HASH_A}`, shots: [`media:${HASH_B}`, `media:${HASH_A}`] },
				{ title: TEXT, image: MEDIA, shots: { kind: 'list', item: MEDIA } }
			)
		);
		expect(found.map((one) => (one instanceof MediaHash ? one.hex : one.what.text))).toEqual([HASH_A, HASH_B]);
	});

	it('매체 칸의 값이 참조(media:<sha256>) 꼴이 아니면 읽지 못한 것으로 적고, 어느 칸인지 말한다', () => {
		const found = previewMedia(
			drawable({ image: 'cat.png', shots: [3] }, { image: MEDIA, shots: { kind: 'list', item: MEDIA } })
		);
		expect(found).toHaveLength(2);
		expect(found.every((one) => one instanceof PreviewMediaUnreadable)).toBe(true);
		const texts = found.map((one) => (one instanceof PreviewMediaUnreadable ? one.what.text : ''));
		expect(texts[0]).toContain('image');
		expect(texts[0]).toContain('cat.png');
		expect(texts[1]).toContain('shots[0]');
	});
});

describe('deckOf', () => {
	it('미리보기 props 로 한 구간짜리 덱을 만든다. 멈춤점은 0.5 와 1 이라 정지 자리가 진행도 0·0.5·1 이다', () => {
		const deck = deckOf(drawable({ title: '점' }, { title: TEXT }), TALL);
		expect(deck).toEqual({
			v: 1,
			id: 'check-scenes',
			title: 'card',
			canvas: { w: 1280, h: 800 },
			theme: 'default',
			segments: [{ id: 'preview', scene: 'card', sceneVersion: 3, seed: 1, props: { title: '점' }, beats: [{ at: 0.5 }, { at: 1 }] }]
		});
		expect(deckOf(drawable({}), SMALL).canvas).toEqual({ w: 1280, h: 720 });
	});
});

describe('expandProblems', () => {
	const stop = (progress: number): { progress: number } => ({ progress });

	it('편 덱의 정지 자리가 진행도 0·0.5·1 이면 문제가 없다', () => {
		expect(expandProblems({ stops: [stop(0), stop(0.5), stop(1)] })).toEqual([]);
	});

	it('정지 자리가 다르면 그 진행도를 적는다', () => {
		const problems = expandProblems({ stops: [stop(0), stop(1)] });
		expect(problems).toHaveLength(1);
		expect(problems[0]?.text).toContain('0, 1');
	});

	it('펴지 못한 덱은 거절마다 규칙 이름과 자리와 글을 적는다', () => {
		const problems = expandProblems({ errors: [{ rule: 'deck-shape', path: '/segments/0/props', message: 'props 는 객체다' }] });
		expect(problems.map((problem) => problem.text)).toEqual(['덱을 펴지 못했다: [deck-shape] /segments/0/props: props 는 객체다']);
	});
});

describe('sceneCheckJson', () => {
	const walked = new Shot(START, new Walked(), screen(1, 1, 1, 255));
	const rewound = new Shot(START, new Rewound(), screen(2, 2, 2, 255));
	const jumped = new Shot(END, new Jumped(), screen(3, 3, 3, 255));
	const rewind = new ScreensDiffer(SMALL, new RewindMismatch(walked, rewound, PixelCount.of(1)));
	const path = new ScreensDiffer(TALL, new PathMismatch(walked, jumped, PixelCount.of(7)));
	const overflow = new CanvasOverflow(TALL, MIDDLE, screen(4, 4, 4, 255), [Detail.of('p.wide 가 캔버스 밖으로 나간다')]);
	const failed = new RenderFailed(SMALL, Detail.of('ready-timeout'));
	const undrawable = new NotDrawable(Detail.of('세대에 이 장면이 없다'));
	const missing = new PreviewMediaMissing(hash(HASH_A));
	const unreadable = new PreviewMediaUnreadable(Detail.of('매체 메타가 깨졌다'));

	it('찾은 것마다 규칙 이름, 캔버스, 한국어 글, 남긴 화면의 경로를 적는다', () => {
		const images = new Map<Finding, string>([
			[rewind, '/reports/a.png'],
			[overflow, '/reports/b.png']
		]);
		const json = sceneCheckJson(
			[new Checked(SceneName.of('bad'), [rewind, path, overflow, failed, undrawable, missing, unreadable])],
			images
		);
		expect(json.ok).toBe(false);
		expect(json.skipped).toEqual([]);
		expect(json.failures.map((failure) => [failure.scene, failure.rule, failure.canvas, failure.image])).toEqual([
			['bad', 'rewind-mismatch', '1280x720', '/reports/a.png'],
			['bad', 'path-mismatch', '1280x800', null],
			['bad', 'canvas-overflow', '1280x800', '/reports/b.png'],
			['bad', 'render-failed', '1280x720', null],
			['bad', 'render-failed', null, null],
			['bad', 'preview-media-missing', null, null],
			['bad', 'preview-media-missing', null, null]
		]);
		const messages = json.failures.map((failure) => failure.message);
		expect(messages[0]).toContain('진행도 0');
		expect(messages[0]).toContain('1개');
		expect(messages[1]).toContain('진행도 1');
		expect(messages[1]).toContain('7개');
		expect(messages[2]).toContain('진행도 0.5');
		expect(messages[2]).toContain('p.wide 가 캔버스 밖으로 나간다');
		expect(messages[3]).toContain('ready-timeout');
		expect(messages[4]).toContain('세대에 이 장면이 없다');
		expect(messages[5]).toContain(`media:${HASH_A}`);
		expect(messages[6]).toContain('매체 메타가 깨졌다');
	});

	it('어긋난 화면의 글은 그 화면이 실제로 닿은 길을 말한다', () => {
		const jumpedEnd = new Shot(END, new Jumped(), screen(5, 5, 5, 255));
		const revisited = new Shot(END, new Revisited(), screen(6, 6, 6, 255));
		const rewoundMiddle = new Shot(MIDDLE, new Rewound(), screen(7, 7, 7, 255));
		const returned = new Shot(MIDDLE, new Returned(), screen(8, 8, 8, 255));
		const json = sceneCheckJson(
			[
				new Checked(SceneName.of('paths'), [
					path,
					new ScreensDiffer(SMALL, new RewindMismatch(jumpedEnd, revisited, PixelCount.of(2))),
					new ScreensDiffer(SMALL, new PathMismatch(rewoundMiddle, returned, PixelCount.of(3)))
				])
			],
			new Map()
		);
		const [jumpedLine, revisitedLine, returnedLine] = json.failures.map((failure) => [failure.rule, failure.message]);
		expect(jumpedLine?.[0]).toBe('path-mismatch');
		expect(jumpedLine?.[1]).toContain('바로 건너뛴');
		expect(revisitedLine?.[0]).toBe('rewind-mismatch');
		expect(revisitedLine?.[1]).toMatch(/^진행도 1: .*다시 밟은 화면이 .*처음 밟았을 때와 다르다/);
		expect(revisitedLine?.[1]).not.toContain('바로 건너뛴');
		expect(returnedLine?.[0]).toBe('path-mismatch');
		expect(returnedLine?.[1]).toMatch(/^진행도 0\.5: 이 진행도를 본 적 없이 .*돌아온 화면이/);
		expect(returnedLine?.[1]).not.toContain('바로 건너뛴');
	});

	it('찾은 것이 없으면 ok 이고, 그려 보지 않은 장면은 skipped 에 실린다', () => {
		const json = sceneCheckJson([new Checked(SceneName.of('good'), []), new Skipped(SceneName.of('bare'))], new Map());
		expect(json).toEqual({ ok: true, failures: [], skipped: ['bare'] });
	});
});
