/** 전송은 판 전체를 검증하고 복원은 등록을 마친 참고 매체만 골라야 한다. */
import { describe, expect, it } from 'vitest';
import { contentTransferPlan, mediaTransferPlan, registeredObjects, type MediaFileJson } from './transfer-plan.server.ts';

const file = (path: string, text: string): MediaFileJson => ({ path, bytes: new TextEncoder().encode(text), mode: '100644' });
const hash = (name: string): string => name.repeat(64);
const meta = (name: string, type: string, size = 10) => file(
	`media/meta/${name.repeat(2)}/${hash(name)}.json`,
	JSON.stringify({ sha256: hash(name), size, type }, null, '\t') + '\n'
);
const link = (from: string, key: string, to: string) => file(`media/derived/${hash(from)}/${key}.${hash(to)}.json`, '{}\n');

describe('고정한 커밋의 매체 전송 목록', () => {
	const video = meta('a', 'video/mp4');
	const poster = meta('b', 'image/jpeg');
	const posterLink = link('a', 'poster.v1', 'b');

	it('따로 등록한 원본과 가리킨 원본을 구분한다. 여러 판, 같은 판의 두 해시, 두 원본이 공유한 포스터를 놓치지 않는다', () => {
		const files = [
			posterLink, video, meta('c', 'video/quicktime'), link('c', 'poster.v1', 'b'), poster,
			meta('d', 'video/mp4'), meta('e', 'video/mp4'), meta('f', 'video/mp4', 2 ** 33),
			link('a', 'play.v2', 'f'), link('a', 'play.v1', 'd'), link('a', 'play.v2', 'e'),
			meta('1', 'application/pdf'), meta('2', 'application/json'),
			meta('3', 'image/png'), meta('4', 'image/webp'), meta('5', 'image/avif'),
			link('3', 'webp.v1', '4'), link('3', 'avif.v1', '5')
		];
		const all = mediaTransferPlan(files);
		expect(all).toHaveLength(11);
		expect(all.at(-1)).toEqual({ sha256: hash('f'), type: 'video/mp4', size: 2 ** 33 });
		expect(all[0]).toEqual({ sha256: hash('1'), type: 'application/pdf', size: 10 });
		expect(mediaTransferPlan(files, [])).toEqual([]);
		expect(mediaTransferPlan(files, [hash('3')]).map((v) => v.sha256)).toEqual(['3', '4', '5'].map(hash));
		expect(mediaTransferPlan(files, [hash('c'), hash('a'), hash('c')]).map((v) => v.sha256)).toEqual(
			['a', 'b', 'c', 'd', 'e', 'f'].map(hash)
		);
		expect(mediaTransferPlan(files, [hash('c')]).map((v) => v.sha256)).toEqual(['b', 'c'].map(hash));
		expect(() => mediaTransferPlan(files, [hash('0')])).toThrow(hash('0'));
	});

	it('등록하지 않은 참고와 미완성 관계가 섞여도 유효한 원본과 모든 판의 파생본은 순서에 관계없이 검사한다', () => {
		const example = file(video.path, JSON.stringify({ sha256: hash('a'), size: 10, type: 'video/mp4', source: '공개 영상' }));
		const files = [
			example, poster, posterLink, meta('c', 'image/jpeg'), link('a', 'poster.v2', 'c'),
			meta('d', 'image/png'), link('a', 'poster.v3', 'd'), link('a', 'poster.v4', 'e'), file('media/meta/tmp', '미완성')
		];
		for (let offset = 0; offset < files.length; offset++) {
			const order = [...files.slice(offset), ...files.slice(0, offset)];
			const result = registeredObjects(order, [hash('a'), hash('f'), hash('a')]);
			if ('invalid' in result) throw new Error(result.invalid);
			expect(result.map(({ sha256 }) => sha256), String(offset)).toEqual(['a', 'b', 'c'].map(hash));
			expect(() => mediaTransferPlan(order)).toThrow();
		}
	});

	it('참고가 쓰는 원본이나 파생본에 이미 있는 잘못된 메타는 복원과 전송 모두 거절한다', () => {
		for (const original of [video, poster]) {
			const raw = new TextDecoder().decode(original.bytes);
			for (const invalid of [
				file(original.path, '{"note":"기록",' + raw.slice(1)), file(original.path, '{"size":10,' + raw.slice(1)),
				file(original.path, '{"source":" ",' + raw.slice(1)), { ...original, mode: '100755' },
				{ ...original, bytes: new Uint8Array([255]) }
			]) {
				const files = [video, poster, posterLink].map((entry) => entry === original ? invalid : entry);
				expect(registeredObjects(files, [hash('a')])).toEqual({ invalid: hash(original === video ? 'a' : 'b') });
				expect(() => mediaTransferPlan(files)).toThrow();
			}
		}
	});

	it('커밋이 바이트까지 담은 매체는 나르지 않되 참조는 확인하고, 크기가 메타와 다른 파일은 담은 것으로 보지 않는다', () => {
		const files = [video, poster, posterLink, meta('c', 'image/png')];
		const library = { ok: true, mediaUses: [], value: { hashes: [] } } as const;
		const plan = (carried: Map<string, number>, used = [hash('a')]) =>
			contentTransferPlan(files, library, used, carried).map(({ sha256 }) => sha256);
		expect(plan(new Map([[hash('a'), 10], [hash('b'), 10]]))).toEqual([hash('c')]);
		expect(plan(new Map([[hash('a'), 11], [hash('d'), 10]]))).toEqual(['a', 'b', 'c'].map(hash));
		expect(() => plan(new Map([[hash('d'), 10]]), [hash('d')])).toThrow(hash('d'));
	});

	it('문서 메타에서 상한을 넘은 크기, 출처와 파생본 역할을 허용하지 않는다', () => {
		for (const mime of ['application/pdf', 'application/json']) {
			const doc = meta('1', mime, 64 * 1024 * 1024);
			expect(mediaTransferPlan([doc])).toEqual([{ sha256: hash('1'), size: 64 * 1024 * 1024, type: mime }]);
			const source = file(doc.path, JSON.stringify({ sha256: hash('1'), size: 10, type: mime, source: 'name' }));
			for (const files of [
				[meta('1', mime, 64 * 1024 * 1024 + 1)], [source],
				[doc, meta('2', 'image/webp'), link('1', 'webp.v1', '2')],
				[doc, video, link('a', 'play.v1', '1')]
			]) expect(() => mediaTransferPlan(files)).toThrow();
		}
	});

	it('예제의 출처는 받을 수 있다. 이름과 시각, 중복 키, 크기 오류, 잘못된 문자와 경로는 거절한다', () => {
		const example = { sha256: hash('a'), size: 10, type: 'video/mp4', source: '직접 만든 영상' };
		expect(mediaTransferPlan([file(video.path, JSON.stringify(example))])).toEqual(mediaTransferPlan([video]));
		for (const invalid of [
			file(video.path, JSON.stringify({ ...example, name: 'movie.mp4' })),
			file(video.path, JSON.stringify({ ...example, at: 0 })),
			file(video.path, JSON.stringify({ ...example, sha256: hash('b') })),
			file(video.path, '{"size":20,' + JSON.stringify(example).slice(1)),
			file(video.path, '{}'), meta('a', 'video/mp4', -1), meta('a', 'video/mp4', 1.5),
			meta('a', 'video/mp4', Number.MAX_SAFE_INTEGER + 1), meta('a', 'video/mp4;'),
			{ ...video, bytes: new Uint8Array([255]) }, { ...video, path: video.path.replace('/aa/', '/bb/') },
			{ ...video, path: '../' + video.path }, { ...video, mode: '120000' }, { ...video, mode: '100755' }
		]) expect(() => mediaTransferPlan([invalid])).toThrow();
	});

	it('매체 폴더 바로 아래의 .DS_Store와 .gitkeep은 기록으로 읽지 않는다. 아래 폴더나 다른 이름은 거절한다', () => {
		const names = ['.DS_Store', '.gitkeep'];
		const under = (folder: string) => names.map((name) => file(folder + name, ''));
		const extras = [...under('media/meta/'), ...under('media/derived/')];
		expect(mediaTransferPlan([...extras, video, poster, posterLink])).toEqual(mediaTransferPlan([video, poster, posterLink]));
		for (const invalid of [
			...under('media/'), ...under('media/meta/aa/'), ...under(`media/derived/${hash('a')}/`), file('media/meta/.other', ''),
			{ ...extras[0], mode: '120000' }
		]) expect(() => mediaTransferPlan([video, invalid]), invalid.path).toThrow();
		expect(() => mediaTransferPlan([extras[0], extras[0]])).toThrow();
	});

	it('중복·누락·알 수 없는 역할·형식이 다른 역할·잘못된 정책 판과 관계 내용을 거절한다', () => {
		for (const invalid of [
			[video, video], [video, posterLink], [poster, posterLink], [video, poster, posterLink, posterLink],
			[video, poster, file(posterLink.path, '{}')], [video, poster, { ...posterLink, mode: '120000' }],
			[video, poster, link('b', 'play.v1', 'a')], [video, poster, link('a', 'poster.v2', 'a')],
			...['play.v1', 'webp.v1', 'other.v1', 'poster.v0', 'poster.v01', 'poster.v-1', 'poster.v1000000000'].map(
				(key) => [video, poster, link('a', key, 'b')]
			)
		]) expect(() => mediaTransferPlan(invalid)).toThrow();
	});
});
