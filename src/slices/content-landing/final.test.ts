/** 최종본의 이름과 경로, 기록을 읽는 규칙은 저장소 없이 확인한다. */
import { describe, expect, it } from 'vitest';
import { downloadName } from './final-serve.server.ts';
import { coverFile, coverType, finalName, finalPath, formatFinalRecord, isFinalId, keepInput, readFinalRecord } from './final.wire.ts';

const id = '2026-12-28-1a2b3c4d';
const record = {
	v: 1, id, name: '봄 학회 발표', made: '2026-12-28T05:12:33.000Z', deck: { id: 'talk', title: '덱 제목' }, commit: 'a'.repeat(40),
	html: { sha256: 'b'.repeat(64), size: 1234567 }, slides: 26, stops: 60
};

describe('이름', () => {
	it.each([
		['봄 학회', '봄 학회'], ['  앞뒤 빈칸  ', '앞뒤 빈칸'], ['봄'.normalize('NFD'), '봄'], ['가'.repeat(60), '가'.repeat(60)],
		['🎤'.repeat(60), '🎤'.repeat(60)]
	])('%j 은 %j 로 받는다', (raw, name) => {
		expect(finalName(raw)).toBe(name);
	});

	it.each([
		'', '   ', '\u200b', '두\n줄', '탭\t하나', '줄\u2028나눔', '문단\u2029나눔', '가'.repeat(61), '🎤'.repeat(61), '짝 없는 \ud83c'
	])('%j 은 받지 않는다', (raw) => {
		expect(finalName(raw)).toBeNull();
	});

	it.each([
		['봄 학회', '봄 학회.html'], ['3/4분기: "정리"', '3-4분기- -정리-.html'], ['..\\..\\hub', '-.-..-hub.html'],
		['뒤집은 \u202egnp', '뒤집은 -gnp.html'], ['.숨김', '-숨김.html']
	])('%j 은 %j 로 내려받는다', (name, file) => {
		expect(downloadName(name)).toBe(file);
	});
});

describe('파일', () => {
	it('허브가 만드는 파일만 최종본의 파일로 읽는다', () => {
		for (const file of ['final.json', 'deck.html', 'deck.json', 'cover.png', 'cover.webp', 'cover.jpg', 'cover.avif']) {
			expect(finalPath('finals/' + id + '/' + file)).toEqual({ id, file });
		}
		for (const path of [
			'finals/' + id, 'finals/' + id + '/', 'finals/' + id + '/notes.md', 'finals/' + id + '/cover.svg', 'finals/' + id + '/a/deck.json',
			'finals/talk/deck.json', 'finals/' + id.toUpperCase() + '/deck.json', 'decks/' + id + '/deck.json', id + '/deck.json'
		]) expect(finalPath(path), path).toBeNull();
		expect(['2026-12-28-1a2b3c4', '2026-12-28-1a2b3c4d5', '2026-12-28-1A2B3C4D', '..'].filter(isFinalId)).toEqual([]);
	});

	it('그림은 종류로 이름을 정하고 이름에서 같은 종류를 읽는다', () => {
		for (const type of ['image/png', 'image/webp', 'image/jpeg', 'image/avif']) expect(coverType(coverFile(type) ?? '')).toBe(type);
		for (const type of ['image/svg+xml', 'text/html', '', null]) expect(coverFile(type)).toBeNull();
	});
});

describe('기록', () => {
	it('탭과 끝 줄바꿈으로 적고, 모르는 칸까지 그대로 읽는다', () => {
		const text = formatFinalRecord({ ...record, place: '서울' });
		expect(text).toBe(JSON.stringify({ ...record, place: '서울' }, null, '\t') + '\n');
		expect(readFinalRecord(JSON.parse(text), id)).toEqual({ ok: true, record, raw: { ...record, place: '서울' } });
	});

	it.each<[string, unknown, string]>([
		['객체가 아니다', 3, 'JSON 객체'], ['비었다', null, 'JSON 객체'], ['새로운 판이다', { ...record, v: 2 }, '새로운 버전'],
		['판이 없다', { ...record, v: undefined }, ': v'], ['이름이 비었다', { ...record, name: '' }, ': name'], ['날짜가 아니다', { ...record, made: '어제' }, ': made'],
		['해시가 짧다', { ...record, html: { ...record.html, sha256: 'b' } }, ': html.sha256'],
		['크기가 음수다', { ...record, html: { ...record.html, size: -1 } }, ': html.size'],
		['커밋이 줄인 이름이다', { ...record, commit: 'abc1234' }, ': commit'],
		['다른 폴더의 기록이다', { ...record, id: '2026-12-28-00000000' }, 'id 가 폴더의 이름과']
	])('%s', (_, raw, reason) => {
		expect(readFinalRecord(raw, id)).toEqual({ ok: false, message: expect.stringContaining(reason) });
	});

	it('보관 요청은 정한 칸만 받는다', () => {
		const input = { deck: 'talk', etag: '"' + 'a'.repeat(64) + '"', name: '봄 학회' };
		expect(keepInput(input)).toEqual(input);
		const seen = { ...input, anyway: 'b'.repeat(64) };
		expect(keepInput(seen)).toEqual(seen);
		for (const raw of [null, [], '글', { ...input, etag: 'W/"1"' }, { ...input, name: 1 }, { ...input, anyway: true }, { ...input, anyway: 'yes' }, { ...input, anyway: 'B'.repeat(64) }, { ...input, more: 1 }, { deck: 'talk' }]) {
			expect(keepInput(raw), JSON.stringify(raw)).toBeNull();
		}
	});
});
