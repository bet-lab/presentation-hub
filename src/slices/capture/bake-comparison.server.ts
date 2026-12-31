/** 허브와 완성본의 촬영 기록. 픽셀은 한 자리에서만 보관하고 불일치의 원본과 차이 그림만 남긴다. */
import { basename, join } from 'node:path';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { PixelChange } from './pixel-change.values.ts';

/** 비교할 허브 문서와 구운 파일. HTML 크기 한도를 넘으면 htmlPath가 null이다. segmentIds는 정지 자리마다 하나씩이다. */
export type BakeComparisonInput = {
	url: string;
	htmlPath: string | null;
	zipPath: string;
	diagnosticsDir: string;
	canvas: { w: number; h: number };
	segmentIds: string[];
};

/** 입력과 파일 해시 외에, 앞선 판정의 재사용을 위해 호출자가 대조할 실행 조건이다. */
export type BakeVersion = { engine: 'chromium' | 'webkit'; browser: string; comparator: string };

/** 한 문서에서 다시 그린 전후 또는 다시 그린 뒤 허브와 해당 형식 사이의 측정값. */
export type BakeCheck = {
	format: 'hub' | 'inline' | 'folder';
	stop: number;
	segmentId: string;
	phase: 'repaint' | 'compare';
	pixels: number;
	channel: number;
};

/** 덱 전체 문제의 자리는 null, 촬영하지 못한 실패는 화소 수와 증거 경로가 null이다. */
export type BakeFailure = {
	format: BakeCheck['format'];
	stop: number | null;
	segmentId: string | null;
	phase: BakeCheck['phase'] | 'archive' | 'archive-io' | 'open' | 'count' | 'ready' | 'request' | 'media' | 'font' | 'capture';
	message: string;
	pixels: number | null;
	channel: number | null;
	evidence: string | null;
};

/** 구운 형식마다 모든 자리가 안정적이고 일치해야 ok가 참이다. */
export type BakeComparison = { ok: boolean; version: BakeVersion; checks: BakeCheck[]; failures: BakeFailure[] };

/** 해독 전의 원본을 증거용으로 남겨 둔다. */
type Frame = { png: Buffer; rgba: Buffer };

/** 같은 창 크기라도 실제 PNG가 다른 크기면 비교할 수 없다. */
export async function decodeFrame(png: Buffer, canvas: BakeComparisonInput['canvas']): Promise<Frame> {
	const { default: sharp } = await import('sharp');
	const { data, info } = await sharp(png, { ignoreIcc: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	if (info.width !== canvas.w || info.height !== canvas.h || info.channels !== 4) {
		throw new Error(`촬영 크기가 ${canvas.w}×${canvas.h} RGBA가 아니다: ${info.width}×${info.height}, ${info.channels}채널`);
	}
	return { png, rgba: data };
}

/** 불일치 한 건을 새 폴더에 쓴다. diff의 흰 화소는 하나 이상의 채널이 달랐던 자리다. */
async function evidence(input: BakeComparisonInput, check: BakeCheck, left: Frame, right: Frame): Promise<string> {
	const { default: sharp } = await import('sharp');
	const { w: width, h: height } = input.canvas;
	const mask = Buffer.alloc(width * height);
	for (let i = 0; i < left.rgba.length; i++) if (left.rgba[i] !== right.rgba[i]) mask[i >> 2] = 255;
	const root = input.diagnosticsDir;
	await mkdir(root, { recursive: true, mode: 0o700 });
	const dir = await mkdtemp(join(root, `${check.format}-${check.stop + 1}-${check.phase}-`));
	await writeFile(join(dir, 'left.png'), left.png, { flag: 'wx', mode: 0o600 });
	await writeFile(join(dir, 'right.png'), right.png, { flag: 'wx', mode: 0o600 });
	const diff = await sharp(mask, { raw: { width, height, channels: 1 } }).png().toBuffer();
	await writeFile(join(dir, 'diff.png'), diff, { flag: 'wx', mode: 0o600 });
	return basename(dir);
}

/** 새 검사 한 건을 기록한다. 앞서 틀린 자리가 있어도 나머지를 계속 검사한다. */
export async function compareFrames(
	input: BakeComparisonInput, report: BakeComparison, where: Omit<BakeCheck, 'pixels' | 'channel'>,
	left: Frame, right: Frame
): Promise<void> {
	const change = PixelChange.between(left.rgba, right.rgba);
	const check = { ...where, pixels: change.pixels, channel: change.channel };
	report.checks.push(check);
	if (where.phase === 'compare' ? change.identical : change.stable) return;
	const what = where.phase === 'compare' ? '허브와 구운 파일' : '다시 그리기 전후';
	const message = `${what}의 ${change.pixels}화소가 다르다(최대 채널 차이 ${change.channel})`;
	report.failures.push({ ...check, message, evidence: await evidence(input, check, left, right) });
}
