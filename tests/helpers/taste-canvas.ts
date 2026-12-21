/** 두 독립 기기에서 함께 쓰는 공개 자료. 원본 그림은 입력 폴더에서만 만들고 기기 사이에 복사하지 않는다. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { readLibrary } from '../../src/apps/library.server.ts';
import { collectReferences } from '../../src/slices/content-landing/index.server.ts';
import { ENCODING, prepareReferenceMedia, type ReferenceMediaInput } from '../../src/slices/media/index.server.ts';
import { collectCanvas } from '../../src/slices/references/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, quietLog } from './build.ts';
import { sha256 } from './media-add.ts';

export const original = {
	v: 1, id: 'site-coast', kind: 'site', title: '해안', media: [], tags: [], rights: { note: '직접 제작' },
	collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, detail: { colors: ['#215e72'] }
};
export const originalText = JSON.stringify(original);
export const itemPath = 'library/items/taste-coast.json';
export const sitePath = 'library/items/site-coast.json';
export const directory = 'library/taste/coast';
export const canvasPath = '/library/taste/coast/index.html';
export const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>해안의 색</title>
<style>body{margin:0;background:#fff;font-family:sans-serif}h1{margin:18px}img{display:block;width:100%}</style></head>
<body><!-- <template id="other"></template> -->
<template id="heading"><h1>바다와 하늘</h1></template>
<template id="sea"><img src="./images/sea.png" alt="해안의 청록색"></template>
<main></main><script src="canvas.js"></script></body></html>`;
export const script = `for (const template of document.querySelectorAll('template')) {
	document.querySelector('main').append(template.content.cloneNode(true))
}`;

const ports = {
	library: readLibrary,
	prepare: (root: string, inputs: readonly ReferenceMediaInput[]) => prepareReferenceMedia({
		contentDir: root, hubRoot: HUB, inputs, encoding: ENCODING
	}, { readCheckout, report: quietLog })
};

export async function sourceFolder(home: string) {
	const folder = join(home, 'coast');
	await mkdir(join(folder, 'images'), { recursive: true });
	const bytes = await sharp({ create: { width: 37, height: 13, channels: 3, background: '#215e72' } }).png().toBuffer();
	await writeFile(join(folder, 'images/sea.png'), bytes);
	await writeFile(join(folder, 'index.html'), html);
	await writeFile(join(folder, 'canvas.js'), script);
	return { folder, bytes, hash: sha256(bytes) };
}

/** 9B의 실제 작업 사본 인수·서버 승인·커밋을 거쳐야만 두 파일과 항목이 나타난다. */
export async function collectCoast(home: string, cwd: string, server: string) {
	const source = await sourceFolder(home);
	const options = { cwd, env: process.env, server };
	const base = await collectReferences(options, async () => ({ files: [{ path: sitePath, text: originalText }] }));
	const saved = await collectReferences(options, async (snapshot) => {
		const { plan } = await collectCanvas({ folder: source.folder, from: original.id }, snapshot, ports);
		return plan;
	});
	return { ...source, parent: base.commit, commit: saved.commit };
}
