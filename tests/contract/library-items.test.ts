/** 내용 리포가 보낼 한 판의 바이트를 직접 구성해, 공개 면의 조회와 편집 결과를 다시 읽는다. */
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
	changeItem, hasReference, readReferences, type ReferenceFile, type ReferenceResult
} from '../../src/slices/references/index.ts';

/** 외부 자료 없이 서로 다른 바이트에서 구한 원본 해시를 쓴다. */
function ref(source: string) {
	return 'media:' + createHash('sha256').update(source).digest('hex');
}

/** 저장 대상과 변경 요청의 바이트는 UTF-8 JSON이다. */
function bytes(value: unknown): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(value));
}

/** 입력 항목은 검사 대상의 경로 생성 함수를 거치지 않는다. */
function file<T extends { id: string }>(item: T): ReferenceFile {
	return { path: 'library/items/' + item.id + '.json', bytes: bytes(item) };
}

/** 성공을 전제한 예에서 거절이 나오면 파일과 칸을 함께 드러낸다. */
function read<T>(result: ReferenceResult<T>): T {
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

const reasons = { v: 1, like: ['여백'], dislike: ['혼잡함'] };
const vocabulary = { path: 'library/reasons.json', bytes: bytes(reasons) };
const image = ref('쪽 그림');
const overlay = ref('확인 그림');
const pdf = ref('PDF');
const extraction = ref('추출한 글과 도형');
const recording = ref('녹화');
const common = {
	v: 1, title: '바깥 여백', collected: { at: '2026-12-21T00:00:00Z', how: '직접 제작' },
	tags: ['배치'], media: [image], rights: { note: '모름' }
};
const site = {
	...common, id: 'site-open', kind: 'site', url: 'https://example.org', media: [image, recording],
	detail: { captures: [image], recording, colors: ['#aabbcc'], fonts: ['Sans'] }
};
const effect = {
	...common, id: 'effect-rise', kind: 'effect', media: [recording],
	detail: { recording, action: '올리기', use: '제목', clip: { from: 1.25, to: 3 } }
};
const asset = { ...common, id: 'asset-icon', kind: 'asset', from: site.id, detail: { kind: 'image', value: image } };
const taste = {
	...common, id: 'taste-open', kind: 'taste', from: site.id,
	detail: { folder: 'library/taste/open', pieces: ['masthead', 'intro'] }
};
const length = { value: 16, spread: 0.5, source: 'pdf' };
const ink = { value: '#123456', spread: 0, source: 'image' };
const deck = {
	...common, id: 'deck-year', kind: 'deck', media: [pdf, extraction, image, overlay],
	notes: '원본: "한 해"와 두 쪽', favorite: true, marks: { like: true, reasons: ['여백'], note: '제목은 유지' },
	detail: {
		maker: '발표팀', pdf, extraction,
		pages: [
			{ image, overlay, width: 800, height: 600, text: '기록', note: '제목', characters: { ...length, value: 2 } },
			{ image, overlay, width: 1600, height: 900, text: '', imageArea: { ...length, source: 'image' } }
		],
		measurements: {
			palette: [{ role: 'text', color: ink, share: { ...length, value: 0.2 } }],
			type: [{ role: 'title', size: length, font: { ...length, value: 'Sans' }, weight: { ...length, value: 700 } }],
			layout: {
				margins: { top: length, right: length, bottom: length, left: length },
				title: { x: length, y: length, maxWidth: { ...length, value: 800 } },
				columns: { count: { ...length, value: 2 }, gap: length },
				pageNumber: { x: length, y: length }, sourceLine: { x: length, y: length }
			},
			chart: {
				axis: { color: ink, width: length }, grid: { color: ink, width: length },
				bars: [ink], lines: [ink], tickFont: { ...length, value: 'Sans' },
				tabular: { value: true, spread: 0, source: 'manual' }
			}
		}
	}
};
const items = [taste, asset, site, effect, deck];
const files = [...items.map(file), vocabulary];

it('가공 항목이 먼저 나와도 다섯 종류의 모든 칸과 원본 해시를 보존하고 진짜 조각만 짚는다', () => {
	const catalog = read(readReferences(files));
	expect(catalog.items).toEqual(items);
	expect(catalog.reasons).toEqual(reasons);
	expect(catalog.hashes).toEqual([image, recording, pdf, extraction, overlay].map((entry) => entry.slice(6)));
	expect(catalog.targets).toEqual([
		{ id: taste.id, pieces: ['masthead', 'intro'] }, { id: asset.id, pieces: [] },
		{ id: site.id, pieces: [] }, { id: effect.id, pieces: [] },
		{ id: deck.id, pieces: ['palette', 'type', 'layout', 'chart', 'page-1', 'page-2'] }
	]);
	for (const { id, pieces } of catalog.targets) {
		expect(hasReference(catalog.targets, { item: id })).toBe(true);
		for (const piece of pieces) expect(hasReference(catalog.targets, { item: id, piece })).toBe(true);
	}
	for (const piece of ['', 'page-0', 'page-01', 'page-3', 'intro', 'pages']) {
		expect(hasReference(catalog.targets, { item: deck.id, piece })).toBe(false);
	}
	expect(hasReference(catalog.targets, { item: taste.id, piece: 'palette' })).toBe(false);
	expect(hasReference(catalog.targets, { item: site.id, piece: 'intro' })).toBe(false);
	expect(hasReference(catalog.targets, { item: 'deck-none' })).toBe(false);
});

it('한 파일의 판정을 바꿔 다시 읽어도 나머지 항목과 그 파일의 계측값, 노트, 메모가 남는다', () => {
	const before = files.map(({ bytes }) => bytes.slice());
	const changed = read(changeItem(files, deck.id, bytes({ favorite: false, marks: { like: false, reasons: ['여백'] } })));
	expect(changed.path).toBe('library/items/deck-year.json');
	const next = files.map((entry) => entry.path === changed.path ? changed : entry);
	const catalog = read(readReferences(next));
	expect(catalog.items).toEqual([
		taste, asset, site, effect, { ...deck, favorite: false, marks: { like: false, reasons: [], note: '제목은 유지' } }
	]);
	expect(files.map((entry) => entry.bytes)).toEqual(before);
});

it('까닭 파일이 없는 리포는 등록하지 않은 까닭만 막고 빈 목록과 메모를 읽는다', () => {
	const empty = { v: 1, like: [], dislike: [] };
	expect(read(readReferences([]))).toEqual({ items: [], targets: [], hashes: [], reasons: empty });
	expect(read(readReferences([file(site)])).reasons).toEqual(empty);
	expect(changeItem([file(site)], site.id, bytes({ marks: { note: '검토' } })).ok).toBe(true);
	expect(changeItem([file(site)], site.id, bytes({ marks: { like: true, reasons: ['여백'] } })).ok).toBe(false);
});

it('직접 적은 이유는 판정과 함께 이유 목록에도 더하고, 먼저 있던 낱말과 다른 방향의 목록은 그대로 둔다', () => {
	const patch = (reasons: string[], newReasons = reasons, like: boolean | null = true) =>
		bytes({ marks: { like, reasons }, newReasons });
	// 이유 파일이 없는 저장소에서는 그 낱말로 목록이 처음 생긴다.
	const first = read(changeItem([file(site)], site.id, patch(['첫인상'])));
	expect(read(readReferences([first, ...first.with!]))).toMatchObject({
		items: [{ marks: { like: true, reasons: ['첫인상'] } }], reasons: { v: 1, like: ['첫인상'], dislike: [] }
	});
	const book = { path: vocabulary.path, bytes: new TextEncoder().encode('{\n  "v": 1,\n  "like": ["여백"],\n  "dislike": ["혼잡함"]\n}') };
	const added = read(changeItem([file(site), book], site.id, patch(['여백', '첫인상'], ['첫인상'])));
	expect(new TextDecoder().decode(added.with![0].bytes)).toBe(
		'{\n  "v": 1,\n  "like": [\n    "여백",\n    "첫인상"\n  ],\n  "dislike": [\n    "혼잡함"\n  ]\n}'
	);
	// 다른 탭이 같은 낱말을 먼저 더했으면 목록은 고치지 않는다. 판정에 고르지 않은 낱말과 방향이 없는 낱말은 더하지 않는다.
	expect(read(changeItem([file(site), book], site.id, patch(['여백']))).with).toBeUndefined();
	for (const refused of [patch(['여백'], ['첫인상']), patch([], ['첫인상'], null), patch(['첫인상'], []), patch([' 첫인상'])]) {
		expect(changeItem([file(site), book], site.id, refused).ok).toBe(false);
	}
});

it('같은 판에 원본이 없거나 원본 파일이 잘못되면 가공 항목도 받아들이지 않는다', () => {
	const result = readReferences([file(asset), file(taste), file({ ...site, title: ' ' })]);
	if (result.ok) throw new Error('잘못된 원본이 통과했다.');
	expect(result.issues.map(({ file, path }) => [file, path])).toEqual(expect.arrayContaining([
		['library/items/site-open.json', '/title'],
		['library/items/asset-icon.json', '/from'],
		['library/items/taste-open.json', '/from']
	]));
	expect(readReferences([file(taste)]).ok).toBe(false);
	expect(changeItem([file(asset), file(deck), vocabulary], deck.id, bytes({ favorite: false })).ok).toBe(false);
});

it('잘못된 계측값, 존재하지 않는 매체와 추가 칸은 오류 위치에 남는다', () => {
	const bad = {
		...deck,
		detail: { ...deck.detail, measurements: { type: [{ role: 'title', size: { value: -1, spread: -1, source: 'OCR' } }] } }
	};
	const result = readReferences([file(bad), vocabulary]);
	if (result.ok) throw new Error('잘못된 계측값이 통과했다.');
	expect(result.issues.map((problem) => problem.path)).toEqual(expect.arrayContaining(
		['value', 'spread', 'source'].map((field) => '/detail/measurements/type/0/size/' + field)
	));
	const missing = readReferences([file({ ...deck, media: [image] }), vocabulary]);
	if (missing.ok) throw new Error('빠진 매체가 통과했다.');
	expect(missing.issues.map((problem) => problem.path)).toEqual([
		'/detail/pdf', '/detail/extraction', '/detail/pages/0/overlay', '/detail/pages/1/overlay'
	]);
	expect(readReferences([file({ ...site, usedBy: ['theme-a'] })]).ok).toBe(false);
});

it('원래 경로와 바이트가 잘못되면 일부만 읽거나 편집하지 않는다', () => {
	const good = file(site);
	const target = bytes({ favorite: false });
	for (const path of ['../' + good.path, '/' + good.path, 'library/items/./site-open.json',
		'library/items/a/site-open.json', 'library/items/site-other.json', 'library/reasons.json/', 'library/sets/site-open.json']) {
		expect(readReferences([{ ...good, path }]).ok, path).toBe(false);
	}
	expect(readReferences([good, good]).ok).toBe(false);
	expect(readReferences([vocabulary, vocabulary]).ok).toBe(false);
	expect(changeItem(files, 'site-none', target).ok).toBe(false);
	expect(changeItem(files, 'site-../a', target).ok).toBe(false);
	const invalid = [
		new Uint8Array([0xff]), new TextEncoder().encode('{'),
		new TextEncoder().encode('{"marks":{"like":true,"l\\u0069ke":false}}'),
		bytes({ favorite: true, detail: {} }), bytes({ marks: { note: 'x'.repeat(65536) } })
	];
	for (const patch of invalid) expect(changeItem(files, site.id, patch).ok).toBe(false);
	const duplicate = new TextEncoder().encode(JSON.stringify(site).replace('"v":1', '"v":1,"v":1'));
	for (const bytes of [duplicate, ...invalid.slice(0, 2)]) {
		const original = bytes.slice();
		expect(changeItem([{ path: good.path, bytes }], site.id, target).ok).toBe(false);
		expect(bytes).toEqual(original);
	}
});

it('생성한 메모가 JSON 기호와 겹쳐도 왕복하고 임의의 잘린 바이트는 거절한다', () => {
	let seed = 9301;
	const chars = ['"', '\\', ':', '{', '한', '🌱', '\n', '/', '한글', '}', '\t', ' '];
	for (let round = 0; round < 80; round++) {
		const start = seed;
		let note = '';
		for (let i = 0; i <= round; i++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			note += chars[seed % chars.length];
		}
		const patch = bytes({ marks: { note } });
		const candidate = read(changeItem([file(site)], site.id, patch));
		expect(read(readReferences([candidate])).items, 'seed ' + start).toEqual([{ ...site, marks: { note } }]);
		expect(changeItem([file(site)], site.id, patch.slice(0, seed % patch.length)).ok, 'seed ' + start).toBe(false);
	}
});

it('까닭 파일과 항목이 함께 잘못되면 파일별로 고칠 칸을 한 번에 돌려준다', () => {
	const result = readReferences([
		{ path: vocabulary.path, bytes: bytes({ v: 2, like: [], dislike: [] }) },
		file({ ...site, rights: { note: ' ' } })
	]);
	if (result.ok) throw new Error('잘못된 파일이 통과했다.');
	expect(result.issues.map(({ file, path }) => [file, path])).toEqual(expect.arrayContaining([
		['library/reasons.json', '/v'], ['library/items/site-open.json', '/rights/note']
	]));
});
