import { resolveObjectURL } from 'node:buffer';
import { afterEach, expect, it, vi } from 'vitest';
import { createBakedMediaResolver, readBakedPayload, type BakedMediaTable } from '../../src/lib/engine/baked-media.ts';
import type { MediaRef } from '../../src/lib/scene-kit/types.ts';

const VIDEO = 'a'.repeat(64);
const VIDEO_2 = 'b'.repeat(64);
const IMAGE = 'c'.repeat(64);
const FILED = 'd'.repeat(64);
const ref = (sha: string) => `media:${sha}` as MediaRef;
const b64 = (s: string) => Buffer.from(s).toString('base64');

const table: BakedMediaTable = {
	[VIDEO]: { type: 'video/mp4', b64: b64('video-bytes') },
	[VIDEO_2]: { type: 'video/mp4', b64: b64('other-video') },
	[IMAGE]: { type: 'image/png', b64: b64('png-bytes') },
	[FILED]: { type: 'video/mp4', url: `media/${FILED}.mp4` }
};

afterEach(() => vi.restoreAllMocks());

it('createBakedMediaResolver returns data URLs for images and one blob URL per video hash when videoAs is blob-url', async () => {
	const created = vi.spyOn(URL, 'createObjectURL');
	const resolve = createBakedMediaResolver(table, { videoAs: 'blob-url' });

	expect(resolve(ref(IMAGE))).toBe(`data:image/png;base64,${b64('png-bytes')}`);
	expect(resolve(ref(FILED))).toBe(`media/${FILED}.mp4`);

	const first = resolve(ref(VIDEO));
	expect(first).toMatch(/^blob:/);
	expect(resolve(ref(VIDEO))).toBe(first);
	const second = resolve(ref(VIDEO_2));
	expect(second).not.toBe(first);
	expect(created).toHaveBeenCalledTimes(2);

	const blob = resolveObjectURL(first);
	expect(blob?.type).toBe('video/mp4');
	expect(Buffer.from(await blob!.arrayBuffer()).toString()).toBe('video-bytes');
});

it('createBakedMediaResolver returns data URLs for videos when videoAs is data-url', () => {
	const created = vi.spyOn(URL, 'createObjectURL');
	const resolve = createBakedMediaResolver(table, { videoAs: 'data-url' });
	expect(resolve(ref(VIDEO))).toBe(`data:video/mp4;base64,${b64('video-bytes')}`);
	expect(created).not.toHaveBeenCalled();
});

it('createBakedMediaResolver refuses a reference the baked file does not carry', () => {
	const resolve = createBakedMediaResolver(table, { videoAs: 'blob-url' });
	expect(() => resolve(ref('e'.repeat(64)))).toThrow('media:eeee');
	expect(() => resolve('media:constructor' as MediaRef)).toThrow('media:constructor');
});

it('readBakedPayload reads ph-data and ph-media', () => {
	const scripts: Record<string, string> = {
		'ph-data': JSON.stringify({ title: '</script>' }).replaceAll('<', '\\u003c'),
		'ph-media': JSON.stringify({ videoAs: 'data-url', table })
	};
	const doc = { getElementById: (id: string) => (id in scripts ? { textContent: scripts[id] } : null) } as unknown as Document;
	expect(readBakedPayload(doc)).toEqual({ data: { title: '</script>' }, media: { videoAs: 'data-url', table } });
	const empty = { getElementById: () => null } as unknown as Document;
	expect(() => readBakedPayload(empty)).toThrow('ph-data');
});
