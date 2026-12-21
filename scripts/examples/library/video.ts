import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { lifeFrames } from './automata.ts';

// 그림과 영상에 같은 640×360 좌표계를 쓴다. 9세대를 각각 8프레임 동안 보여 준다.
const width = 640, height = 360, cell = 28;
const colors = {
	grid: [228, 228, 231], ground: [244, 244, 245], alive: [0, 114, 178]
};

function paint(cells: Set<string>) {
	const bytes = Buffer.alloc(width * height * 3, 255);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const dx = x - 40, dy = y - 40;
			if (dx < 0 || dx > 20 * cell || dy < 0 || dy > 10 * cell) continue;
			const grid = dx % cell === 0 || dy % cell === 0;
			const alive = cells.has(`${Math.floor(dx / cell)},${Math.floor(dy / cell)}`);
			bytes.set(grid ? colors.grid : alive ? colors.alive : colors.ground, 3 * (y * width + x));
		}
	}
	return bytes;
}

export async function makeVideo() {
	const frames = lifeFrames().map(paint);
	const poster = await sharp(frames[0], { raw: { width, height, channels: 3 } }).png().toBuffer();
	const video = execFileSync('ffmpeg', [
		'-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'rawvideo', '-pixel_format', 'rgb24',
		'-video_size', `${width}x${height}`, '-framerate', '3', '-i', 'pipe:0',
		'-vf', 'fps=24,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
		'-c:v', 'libx264', '-threads', '1', '-profile:v', 'main', '-bf', '0', '-g', '24',
		'-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
		'-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-an',
		'-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'
	], { input: Buffer.concat(frames) });
	return { video, poster };
}
