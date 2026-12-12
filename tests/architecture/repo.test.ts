import { expect, it } from 'vitest';
import { RULES } from './rules.ts';
import { loadRepo } from './source-files.ts';

// 실제 src/ 와 굽기에 넘기는 셸의 폴더를 읽는다. 셸이 아직 없으면 빈 폴더로 본다.
const files = loadRepo();

it('리포의 src/ 와 셸 폴더를 읽는다', () => {
	expect(files.some((file) => file.path.startsWith('src/'))).toBe(true);
});

it.each(Object.keys(RULES))('%s: 리포에 위반이 없다', (id) => {
	expect(RULES[id](files)).toEqual([]);
});
