// 캔버스에 그린 것을 누르면 그것을 칠한 코드의 줄을 찾는다. 같은 장면을 같은 입력으로 하나 더, 보이지 않게 올리면서 캔버스에 내린 명령을
// 모두 적고(canvas-record.client.ts), 그 명령을 다시 그려 누른 점을 칠한 것을 가린다. 장면이 따로 할 일은 없고 보이는 장면도 건드리지
// 않는다. 다시 그린 것이 화면과 다른 자리에서는 틀린 물체를 대는 대신 말하지 않는다. 복사본은 물을 때 만들고 쓰지 않으면 거둔다.
import { recordCanvases, type CanvasFound } from './canvas-record.client.ts';
import { createCodeLines } from './code-line.client.ts';
import type { MountedSceneModule } from './mount.client.ts';
import { CALLERS, findObject, type Canvases, type Found, type ObjectStage } from './object.client.ts';
import type { CodePlace, FoundObject } from './object.wire.ts';
import { discardFrame, removePlaced } from './place.client.ts';
import { canvasesIn } from './webgl.client.ts';

/** 물체를 고를 그림과 그 안의 점(문서의 CSS px) */
export type ObjectSpot = { readonly on: ObjectStage; readonly x: number; readonly y: number };
export type ObjectPicker = {
	/** 그 점의 물체. later 면 prepare 가 끝난 뒤 다시 묻는다 */
	find(on: ObjectStage, x: number, y: number): Found | null | 'later';
	/** 거절하지 않는다. 채비하지 못한 그림에서는 캔버스에 그린 것을 모르는 것으로 둔다 */
	prepare(on: ObjectStage): Promise<void>;
	/** 묻기 전에 미리 채비한다. 2D 로 그린 캔버스가 없으면 아무 일도 하지 않는다 */
	warm(on: ObjectStage): Promise<void>;
	release(): void;
};
/** 보이는 캔버스의 짝. find 는 복사본에서 찾는 함수이고 자리는 캔버스 px 다. fades 면 화면에 낸 뒤에는 그린 것을 읽을 수 없다 */
type Twin = { readonly fades: boolean; find(x: number, y: number, reach: number): CanvasFound | null };
type Twins = ReadonlyMap<HTMLCanvasElement, Twin>;
/** of 는 이 복사본이 그린 구간과 입력, 그때의 창이다. twins 는 채비를 마칠 때까지 null 이다 */
type Copy = { readonly of: readonly unknown[]; readonly stop: AbortController; readonly prepared: Promise<void>; twins: Twins | null };

/** 이 거리 안의 가장 가까운 화소를 고른다(화면 px) */
const REACH = 4;
/** 이보다 옅은 화소는 보이지 않는 것으로 친다(255 가운데) */
const FAINT = 20;
/** 복사본의 그리기를 한 번에 이만큼만 기다린다(ms) */
const READY = 3000;
/** 편집 화면이 이만큼 묻지 않으면 복사본을 거둔다(ms) */
const IDLE = 15_000;

/** 문서의 점을 캔버스 px 로 옮긴다. 돌리거나, 안쪽 여백을 두거나, 비율을 지켜 맞춘 캔버스는 그림의 자리를 셈하지 못해 null 이다 */
function pixelAt(canvas: HTMLCanvasElement, x: number, y: number) {
	for (let node: Element | null = canvas; node; node = node.parentElement) {
		const { transform, rotate } = getComputedStyle(node);
		const { a, b, c, d, is2D } = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform);
		if (!is2D || rotate !== 'none' || b !== 0 || c !== 0 || a <= 0 || d <= 0) return null;
	}
	const style = getComputedStyle(canvas);
	const inset = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft, style.borderTopWidth, style.borderRightWidth,
		style.borderBottomWidth, style.borderLeftWidth];
	const shown = canvas.getBoundingClientRect();
	const [across, down] = [canvas.width / shown.width, canvas.height / shown.height];
	if (!(across > 0 && down > 0) || inset.some((edge) => parseFloat(edge) > 0) || (style.objectFit !== 'fill' && Math.abs(across / down - 1) > 0.01)) return null;
	return { x: (x - shown.x) * across, y: (y - shown.y) * down, across, down, shown };
}

const wait = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
	const timer = setTimeout(resolve, ms);
	signal.addEventListener('abort', () => {
		clearTimeout(timer);
		resolve();
	}, { once: true });
});

