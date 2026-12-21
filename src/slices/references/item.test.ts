/** 원본, 조각과 판정의 제약을 디스크나 허브 없이 확인한다. */
import { describe, expect, it } from 'vitest';
import {
	editLibraryItem, itemPath, itemPieces, readLibraryItem, readReasons, type ReasonsJson, type ReferenceResult
} from './catalog.client.ts';
import { Disliked, Liked, Undecided } from './item.model.ts';
import { ItemId, PieceId, ReasonWord } from './item.values.ts';
import { nextReasons } from './marks.decide.ts';

const image = 'media:' + 'c'.repeat(64);
const reasons: ReasonsJson = { v: 1, like: ['또렷함', '여백'], dislike: ['혼잡함'] };
const original = {
	v: 1, id: 'site-a', kind: 'site', title: '기록', url: 'https://example.org/a',
	collected: { at: '2024-02-29T13:10:11+09:00', how: '직접 제작' }, tags: ['기록'],
	media: [image], rights: { note: '직접 제작', license: 'CC0' }, notes: '수집 메모',
	detail: { captures: [image], colors: ['#123456'], fonts: ['Sans'] }
};
const site = 'library/items/site-a.json';

/** 예기치 않은 성공도 실패로 잡고 JSON 포인터를 독립적으로 비교한다. */
function paths(result: ReferenceResult<unknown>): string[] {
	if (result.ok) throw new Error('거부되어야 할 값을 받았다.');
	return result.issues.map((problem) => problem.path);
}

