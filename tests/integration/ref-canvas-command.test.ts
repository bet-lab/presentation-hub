/** 입력 폴더 밖의 관리 작업 사본에만 캔버스와 그림을 함께 넣는다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { item, referenceFixture } from '../helpers/reference-commands.ts';

it('캔버스 조각과 원본 그림을 한 번에 저장하고 잘못된 입력과 덮어쓰기를 거절한다', { timeout: 120_000 }, async () => {
	const { root, dir, live, collect, hubCli, object, land, trial } = await referenceFixture();
	const from = 'site-coast';
	const source = {
		v: 1, id: from, kind: 'site', title: '해안', collected: { at: '2026-01-01T00:00:00Z', how: '직접 제작' },
		media: [], tags: [], rights: { note: '직접 제작' }, marks: { like: true, note: '잔잔한 물결' }
	};
	await mkdir(join(root, 'library/items'), { recursive: true });
	await writeFile(join(root, 'library/items', from + '.json'), JSON.stringify(source));
	await hubCli(root, 'save');

	const folder = join(dir, 'colors');
	const path = relative(root, folder);
	await mkdir(join(folder, 'images'), { recursive: true });
	const bytes = await sharp({ create: { width: 80, height: 32, channels: 3, background: '#195384' } }).png().toBuffer();
	const hash = createHash('sha256').update(bytes).digest('hex');
	const picture = '<img src="images/sea.png" alt="바다">';
	const script = "document.querySelector('main').append(document.querySelector('#sea').content.cloneNode(true))";
	const document = (pieces: string) => '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>해안의 색</title></head>' +
		'<body>' + pieces + '<main></main><script src="canvas.js"></script></body></html>';
	const html = document('<template id="sea">' + picture + '</template><template id="dawn">' + picture + '</template>');
	await writeFile(join(folder, 'images/sea.png'), bytes);
	await writeFile(join(folder, 'index.html'), html);
	await writeFile(join(folder, 'canvas.js'), script);
	const args = [path, '--from', from, '--slug', 'coast'];
	await collect(1, 'canvas', ...args, '--checkout', live);
	await collect(1, 'canvas', path, '--from', 'site-missing');
	await collect(1, 'canvas', ...args, '--resume');
	expect(await collect(1, 'canvas', '--resume')).toContain('이어 갈 수집 기록이 없습니다');
	const id = await collect(0, 'canvas', ...args, '--checkout', root);
	expect(id).toBe('taste-coast');
	expect(await item(root, id)).toMatchObject({
		from, kind: 'taste', media: ['media:' + hash], detail: { folder: 'library/taste/coast', pieces: ['sea', 'dawn'] }
	});
	const saved = join(root, 'library/taste/coast');
	expect((await readdir(saved)).sort()).toEqual(['canvas.js', 'index.html']);
	const text = await readFile(join(saved, 'index.html'), 'utf8');
	expect(text.split('/media/' + hash)).toHaveLength(3);
	expect(text).not.toContain('images/sea.png');
	expect(await readFile(join(saved, 'canvas.js'), 'utf8')).toBe(script);
	expect(await readFile(object('media:' + hash))).toEqual(bytes);
	expect(await readFile(join(folder, 'index.html'), 'utf8')).toBe(html);
	expect(await readFile(join(folder, 'canvas.js'), 'utf8')).toBe(script);
	expect(await readFile(join(folder, 'images/sea.png'))).toEqual(bytes);

	const before = await trial('rev-parse', 'HEAD');
	for (const pieces of [
		'<template>바다</template>', '<template id="sea"></template><template id="sea"></template>',
		'<template id="sea"><img src="missing.png" alt="바다"></template>'
	]) {
		await writeFile(join(folder, 'index.html'), document(pieces));
		await collect(1, 'canvas', path, '--from', from);
	}
	await writeFile(join(folder, 'index.html'), document('<template id="sea">짙은 파랑</template>'));
	await collect(1, 'canvas', ...args);
	expect(await trial('rev-parse', 'HEAD')).toBe(before);
	expect(await readFile(join(saved, 'index.html'), 'utf8')).toBe(text);
	expect(await item(root, from)).toEqual(source);
	const plain = await collect(0, 'canvas', path, '--from', from);
	expect(plain).toBe('taste-colors');
	expect(await item(root, plain)).toMatchObject({ media: [], detail: { pieces: ['sea'] } });
	await land();
	expect(await readFile(join(live, 'library/taste/coast/index.html'), 'utf8')).toBe(text);
});
