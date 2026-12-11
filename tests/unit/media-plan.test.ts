import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BakeMediaError, planMedia } from '../../scripts/bake/media-plan.ts';
import type { MediaRef } from '../../src/lib/scene-kit/types.ts';
import type { MediaRecord } from '../../src/lib/server/media/manifest.ts';

const VIDEO = 'a'.repeat(64);
const IMAGE = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);
const ref = (sha: string) => `media:${sha}` as MediaRef;

const manifest: MediaRecord[] = [
	{ sha256: VIDEO, size: 10, type: 'video/mp4', name: 'clip.mp4', at: '2026-12-11T06:00:00Z' },
	{ sha256: IMAGE, size: 5, type: 'image/png', name: 'texture.png', at: '2026-12-11T06:00:01Z' }
];
const mediaDir = '/content/media';
const fileOf = (sha: string, ext: string) => join(mediaDir, 'objects', sha.slice(0, 2), `${sha}.${ext}`);

it('planMedia embeds everything in inline mode', () => {
	const refs = [
		{ ref: ref(VIDEO), pixels: false },
		{ ref: ref(IMAGE), pixels: true }
	];
	expect(planMedia({ refs, manifest, mediaDir, mode: 'inline' })).toEqual([
		{ sha256: VIDEO, type: 'video/mp4', file: fileOf(VIDEO, 'mp4'), place: 'embed' },
		{ sha256: IMAGE, type: 'image/png', file: fileOf(IMAGE, 'png'), place: 'embed' }
	]);
});

it('planMedia keeps pixels:true media embedded in folder mode and files the rest', () => {
	const refs = [
		{ ref: ref(VIDEO), pixels: false },
		{ ref: ref(IMAGE), pixels: true }
	];
	expect(planMedia({ refs, manifest, mediaDir, mode: 'folder' })).toEqual([
		{ sha256: VIDEO, type: 'video/mp4', file: fileOf(VIDEO, 'mp4'), place: 'file' },
		{ sha256: IMAGE, type: 'image/png', file: fileOf(IMAGE, 'png'), place: 'embed' }
	]);
});

it('planMedia treats a hash as pixels:true if any reference says so', () => {
	const refs = [
		{ ref: ref(IMAGE), pixels: false },
		{ ref: ref(VIDEO), pixels: false },
		{ ref: ref(IMAGE), pixels: true },
		{ ref: ref(IMAGE), pixels: false }
	];
	// 같은 해시는 한 번만, 처음 나온 차례로
	expect(planMedia({ refs, manifest, mediaDir, mode: 'folder' })).toEqual([
		{ sha256: IMAGE, type: 'image/png', file: fileOf(IMAGE, 'png'), place: 'embed' },
		{ sha256: VIDEO, type: 'video/mp4', file: fileOf(VIDEO, 'mp4'), place: 'file' }
	]);
});

it('planMedia lists unknown hashes in BakeMediaError.notInManifest', () => {
	const refs = [
		{ ref: ref(OTHER), pixels: false },
		{ ref: ref(VIDEO), pixels: false },
		{ ref: ref(OTHER), pixels: true },
		{ ref: 'media:not-a-hash' as MediaRef, pixels: false }
	];
	let err: unknown;
	try {
		planMedia({ refs, manifest, mediaDir, mode: 'inline' });
	} catch (e) {
		err = e;
	}
	expect(err).toBeInstanceOf(BakeMediaError);
	expect((err as BakeMediaError).notInManifest).toEqual([OTHER, 'media:not-a-hash']);
	expect((err as BakeMediaError).missingFiles).toEqual([]);
});