/** 예기치 않은 실패는 진단과 함께 드러낸다. */
function accepted<T>(result: ReferenceResult<T>): T {
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

describe('파일에서 읽는 값', () => {
	it('이름은 변형하거나 경로로 풀지 않고 한 가지 표기만 받는다', () => {
		expect(itemPath('asset-6-c')).toBe('library/items/asset-6-c.json');
		for (const id of ['site-', 'Site-a', 'other-a', 'site--a', 'site-../a', 'site-a/b', 'deck-a.json', 'site-a\n']) {
			expect(ItemId.parse(id)).toBeNull();
			expect(itemPath(id)).toBeNull();
		}
		expect(PieceId.parse('a-b')?.text).toBe('a-b');
		for (const piece of ['', 'a--b', '/b', 'a B', 'a%2fb']) expect(PieceId.parse(piece)).toBeNull();
		expect(ReasonWord.parse('  ')).toBeNull();
		expect(ReasonWord.parse(' 낱말')).toBeNull();
	});

	it('까닭은 파일과 판, 양쪽의 낱말 목록을 함께 확인한다', () => {
		const file = 'library/reasons.json';
		expect(accepted(readReasons(file, reasons))).toEqual(reasons);
		expect(paths(readReasons('reasons.json', { v: 2, like: ['a', 'a'], dislike: [' '] })))
			.toEqual(expect.arrayContaining(['', '/v', '/like', '/dislike/0']));
		expect(paths(readReasons(file, { ...reasons, new: true }))).toEqual(['/new']);
		expect(paths(readReasons(file, { v: 1, like: [] }))).toEqual(['/dislike']);
	});

	it('서로 다른 칸의 오류를 모으고 이름의 /와 ~를 JSON 포인터에서 인용한다', () => {
		const bad = { ...original, v: 3, title: '  ', media: ['media:abcd'], rights: {}, 'a~/b': 'x' };
		expect(paths(readLibraryItem(site, bad, reasons, []))).toEqual(
			expect.arrayContaining(['/v', '/title', '/media/0', '/rights/note', '/a~0~1b'])
		);
	});

	it.each([
		[{ id: 'site-b' }, '/id'],
		[{ id: 'deck-a' }, '/id'],
		[{ kind: 'book' }, '/kind'],
		[{ from: 'site-a' }, '/from'],
		[{ tags: ['a', 'a'] }, '/tags'],
		[{ url: '글' }, '/url'],
		[{ url: 'file:///example' }, '/url'],
		[{ url: 'https://name@example.org' }, '/url'],
		[{ collected: { at: '2025-02-29T00:00:00Z', how: '수집' } }, '/collected/at'],
		[{ collected: { at: '2025-02-01T00:00:00', how: '' } }, '/collected/how'],
		[{ media: ['media:' + 'A'.repeat(64)] }, '/media/0'],
		[{ media: [] }, '/detail/captures/0'],
		[{ detail: { pages: [] } }, '/detail/pages'],
		[{ detail: { colors: ['red'] } }, '/detail/colors/0'],
		[{ rights: { note: ' ' } }, '/rights/note'],
		[{ marks: { like: false, reasons: ['여백'] } }, '/marks/reasons/0'],
		[{ marks: { like: null, reasons: ['혼잡함'] } }, '/marks/reasons/0'],
		[{ marks: { like: true, reasons: ['여백', '여백'] } }, '/marks/reasons'],
		[{ marks: [] }, '/marks']
	] as const)('잘못된 값 %j을 해당 위치로 돌려준다', (fields, path) => {
		expect(paths(readLibraryItem(site, { ...original, ...fields }, reasons, []))).toContain(path);
	});

	it('캔버스는 실제 원본, 맞는 폴더와 서로 다른 template 이름을 가져야 한다', () => {
		const file = 'library/items/taste-page.json';
		const detail = { folder: 'library/taste/page', pieces: ['title', 'body-2'] };
		const canvas = { ...original, id: 'taste-page', kind: 'taste', from: original.id, detail };
		const originals = [original.id];
		expect(itemPieces(accepted(readLibraryItem(file, canvas, reasons, originals)))).toEqual(detail.pieces);
		for (const from of [undefined, 'site-none', 'asset-a', 'taste-page', 'taste-b']) {
			expect(paths(readLibraryItem(file, { ...canvas, from }, reasons, [...originals, 'asset-a', 'taste-page', 'taste-b'])))
				.toContain('/from');
		}
		for (const fields of [{ folder: '../page' }, { folder: 'library/taste/other' }, { pieces: [] },
			{ pieces: ['a', 'a'] }, { pieces: ['Body'] }, { pieces: ['x/y'] }]) {
			expect(readLibraryItem(file, { ...canvas, detail: { ...detail, ...fields } }, reasons, originals).ok).toBe(false);
		}
	});

	it('효과는 시작보다 늦게 끝나고 애셋 값은 해당 종류에 맞아야 한다', () => {
		const effect = { ...original, kind: 'effect', id: 'effect-a', detail: { clip: { from: 4, to: 4 } } };
		expect(paths(readLibraryItem('library/items/effect-a.json', effect, reasons, []))).toContain('/detail/clip/to');
		const asset = { ...original, kind: 'asset', id: 'asset-a', from: original.id };
		for (const [kind, value, wrong] of [
			['image', image, 'image.png'], ['video', image, 'media:x'], ['svg', image, '<svg/>'],
			['palette', ['#aa22bb'], ['#xx']], ['scale', [14, 20], [0, 2]], ['font', 'Sans', []]
		]) {
			const file = 'library/items/asset-a.json';
			const raw = { ...asset, detail: { kind, value } };
			expect(accepted(readLibraryItem(file, raw, reasons, [original.id]))).toEqual(raw);
			expect(readLibraryItem(file, { ...asset, detail: { kind, value: wrong } }, reasons, [original.id]).ok).toBe(false);
		}
	});
});

describe('판정 편집', () => {
	it('첫 판정의 까닭은 받고 좋아요를 싫어요로 바꾸거나 지우면 비운다', () => {
		const word = ReasonWord.parse('간결함');
		if (word === null) throw new Error('간결함은 까닭이다.');
		const words = [word];
		expect(nextReasons(new Undecided(), new Liked(), undefined, words)).toEqual(words);
		expect(nextReasons(new Liked(), new Liked(), words, undefined)).toEqual(words);
		expect(nextReasons(new Liked(), new Disliked(), words, words)).toEqual([]);
		expect(nextReasons(new Disliked(), new Liked(), words, undefined)).toEqual([]);
		expect(nextReasons(new Liked(), new Undecided(), words, undefined)).toEqual([]);
	});

	it('즐겨찾기와 판정 메모는 서로와 수집 노트를 덮어쓰지 않는다', () => {
		const marks = { like: false, reasons: ['혼잡함'], note: '제목 줄이기' };
		const first = accepted(editLibraryItem(site, original, { marks }, reasons, []));
		expect(first).toEqual({ ...original, marks });
		const second = accepted(editLibraryItem(site, first, { favorite: false }, reasons, []));
		expect(second).toEqual({ ...first, favorite: false });
		const third = accepted(editLibraryItem(site, second, { marks: { note: '' } }, reasons, []));
		expect(third).toEqual({ ...second, marks: { ...marks, note: '' } });
		const fourth = accepted(editLibraryItem(site, third, { marks: { like: null } }, reasons, []));
		expect(fourth).toEqual({ ...second, marks: { like: null, reasons: [], note: '' } });
		expect(first.marks?.note).toBe('제목 줄이기');
	});

	it('편집 권한 밖의 칸이나 잘못된 판정은 원문을 건드리지 않고 거절한다', () => {
		const before = JSON.stringify(original);
		for (const patch of [
			{}, [], null, { marks: {} }, { marks: { note: null } }, { favorite: 1 },
			{ favorite: true, notes: '덮기' }, { title: '제목' }, { id: 'site-a' }, { marks: { favorite: true } },
			{ marks: { like: true, reasons: ['혼잡함'] } }, { marks: { reasons: ['여백'] } }, { marks: { note: undefined } }
		]) {
			expect(editLibraryItem(site, original, patch, reasons, [])).toMatchObject({ ok: false });
		}
		expect(JSON.stringify(original)).toBe(before);
		expect(editLibraryItem(site, { ...original, v: 2 }, { favorite: true }, reasons, []).ok).toBe(false);
	});
});

it('판정 반전 때도 어느 쪽 목록에도 없는 까닭을 보낸 요청은 거절한다', () => {
	const marked = { ...original, marks: { like: true, reasons: ['여백'] } };
	const patch = { marks: { like: false, reasons: ['미등록'] } };
	expect(paths(editLibraryItem(site, marked, patch, reasons, []))).toContain('/marks/reasons/0');
	expect(marked.marks.reasons).toEqual(['여백']);
});
