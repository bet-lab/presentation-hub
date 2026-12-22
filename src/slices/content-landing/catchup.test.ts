/** 복구 기록은 서버 버전·브랜치·객체 형식과 전체 경로 집합을 보존해야 한다. */
import { expect, it } from 'vitest';
import { decodeCatchup, type CatchupRecord } from './catchup.wire.ts';

/** 경로의 탭·개행·조합 문자가 주어진 순서대로 남아야 한다. */
function example(name: string, width: number): CatchupRecord {
	const ours = '1'.repeat(width);
	const theirs = '2'.repeat(width);
	const file = { path: name, base: null, ours: null, theirs: { mode: '100755', oid: 'a'.repeat(width) } } as const;
	return {
		version: 1, ref: 'refs/heads/trial', ours, theirs, changes: [],
		items: [{ path: name, kind: 'delete', files: [file], resolved: null }], step: 'edit'
	};
}

it.each(['sha1', 'sha256'])('%s 한글과 특수 문자가 든 경로는 왕복하고 위험한 경로와 줄어든 이름은 거절한다', (format) => {
	const width = format === 'sha1' ? 40 : 64;
	let state = 0xcafe;
	const alphabet = ['a', '한', '한', ' ', '💡', '\n', '\t', '"', ':', '-'];
	for (let i = 0; i < 64; i++) {
		const path = 'folder/p' + Array.from({ length: 8 }, () => {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			return alphabet[state % alphabet.length];
		}).join('');
		const item = example(path, width);
		const decode = (data: unknown) => decodeCatchup(JSON.stringify(data), format, item.ref);
		expect(decode(item), 'seed 0xcafe, ' + i).toEqual(item);
		expect(decode(example(path + '/../escape', width))).toBeNull();
		expect(decode({ ...item, ours: item.ours.slice(0, i % width) })).toBeNull();
		expect(decode(example('.Git/' + path, width))).toBeNull();
	}
});

it('미해결 상태를 지우거나 확정한 이름과 다른 파일을 바꿀 수 있는 기록은 복구하지 않는다', () => {
	const item = example('doc', 40);
	const decode = (data: unknown) => decodeCatchup(JSON.stringify(data), 'sha1', item.ref);
	expect(decode({ ...item, ref: 'refs/heads/main' })).toBeNull();
	expect(decode({ ...item, step: { commit: '3'.repeat(40) } })).toBeNull();
	expect(decode({ ...item, step: { abort: [] } })).toBeNull();
	expect(decode({ ...item, step: { abort: [], left: ['other'] } })).toBeNull();
	expect(decode({ ...item, step: { abort: [{ path: 'doc', entry: null }], left: ['doc'] } })).toBeNull();
	expect(decode({ ...item, step: { abort: [], left: ['doc'] } })).not.toBeNull();
	expect(decode({ ...item, items: [...item.items, ...item.items] })).toBeNull();
	expect(decode({ ...item, items: [{ ...item.items[0], resolved: [{ path: 'other', entry: null }] }] })).toBeNull();
	expect(decode({ ...item, step: 'unknown' })).toBeNull();
	expect(decode({ ...item, version: 2 })).toBeNull();
	expect(decodeCatchup('{"version":1,' + JSON.stringify(item).slice(1), 'sha1', item.ref)).toBeNull();
});
