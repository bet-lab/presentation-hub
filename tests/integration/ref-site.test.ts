/** Exercises actual Chromium capture and the scroll recording against a local synthetic page. */
import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import sharp from 'sharp';
import { expect, test } from 'vitest';
import { collectSite } from '../../src/slices/references/site.server.ts';

const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Coastal Observatory</title>
<style>
body { margin: 0; color: #f5f2e9; font: 24px Georgia, serif; }
section { box-sizing: border-box; padding: 52px; }
h1, h2 { margin: 0; }
header { position: fixed; right: 52px; top: 52px; }
</style>
<header>Field Station</header>
<section style="height:720px;background:#a42628"><h1>Coastal Observatory</h1></section>
<section style="height:720px;background:#2f8741"><h2>Tidal Records</h2></section>
<section style="height:137px;background:#2439ae"><h2>Visit the Station</h2></section>
</html>`;

/** Reads the RGB pixel at the bottom left of a real PNG. */
async function lowerPixel(input: Buffer | string, height: number): Promise<number[]> {
	const pixel = await sharp(input).extract({ left: 16, top: height - 16, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
	return [...pixel];
}

test('captures contiguous viewport bands, including the last 137 pixels, and records the top and bottom', async () => {
	const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(html));
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	try {
		const address = server.address();
		if (!address || typeof address === 'string') throw new Error('TCP 시험 주소가 필요하다.');
		const localOrigin = `http://127.0.0.1:${address.port}`;
		const captured = await collectSite(localOrigin, { localOrigin });
		try {
			expect(captured.title).toBe('Coastal Observatory');
			expect(captured.notes).toContain('Visit the Station');
			expect(captured.colors).toEqual(expect.arrayContaining(['#a42628', '#2f8741', '#2439ae']));
			expect(captured.fonts).toContain('Georgia, serif');
			expect(captured.captures.map(({ top, height }) => [top, height])).toEqual([[0, 720], [720, 720], [1440, 137]]);
			const expected = [[164, 38, 40], [47, 135, 65], [36, 57, 174]];
			for (const [i, { path, height }] of captured.captures.entries()) {
				expect(await sharp(path).metadata()).toMatchObject({ width: 1280, height });
				expect(await lowerPixel(path, height)).toEqual(expected[i]);
			}
			const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', captured.recording], { encoding: 'utf8' }));
			expect(duration).toBeCloseTo(1 + (1 + Math.ceil(857 / 48)) / 24, 2);
			for (const [seek, color] of [[[], expected[0]], [['-sseof', '-0.09'], expected[2]]] satisfies [string[], number[]][]) {
				const frame = execFileSync('ffmpeg', ['-v', 'error', ...seek, '-i', captured.recording, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-threads', '1', 'pipe:1']);
				const pixel = await lowerPixel(frame, 720);
				expect(pixel.every((channel, i) => Math.abs(channel - color[i]) < 8)).toBe(true);
			}
		} finally {
			await captured.dispose();
			await captured.dispose();
		}
		await expect(access(captured.recording)).rejects.toMatchObject({ code: 'ENOENT' });
	} finally {
		server.close();
	}
});

test('denies loopback navigation without the synthetic origin grant', async () => {
	await expect(collectSite('http://127.0.0.1:1/')).rejects.toThrow('공개 네트워크');
});

test('denies an HTTP redirect beyond the granted synthetic origin before making another request', async () => {
	let requests = 0;
	const server = createServer((request, response) => {
		requests += 1;
		response.writeHead(302, { location: `http://${request.headers.host?.replace('127.0.0.1', '127.0.0.2')}/other` }).end();
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	try {
		const address = server.address();
		if (!address || typeof address === 'string') throw new Error('TCP 시험 주소가 필요하다.');
		const localOrigin = `http://127.0.0.1:${address.port}`;
		await expect(collectSite(localOrigin, { localOrigin })).rejects.toThrow('공개 네트워크');
		expect(requests).toBe(1);
	} finally {
		server.close();
	}
});
