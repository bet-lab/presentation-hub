/** 같은 기기라도 파일 위치와 원래 이름은 신뢰하지 않는다. 각 경계값과 목록의 직렬화 형태를 검사한다. */
import { expect, it } from 'vitest';
import { matchesMediaMeta, matchingVisualText } from './media-meta.server.ts';
import { readMediaPlan, readMediaRecord } from './experiment-media.wire.ts';

const hash = 'a'.repeat(64);
const item = { name: '한 장.png', ref: 'media:' + hash, type: 'image/png', size: 7 };
const file = { path: 'media/meta/aa/' + hash + '.json', text: '{}\n' };
const plan = { added: [item], files: [file] };
const raw = JSON.stringify(plan);

it('원본 경로와 제어문자·중복 키·중복 파일·잘린 파일·1 MiB가 넘는 입력을 거절한다', () => {
	for (const name of ['', '.', '..', '../a', '/absolute', 'a\\b', 'a\0x', 'a\t', 'a\n', '\x1b[1m']) {
		expect(readMediaPlan(JSON.stringify({ ...plan, added: [{ ...item, name }] }))).toBeNull();
	}
	for (const invalid of [
		raw.replace('{"added"', '{"added":[],"added"'), raw.slice(0, -1), raw + ' ',
		JSON.stringify({ ...plan, files: [file, file] }), JSON.stringify({ ...plan, extra: true }),
		JSON.stringify({ ...plan, added: [{ ...item, name: '가'.repeat(360_000) }] })
	]) expect(readMediaPlan(invalid)).toBeNull();
});

it('내용 뿌리와 관리 폴더를 가리키는 임의의 이름 조각이 끼어들면 파일을 열지 않는다', () => {
	for (const path of [file.path, 'media/derived/' + hash + '/poster.v123.' + hash + '.json']) {
		const withPath = (value: string) => JSON.stringify({ ...plan, files: [{ ...file, path: value }] });
		expect(readMediaPlan(withPath(path))?.files[0].path).toBe(path);
		for (const segment of ['../', '/', '\\', '.git/', '.hub/', '\u0000', '%2f', 'Ｘ']) {
			for (let i = 0; i <= path.length; i++) {
				const invalid = path.slice(0, i) + segment + path.slice(i);
				expect(readMediaPlan(withPath(invalid)), invalid).toBeNull();
			}
		}
	}
});

it('진행 기록에 커밋이 있으면 확정한 원문 목록도 있어야 한다', () => {
	const record = { identity: '1:1', ref: 'refs/heads/demo', token: 'c'.repeat(32), base: hash, plan, next: 'b'.repeat(64) };
	expect(readMediaRecord(JSON.stringify(record))).toEqual(record);
	for (const invalid of [{ ...record, plan: null }, { ...record, token: '' }, { ...record, base: 'HEAD' }]) {
		expect(readMediaRecord(JSON.stringify(invalid))).toBeNull();
	}
});

it('메타의 순서·공백에 관계없이 필수값과 명시한 출처를 대조하고 추가·중복 키는 거절한다', () => {
	const values = { sha256: hash, size: 7, type: 'image/png' };
	const source = '제작자 "가": 그림';
	const measured = JSON.stringify(values);
	const supplied = JSON.stringify({ ...values, source });
	const fields = Object.entries({ ...values, source });
	for (let i = 0; i < fields.length; i++) {
		const prior = Object.fromEntries([...fields.slice(i), ...fields.slice(0, i)]);
		const text = JSON.stringify(prior, null, i) + '\r\n';
		expect(matchesMediaMeta(text, measured), text).toBe(true);
		expect(matchesMediaMeta(text, supplied), text).toBe(true);
		for (const change of [{ sha256: 'b'.repeat(64) }, { size: 8 }, { type: 'image/jpeg' }, { source: '다른 제작자' }]) {
			expect(matchesMediaMeta(JSON.stringify({ ...prior, ...change }), supplied), JSON.stringify(change)).toBe(false);
		}
	}
	for (const bad of [JSON.stringify({ ...values, note: { memo: '가:나' } }), JSON.stringify({ ...values, source: ' ' }),
		'{"sour\\u0063e":"다른 출처",' + supplied.slice(1), '{', '{"size":6,' + measured.slice(1), '{"note":{"k":0,"k":1},' + measured.slice(1),
		JSON.stringify({ ...values, sha256: undefined }), JSON.stringify({ ...values, source: null })]) {
		expect(matchesMediaMeta(bad, measured), bad).toBe(false);
	}
	expect(matchesMediaMeta(measured, supplied)).toBe(false);
	expect(matchesMediaMeta(measured, JSON.stringify({ ...values, extra: 1 }))).toBe(false);
	const bytes = Buffer.from(supplied);
	expect(matchingVisualText({ path: file.path, text: measured }, bytes)).toBe(supplied);
	expect(matchingVisualText({ path: 'media/derived/x', text: measured }, bytes)).toBeNull();
	bytes[bytes.indexOf('제')] = 255;
	expect(matchingVisualText({ path: file.path, text: measured }, bytes)).toBeNull();
	const pdf = JSON.stringify({ ...values, type: 'application/pdf' });
	expect(matchesMediaMeta(pdf, pdf)).toBe(false);
});