/** fetchMap 은 청크 곁의 소스맵을 JSON 으로 받아 온다 */
export function createObjectPicker(win: Window, fetchMap: (url: string) => Promise<unknown>): ObjectPicker {
	const lines = createCodeLines(fetchMap);
	const probe = win.document.createElement('canvas').getContext('2d', { willReadFrequently: true });
	let copy: Copy | null = null;
	const drawnFrom = ({ segment }: ObjectStage) => [segment, segment.input, win.innerWidth, win.innerHeight, win.devicePixelRatio];
	const current = (on: ObjectStage): Copy | null => {
		const now = drawnFrom(on);
		return copy?.of.every((one, i) => one === now[i]) ? copy : null;
	};
	const release = (): void => {
		const last = copy;
		copy = null;
		last?.stop.abort();
	};

	/** 보이는 캔버스의 네모를 w×h 로 옮겨 그 화소를 읽는다 */
	const pixels = (canvas: HTMLCanvasElement, box: readonly [x: number, y: number, w: number, h: number], w: number, h: number): Uint8ClampedArray => {
		if (probe === null) return new Uint8ClampedArray();
		Object.assign(probe.canvas, { width: w, height: h });
		probe.drawImage(canvas, ...box, 0, 0, w, h);
		return probe.getImageData(0, 0, w, h).data;
	};
	/** 그 점 둘레에 그린 것이 있는지와, 그 점을 다 가렸는지 */
	const inked = (canvas: HTMLCanvasElement, x: number, y: number, reach: number): { readonly near: boolean; readonly solid: boolean } => {
		const r = Math.ceil(reach), size = r * 2 + 1;
		const data = pixels(canvas, [Math.floor(x) - r, Math.floor(y) - r, size, size], size, size);
		const alphas = Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 3]);
		return {
			near: alphas.some((alpha, i) => alpha >= FAINT && Math.hypot((i % size) - r, Math.floor(i / size) - r) <= Math.max(reach, 0.5)),
			solid: alphas[r * size + r] > 255 - FAINT
		};
	};
	/** 알아낸 캔버스의 종류. 컨텍스트가 한 번 생기면 바뀌지 않는다 */
	const kinds = new WeakMap<HTMLCanvasElement, boolean>();
	/** 그린 것이 있는 캔버스에만 부른다. 컨텍스트가 아직 없는 캔버스에 물으면 새로 생겨 장면이 다른 종류를 쓰지 못한다 */
	const is2D = (canvas: HTMLCanvasElement): boolean => {
		const known = kinds.get(canvas) ?? canvas.getContext('2d') !== null;
		kinds.set(canvas, known);
		return known;
	};
	/** 캔버스 어딘가에 그린 것이 있는지. 반으로 줄이면 이웃한 화소가 섞여 가는 선도 빠지지 않는다 */
	const drew = (canvas: HTMLCanvasElement): boolean => {
		const { width, height } = canvas;
		return new Uint32Array(pixels(canvas, [0, 0, width, height], Math.ceil(width / 2), Math.ceil(height / 2)).buffer).some((pixel) => pixel !== 0);
	};
	const flat = (canvas: HTMLCanvasElement): boolean => {
		try {
			return kinds.get(canvas) ?? (drew(canvas) && is2D(canvas));
		} catch {
			return false;
		}
	};
	const veils = (on: ObjectStage): Canvases['veils'] => (canvas) => {
		try {
			if (kinds.get(canvas) || drew(canvas)) return false;
		} catch {
			return true;
		}
		const twins = current(on)?.twins;
		return twins ? twins.get(canvas)?.fades ?? true : 'later';
	};

	/** 숨은 복사본을 올려 그리는 명령을 적는다. 올리지 못했거나 화면의 캔버스와 짝이 맞지 않으면 빈 표다 */
	async function raise({ segment }: ObjectStage, signal: AbortSignal): Promise<Twins> {
		const hidden = segment.copy?.();
		if (!hidden) return new Map();
		const { frame } = hidden;
		const record = recordCanvases(frame.target);
		let mounted: MountedSceneModule | null = null;
		signal.addEventListener('abort', () => {
			record.stop();
			if (mounted) removePlaced({ mounted, frame, links: [] });
			else discardFrame(frame, []);
		}, { once: true });
		// 덧씌운 값은 그린 다음에 걸린다. 그 값으로 자리가 바뀐 장면은 다음 프레임에 다시 그리므로 그것까지 기다린다
		const drawn = async (pending: void | Promise<void>): Promise<void> => {
			await pending;
			for (let i = 0; i < 2; i++) await new Promise((resolve) => win.requestAnimationFrame(resolve));
		};
		try {
			mounted = hidden.mount(signal);
			await Promise.race([drawn(mounted.ready), wait(READY, signal)]);
			if (!signal.aborted) await Promise.race([drawn(hidden.update(mounted, signal)), wait(READY, signal)]);
		} catch {
			// 그리지 못한 복사본은 아래에서 화면과 다르다고 드러난다
		}
		record.stop();
		await lines.load(record.stacks());
		const shown = canvasesIn(segment.placed.frame.target), again = canvasesIn(frame.target);
		if (signal.aborted || shown.length !== again.length) return new Map();
		return new Map(shown.map((canvas, i) => {
			const agrees = record.agrees(again[i], canvas);
			return [canvas, { fades: record.fades(again[i]), find: (x, y, reach) => (agrees(x, y) ? record.find(again[i], x, y, reach) : null) }];
		}));
	}

	/** 스택을 고칠 자리로 바꾼다 */
	const codeAt = ({ stack, nth, of }: CanvasFound): FoundObject['code'] => {
		const [place, ...callers] = lines.places(stack);
		if (!place) return null;
		const by: CodePlace[] = [];
		for (const caller of callers) {
			const { file, line } = by.at(-1) ?? place;
			if (by.length < CALLERS && (caller.file !== file || caller.line !== line)) by.push(caller);
		}
		return { ...place, nth: of > 1 ? nth : null, of: of > 1 ? of : null, by };
	};

	const askCanvas = (on: ObjectStage): Canvases['ask'] => (canvas, x, y) => {
		const at = pixelAt(canvas, x, y);
		if (at === null) return 'unknown';
		const reach = REACH * at.across;
		let ink: ReturnType<typeof inked>;
		try {
			ink = inked(canvas, at.x, at.y, reach);
			if (!ink.near) return 'clear';
			if (!is2D(canvas)) return 'unknown';
		} catch {
			return 'unknown';
		}
		const twins = current(on)?.twins;
		if (!twins) return 'later';
		const found = twins.get(canvas)?.find(at.x, at.y, reach);
		if (!found) return 'unknown';
		const { kind, text, label, box } = found;
		return {
			kind, text, label, solid: ink.solid, code: codeAt(found),
			box: new DOMRect(at.shown.x + box.x / at.across, at.shown.y + box.y / at.down, box.width / at.across, box.height / at.down)
		};
	};

	const prepare = (on: ObjectStage): Promise<void> => {
		const known = current(on);
		if (known) return known.prepared;
		release();
		const stop = new AbortController();
		const next: Copy = {
			of: drawnFrom(on), stop, twins: null,
			prepared: raise(on, stop.signal).catch((): Twins => new Map()).then((twins) => { next.twins = twins; })
		};
		copy = next;
		on.segment.media.signal.addEventListener('abort', () => {
			if (copy === next) release();
		}, { once: true, signal: stop.signal });
		return next.prepared;
	};

	return {
		find: (on, x, y) => findObject(on, { ask: askCanvas(on), flat, veils: veils(on) }, x, y),
		prepare,
		warm: async (on) => {
			if (canvasesIn(on.segment.placed.frame.target).some(flat)) await prepare(on);
		},
		release
	};
}

/** 편집 화면의 물음에 답한다. 채비하는 사이 그림이 바뀔 수 있어, 그 물음과 맞는 그림(picture)을 채비한 뒤 다시 얻는다 */
export function answerObjects(win: Window, picker: ObjectPicker): (picture: () => ObjectSpot | null) => Promise<FoundObject | null> {
	let idle: ReturnType<Window['setTimeout']> | undefined;
	const look = (spot: ObjectSpot | null): Found | null | 'later' => spot && picker.find(spot.on, spot.x, spot.y);
	return async (picture) => {
		win.clearTimeout(idle);
		idle = win.setTimeout(() => picker.release(), IDLE);
		const spot = picture();
		let found = look(spot);
		if (spot && found === 'later') {
			await picker.prepare(spot.on);
			found = look(picture());
		}
		return found && found !== 'later' ? found.object : null;
	};
}
