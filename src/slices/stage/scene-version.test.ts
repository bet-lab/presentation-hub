import { describe, expect, it } from 'vitest';
import { InvalidValue, SceneVersion } from './scene-input.values.ts';
import { compareSceneVersions } from './scene-version.decide.ts';
import { NewerVersion, OlderVersion, SameVersion } from './segment.model.ts';

// 구간을 만든 장면 판과 지금 장면의 판을 견준다.

const version = (raw: number): SceneVersion => {
	const parsed = SceneVersion.parse(raw);
	if (parsed instanceof InvalidValue) throw new Error(`판이 아니다: ${raw}`);
	return parsed;
};

describe('장면 판 비교', () => {
	it('구간의 판이 장면의 판과 같으면 SameVersion, 낮으면 OlderVersion, 높으면 NewerVersion 이다', () => {
		expect(compareSceneVersions(version(2), version(2))).toBeInstanceOf(SameVersion);
		expect(compareSceneVersions(version(1), version(3))).toBeInstanceOf(OlderVersion);
		expect(compareSceneVersions(version(4), version(3))).toBeInstanceOf(NewerVersion);
	});

	it('판은 1 이상의 정수다', () => {
		expect(SceneVersion.parse(1)).toBeInstanceOf(SceneVersion);
		for (const raw of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null]) {
			expect(SceneVersion.parse(raw)).toBeInstanceOf(InvalidValue);
		}
	});
});
