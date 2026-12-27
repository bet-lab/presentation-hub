// 편집기의 「템플릿」은 허브의 기본 장면이다. 기본 장면을 더하거나 뺄 때 목록(scene-choice.client.ts)이 뒤처지지 않는지 본다.
import { expect, it } from 'vitest';
import { TEMPLATES } from '../../src/slices/deck-editing/scene-choice.client.ts';
import { HUB_SCENES } from '../helpers/build.ts';

it('템플릿 목록에 허브의 기본 장면(src/scenes/)이 빠짐없이 한 번씩 있다', () => {
	expect([...TEMPLATES].sort()).toEqual(HUB_SCENES);
});
