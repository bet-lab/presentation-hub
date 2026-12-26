import { expect, it } from 'vitest';
import { centeredBody } from './centered-body.ts';
import { CANVASES } from './core.ts';
import { THEME_CONTRACT } from './theme-contract.ts';

// 그림이 실제로 가운데에 서는지는 Chrome으로 그려 본다(tests/e2e/deck-check.spec.ts)
it.each(CANVASES)('캔버스 $width×$height 의 크기를 쓰고 테마 계약에 있는 변수만 읽는다', (canvas) => {
	const style = centeredBody(canvas);
	expect(style).toContain(`width: ${canvas.width}px; height: ${canvas.height}px`);
	const names = [...style.matchAll(/var\((--[\w-]+)\)/g)].map(([, name]) => name);
	expect(names).toContain('--layout-source-bottom');
	expect(names.filter((name) => !THEME_CONTRACT.includes(name ?? ''))).toEqual([]);
});
