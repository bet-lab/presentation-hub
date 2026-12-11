import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as pub from '@presentation-hub/scene-kit';
import * as internal from '#lib/scene-kit/index.ts';

const hubRoot = fileURLToPath(new URL('../../', import.meta.url));

describe('scene-kit 공개 이름', () => {
	it('the public name resolves to the scene-kit file', () => {
		const a = realpathSync(fileURLToPath(import.meta.resolve('@presentation-hub/scene-kit')));
		expect(a).toBe(realpathSync(join(hubRoot, 'src/lib/scene-kit/index.ts')));
	});
	it('the public name and #lib give the same module instance', () => {
		expect(pub.defineScene).toBe(internal.defineScene);
		expect(pub.useMedia).toBe(internal.useMedia);
	});
});
