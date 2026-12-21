import { describe, expect, it } from 'vitest';
import { ByteSize } from './byte-range.values.ts';
import { rankDerived, smallerImages } from './derived.decide.ts';
import { Derivative, ImageCandidate } from './derived.model.ts';
import { DerivedRole, InvalidDerived, PolicyVersion } from './derived.values.ts';
import { readRelationName, relationName } from './derived.wire.ts';

// 관계 파일의 이름(<역할>.v<정책의 판>.<파생본 sha256>.json)을 읽고 쓰는 법과, 한 역할에 파생본이 여럿일 때 쓸 차례.

const hexOf = (letter: string): string => letter.repeat(64);

/** 관계 파일 이름에서 읽은 것. 그 꼴이 아니면 던진다 */
const named = (name: string): Derivative => {
	const read = readRelationName(name);
	if (!(read instanceof Derivative)) throw new Error(`관계 파일 이름이 아니다: ${name}`);
	return read;
};

const partsOf = (one: Derivative): [role: string, version: number, hash: string] => [one.role.text, one.version.number, one.hash.hex];

describe('readRelationName', () => {
	it('역할, 정책의 판, 파생본의 해시를 읽고 같은 이름으로 다시 쓴다', () => {
		for (const [name, parts] of [
			[`play.v1.${hexOf('a')}.json`, ['play', 1, hexOf('a')]],
			[`poster.v12.${hexOf('0')}.json`, ['poster', 12, hexOf('0')]],
			[`webp-small.v3.${hexOf('f')}.json`, ['webp-small', 3, hexOf('f')]]
		] as const) {
			expect(partsOf(named(name)), name).toEqual(parts);
			expect(relationName(named(name))).toBe(name);
		}
	});

	it('그 꼴이 아닌 이름은 관계 파일이 아니다', () => {
		for (const name of [
			`play.v1.${hexOf('a')}`,
			`play.v1.${hexOf('a')}.json.123-abcd.tmp`,
			`play.1.${hexOf('a')}.json`,
			`play.v0.${hexOf('a')}.json`,
			`play.v01.${hexOf('a')}.json`,
			`play.v-1.${hexOf('a')}.json`,
			`play.v1.5.${hexOf('a')}.json`,
			`play.v1.${hexOf('a').slice(1)}.json`,
			`play.v1.${hexOf('A')}.json`,
			`Play.v1.${hexOf('a')}.json`,
			`.v1.${hexOf('a')}.json`,
			`play.v1..json`,
			'.DS_Store',
			''
		]) {
			expect(readRelationName(name), name).toBeInstanceOf(InvalidDerived);
		}
	});
});

describe('PolicyVersion', () => {
	it('1 이상의 정수만 받는다', () => {
		for (const number of [1, 2, 300]) {
			const version = PolicyVersion.of(number);
			expect(version instanceof PolicyVersion && version.number, String(number)).toBe(number);
		}
		for (const number of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(PolicyVersion.of(number), String(number)).toBeInstanceOf(InvalidDerived);
		}
	});
});

describe('rankDerived', () => {
	const all = [
		named(`play.v1.${hexOf('c')}.json`),
		named(`poster.v9.${hexOf('0')}.json`),
		named(`play.v2.${hexOf('f')}.json`),
		named(`play.v1.${hexOf('a')}.json`),
		named(`play.v2.${hexOf('b')}.json`),
		named(`play.v10.${hexOf('e')}.json`)
	];

	it('그 역할의 것만, 정책의 판이 큰 것부터, 판이 같으면 해시가 작은 것부터 늘어놓는다', () => {
		expect(rankDerived(all, DerivedRole.PLAY).map(relationName)).toEqual([
			`play.v10.${hexOf('e')}.json`,
			`play.v2.${hexOf('b')}.json`,
			`play.v2.${hexOf('f')}.json`,
			`play.v1.${hexOf('a')}.json`,
			`play.v1.${hexOf('c')}.json`
		]);
		expect(rankDerived(all, DerivedRole.POSTER).map(relationName)).toEqual([`poster.v9.${hexOf('0')}.json`]);
	});

	it('그 역할의 파생본이 없으면 빈 목록이고, 넘긴 목록은 바꾸지 않는다', () => {
		const before = all.map(relationName);
		expect(rankDerived(all.filter((one) => one.role.equals(DerivedRole.PLAY)), DerivedRole.POSTER)).toEqual([]);
		expect(rankDerived([], DerivedRole.PLAY)).toEqual([]);
		expect(all.map(relationName)).toEqual(before);
	});
});


/** 세 형식에 구별되는 해시와 바이트 수를 준다 */
const candidate = (letter: string, bytes: number): ImageCandidate => {
	const size = ByteSize.parse(bytes);
	if (!(size instanceof ByteSize)) throw new Error('바이트 수가 틀렸다');
	return new ImageCandidate(named(`webp.v1.${hexOf(letter)}.json`).hash, size);
};

it('크기의 모든 대소·동률 조합에서 가장 작은 그림을 고르고, 동률은 원본, WebP, AVIF 차례다', () => {
	for (const a of [1, 2, 3]) for (const b of [1, 2, 3]) for (const c of [1, 2, 3]) {
		const original = candidate('a', a);
		const webp = candidate('b', b);
		const avif = candidate('c', c);
		const sizes = [a, b, c];
		const minimum = Math.min(...sizes);
		const ranked = smallerImages(original, webp, avif);
		expect(ranked[0] ?? original).toBe([original, webp, avif][sizes.indexOf(minimum)]);
		expect(ranked).toHaveLength(Number(b < a) + Number(c < a));
		expect(smallerImages(original, null, null)).toEqual([]);
	}
});
