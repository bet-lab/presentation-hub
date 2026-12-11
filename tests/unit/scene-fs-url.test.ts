import { expect, it } from 'vitest';
import { fsUrl } from '../../vite/scenes/plugin.ts';

// 장면을 다시 부를 때(?t=) 쓰는 /@fs 주소. 경로의 # 와 ? 가 주소의 조각이나 질의로 읽히면 다른 파일을 부른다.
it.each([
	['/c/scenes/card/Scene.svelte', '/@fs/c/scenes/card/Scene.svelte'],
	['/c d/scenes/card/Scene.svelte', '/@fs/c%20d/scenes/card/Scene.svelte'],
	['/c#d/scenes/card/Scene.svelte', '/@fs/c%23d/scenes/card/Scene.svelte'],
	['/c?d/scenes/card/Scene.svelte', '/@fs/c%3Fd/scenes/card/Scene.svelte'],
	['/내용/scenes/card/Scene.svelte', `/@fs/${encodeURIComponent('내용')}/scenes/card/Scene.svelte`]
])('fsUrl(%s) is %s', (file, url) => {
	expect(fsUrl(file)).toBe(url);
	const parsed = new URL(`${url}?t=1`, 'http://x');
	expect(decodeURIComponent(parsed.pathname)).toBe(`/@fs${file}`);
	expect(parsed.search).toBe('?t=1');
	expect(parsed.hash).toBe('');
});
