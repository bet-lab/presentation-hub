// 스킬 예제 장면 still-move 의 매체 셋(그림 둘, 영상 하나)을 만들어 예제 폴더의 media/ 에 둔다.
//
//   node scripts/examples/make-still-move.ts
//
// 도형으로 그린 배치도에서 건물 하나로 다가간다. 그림은 이동의 처음과 끝이고, 영상은 그 사이의 2초다.
// 그림: 1280×720 PNG. 영상: 640×360, 30fps, H.264 main, yuv420p, 소리 없음.
// 영상의 전달 함수는 sRGB 로 적는다. BT.709 로 적거나 비워 두면 macOS 의 Chrome 과 WebKit 이 영상을 그림보다 밝게 그려,
// 그림과 영상이 바뀔 때 화면 전체의 밝기가 달라진다.
// 출력한 참조를 preview.json 에 적고, 만든 파일은 커밋한다. CI 는 ffmpeg 없이 그 파일을 쓴다.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const MEDIA = fileURLToPath(new URL('../../skills/authoring-scenes/examples/media/', import.meta.url));
const FRAMES = 60;
const SOURCE = 'Self-made. scripts/examples/make-still-move.ts draws this';

/** 배치도의 사각형 하나 */
const rect = (x: number, y: number, w: number, h: number, fill: string): string =>
	`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;

const ROAD = '#d4d4d8', BLOCK = '#a1a1aa', MARKED = '#0072b2', GROUND = '#f4f4f5';
const PLAN = [
	rect(0, 0, 1280, 720, GROUND), rect(0, 336, 1280, 48, ROAD), rect(616, 0, 48, 720, ROAD),
	rect(80, 64, 200, 104, BLOCK), rect(328, 64, 240, 104, BLOCK), rect(80, 216, 488, 72, BLOCK),
	rect(80, 432, 152, 224, BLOCK), rect(280, 432, 288, 96, BLOCK), rect(280, 576, 288, 80, BLOCK),
	rect(720, 64, 480, 88, BLOCK), rect(720, 200, 200, 88, BLOCK), rect(968, 200, 232, 88, BLOCK),
	rect(720, 576, 480, 80, BLOCK), rect(992, 432, 208, 96, BLOCK), rect(720, 432, 224, 96, MARKED),
	...[744, 782, 820, 858, 896].map((x) => rect(x, 456, 18, 48, GROUND))
].join('');

/** 배치도 전체(0)와 건물 하나(1) 사이의 한 자리에서 본 그림. 두 자리의 가로세로 비율이 같아 그림과 영상이 겹친다 */
const view = (at: number, width: number) => {
	const box = [576 * at, 340 * at, 1280 - 768 * at, 720 - 432 * at].join(' ');
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${(width * 9) / 16}" viewBox="${box}">${PLAN}</svg>`;
	return sharp(Buffer.from(svg)).removeAlpha();
};

/** 천천히 출발해 천천히 멈추는 2초 영상을 만든다. 덱의 멈춤점은 일정한 빠르기라 감속을 영상 안에 넣는다 */
async function clip(): Promise<Buffer> {
	const frames: Buffer[] = [];
	for (let i = 0; i < FRAMES; i++) {
		const t = i / (FRAMES - 1);
		frames.push(await view(t * t * (3 - 2 * t), 640).raw().toBuffer());
	}
	const work = mkdtempSync(join(tmpdir(), 'still-move-'));
	try {
		const output = join(work, 'move.mp4');
		const tags = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1';
		execFileSync('ffmpeg', [
			...['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '640x360', '-r', '30', '-i', '-'],
			...['-vf', `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${tags}`],
			...['-c:v', 'libx264', '-threads', '1', '-profile:v', 'main', '-crf', '20', '-preset', 'veryslow', '-g', '12', '-an'],
			...['-movflags', '+faststart', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', output]
		], { input: Buffer.concat(frames), stdio: ['pipe', 'inherit', 'inherit'] });
		return readFileSync(output);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

/** 파일 하나와 그 메타를 해시 이름으로 두고 덱에 적을 참조를 출력한다 */
function place(name: string, bytes: Buffer, type: string, what: string): void {
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	const key = join(sha256.slice(0, 2), sha256);
	const meta = JSON.stringify({ sha256, size: bytes.length, type, source: `${SOURCE} ${what}` }, null, '\t') + '\n';
	for (const [path, data] of [[join(MEDIA, 'objects', key), bytes], [join(MEDIA, 'meta', `${key}.json`), meta]] as const) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, data);
	}
	console.log(`${name}\tmedia:${sha256}\t${type}\t${bytes.length}`);
}

place('first', await view(0, 1280).png({ palette: true, effort: 10 }).toBuffer(), 'image/png', 'site plan');
place('last', await view(1, 1280).png({ palette: true, effort: 10 }).toBuffer(), 'image/png', 'close-up of one building on the same plan');
place('clip', await clip(), 'video/mp4', 'two-second move between the two pictures');
