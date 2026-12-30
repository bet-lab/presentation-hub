// 캔버스에 그린 것을 누르면 그것을 칠한 코드의 줄을 찾는다. 같은 장면을 같은 입력으로 하나 더, 보이지 않게 올리면서 캔버스에 내린 명령을
// 모두 적고(canvas-record.client.ts), 그 명령을 다시 그려 누른 점을 칠한 것을 가린다. 장면이 따로 할 일은 없고 보이는 장면도 건드리지
// 않는다. 다시 그린 것이 화면과 다른 자리에서는 틀린 물체를 대는 대신 말하지 않는다. 복사본은 물을 때 만들고 쓰지 않으면 거둔다.
import { recordCanvases, type Box, type CanvasFound, type Drawing } from './canvas-record.client.ts';
import { createCodeLines } from './code-line.client.ts';
import type { MountedSceneModule } from './mount.client.ts';
import { CALLERS, findObject, findObjects, REACH, type Canvases, type Found, type ObjectStage } from './object.client.ts';
import type { CodePlace, FoundObject } from './object.wire.ts';
import { discardFrame, removePlaced } from './place.client.ts';
import { canvasesIn, existingWebGL, keepsDrawing } from './webgl.client.ts';

/** 물체를 고를 그림과 그 안의 점(문서의 CSS px) */
export type ObjectSpot = { readonly on: ObjectStage; readonly x: number; readonly y: number };
export type ObjectPicker = {
	/** 그 점의 물체. later 면 prepare 가 끝난 뒤 다시 묻는다 */
	find(on: ObjectStage, x: number, y: number): Found | null | 'later';
	/** 그 점(또는 터치 반경 안)의 겹치거나 가까운 후보 물체 목록. later 면 prepare 가 끝난 뒤 다시 묻는다 */
	findAll?(on: ObjectStage, x: number, y: number, reach?: number): readonly Found[] | 'later';
	/** 거절하지 않는다. 채비하지 못한 그림에서는 캔버스에 그린 것을 모르는 것으로 둔다 */
	prepare(on: ObjectStage): Promise<void>;
	/** 묻기 전에 미리 채비한다. 2D 로 그린 캔버스가 없으면 아무 일도 하지 않는다 */
	warm(on: ObjectStage): Promise<void>;
	release(): void;
};
/** 보이는 캔버스의 짝. agrees 는 캔버스 px 의 그 자리에 화면과 같은 것을 그렸는지, look 은 area 의 화소마다 무엇이 보이는지다 */
type Twin = { readonly drawing: Drawing; agrees(x: number, y: number): boolean; look(area: Box): (pixel: number) => CanvasFound | null };
type Twins = ReadonlyMap<HTMLCanvasElement, Twin>;
/** of 는 이 복사본이 그린 구간과 입력, 그때의 창이다. twins 는 채비를 마칠 때까지 null 이다 */
type Copy = { readonly of: readonly unknown[]; readonly stop: AbortController; readonly prepared: Promise<void>; twins: Twins | null };

/** 이보다 옅은 화소는 보이지 않는 것으로 친다(255 가운데) */
const FAINT = 20;
/** 화면 1px 에 든 화소가 한쪽으로 이보다 많은 캔버스는 읽지 않는다. 아주 작게 줄여 놓은 큰 캔버스는 몇 px 둘레에도 화소가 수천만이다 */
const DENSE = 16;
/** 복사본의 그리기를 한 번에 이만큼만 기다린다(ms) */
const READY = 3000;
/** 편집 화면이 이만큼 묻지 않으면 복사본을 거둔다(ms) */
const IDLE = 15_000;

/** 캔버스마다 한 번만 부른다 */
const perCanvas = <T>(make: (canvas: HTMLCanvasElement) => T): ((canvas: HTMLCanvasElement) => T) => {
	const made = new Map<HTMLCanvasElement, T>();
	return (canvas) => {
		const known = made.get(canvas) ?? make(canvas);
		made.set(canvas, known);
		return known;
	};
};

/** 문서의 점을 캔버스 px 로 옮긴다. 돌리거나, 안쪽 여백을 두거나, 비율을 지켜 맞춘 캔버스는 그림의 자리를 셈하지 못해 null 이다. 아주 작게 줄인 것도 그렇다 */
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
	if (!(across > 0 && down > 0) || Math.max(across, down) > DENSE || inset.some((edge) => parseFloat(edge) > 0) ||
		(style.objectFit !== 'fill' && Math.abs(across / down - 1) > 0.01)) return null;
	return { x: (x - shown.x) * across, y: (y - shown.y) * down, across, down, shown };
}

/** 거둘 때까지 기다린다. ms 를 주면 그만큼만 기다린다 */
const until = (signal: AbortSignal, ms?: number): Promise<void> => new Promise((resolve) => {
	if (signal.aborted) return resolve();
	const timer = ms === undefined ? undefined : setTimeout(resolve, ms);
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
	/** 요청 탭이 열리면 창은 그대로여도 무대의 크기가 달라진다 */
	const drawnFrom = ({ segment }: ObjectStage) => [
		segment, segment.input, win.innerWidth, win.innerHeight, win.devicePixelRatio, segment.placed.frame.stage.getBoundingClientRect().width
	];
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
	/** 알아낸 캔버스의 방식. 컨텍스트가 한 번 생기면 바뀌지 않는다 */
	const known = new WeakMap<HTMLCanvasElement, Drawing>();
	/** 그린 것이 있는 캔버스에만 부른다. 컨텍스트가 아직 없는 캔버스에 물으면 새로 생겨 장면이 다른 종류를 쓰지 못한다 */
	const tell = (canvas: HTMLCanvasElement): Drawing => {
		const way = known.get(canvas) ?? (canvas.getContext('2d') !== null ? '2d' : keepsDrawing(existingWebGL(canvas)) ? 'kept' : 'fades');
		known.set(canvas, way);
		return way;
	};
	/** 캔버스 어딘가에 그린 것이 있는지. 반으로 줄이면 이웃한 화소가 섞여 가는 선도 빠지지 않는다 */
	const drew = (canvas: HTMLCanvasElement): boolean => {
		const { width, height } = canvas;
		return new Uint32Array(pixels(canvas, [0, 0, width, height], Math.ceil(width / 2), Math.ceil(height / 2)).buffer).some((pixel) => pixel !== 0);
	};
	const flat = (canvas: HTMLCanvasElement): boolean => {
		try {
			return known.has(canvas) || drew(canvas) ? tell(canvas) === '2d' : false;
		} catch {
			return false;
		}
	};
	/** 비어 보이는 캔버스에는 물을 수 없으므로 복사본이 같은 캔버스에 그린 방식을 본다 */
	const drawing = (on: ObjectStage) => perCanvas((canvas): ReturnType<Canvases['drawing']> => {
		const twins = current(on)?.twins;
		const way = known.get(canvas) ?? twins?.get(canvas)?.drawing;
		if (way) return way;
		try {
			if (drew(canvas)) return tell(canvas);
		} catch {
			return 'unknown';
		}
		return twins ? 'unknown' : 'later';
	});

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
			await Promise.race([drawn(mounted.ready), until(signal, READY)]);
			if (!signal.aborted) await Promise.race([drawn(hidden.update(mounted, signal)), until(signal, READY)]);
		} catch {
			// 그리지 못한 복사본은 아래에서 화면과 다르다고 드러난다
		}
		record.stop();
		// 거둔 복사본의 소스맵을 기다리느라 다음 채비가 막히지 않게 한다
		await Promise.race([lines.load(record.stacks()), until(signal)]);
		const shown = canvasesIn(segment.placed.frame.target), again = canvasesIn(frame.target);
		if (signal.aborted || shown.length !== again.length) return new Map();
		return new Map(shown.map((canvas, i) => {
			return [canvas, { drawing: record.drawing(again[i]), agrees: record.agrees(again[i], canvas), look: (area) => record.look(again[i], area) }];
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

	/** 누른 점(x, y) 둘레에서 이 캔버스의 화소를 한 번만 읽어 두고, 그 안의 점마다 무엇이 보이는지 답한다 */
	const around = (on: ObjectStage, x: number, y: number, reach = REACH) => perCanvas((canvas): ((px: number, py: number) => ReturnType<Canvases['ask']>) => {
		const at = pixelAt(canvas, x, y);
		if (at === null) return () => 'unknown';
		const span = Math.max(REACH, Math.min(reach, 24));
		// 화면 px 하나에 든 화소는 모두 그 점의 것으로 친다. 가로와 세로를 다르게 줄인 캔버스도 있다
		const side = (dense: number) => {
			const dot = Math.max(0.5, dense / 2), out = Math.ceil(dot);
			return { dot, out, dots: out * 2 + 1, reach: Math.ceil(span * dense) + out + 1 };
		};
		const [wide, tall] = [side(at.across), side(at.down)];
		const far = ([dx, dy]: readonly [number, number]): number => Math.hypot(dx / wide.dot, dy / tall.dot);
		const dots = Array.from({ length: wide.dots * tall.dots }, (_, i) => [(i % wide.dots) - wide.out, Math.floor(i / wide.dots) - tall.out] as const)
			.filter((one) => far(one) <= 1).sort((a, b) => far(a) - far(b));
		const [width, height] = [wide.reach * 2 + 1, tall.reach * 2 + 1];
		const area = { x: Math.floor(at.x) - wide.reach, y: Math.floor(at.y) - tall.reach, width, height };
		let data: Uint8ClampedArray;
		try {
			data = pixels(canvas, [area.x, area.y, width, height], width, height);
		} catch {
			return () => 'unknown';
		}
		let look: ReturnType<Twin['look']> | null = null;
		return (px, py) => {
			const [cx, cy] = [Math.floor(at.x + (px - x) * at.across), Math.floor(at.y + (py - y) * at.down)];
			const inked = dots
				.map(([dx, dy]) => ({ x: cx + dx, y: cy + dy }))
				.filter(({ x: ix, y: iy }) => ix >= area.x && ix < area.x + width && iy >= area.y && iy < area.y + height)
				.map(({ x: ix, y: iy }) => ({ x: ix, y: iy, pixel: (iy - area.y) * width + ix - area.x }))
				.filter(({ pixel }) => data[pixel * 4 + 3] >= FAINT);
			if (inked.length === 0) return 'clear';
			try {
				if (tell(canvas) !== '2d') return 'unknown';
			} catch {
				return 'unknown';
			}
			const twins = current(on)?.twins;
			if (!twins) return 'later';
			const twin = twins.get(canvas);
			if (!twin || !inked.every((one) => twin.agrees(one.x, one.y))) return 'unknown';
			look ??= twin.look(area);
			const center = cx >= area.x && cx < area.x + width && cy >= area.y && cy < area.y + height
				? data[((cy - area.y) * width + cx - area.x) * 4 + 3] : 0;
			const solid = center > 255 - FAINT;
			for (const { pixel } of inked) {
				const found = look(pixel);
				if (found === null) continue;
				const { kind, text, label, box } = found;
				return {
					kind, text, label, solid, code: codeAt(found),
					box: new DOMRect(at.shown.x + box.x / at.across, at.shown.y + box.y / at.down, box.width / at.across, box.height / at.down)
				};
			}
			return solid ? 'cover' : 'clear';
		};
	});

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
		find: (on, x, y) => {
			const look = around(on, x, y);
			return findObject(on, { ask: (canvas, px, py) => look(canvas)(px, py), drawing: drawing(on) }, x, y);
		},
		findAll: (on, x, y, reach) => {
			const look = around(on, x, y, reach);
			return findObjects(on, { ask: (canvas, px, py) => look(canvas)(px, py), drawing: drawing(on) }, x, y, reach);
		},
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

/** 발표 화면에서 겹치거나 가까이 있는 후보 물체 목록을 답한다 */
export function answerObjectCandidates(
	win: Window,
	picker: ObjectPicker
): (picture: () => ObjectSpot | null, reach?: number) => Promise<readonly FoundObject[]> {
	let idle: ReturnType<Window['setTimeout']> | undefined;
	const look = (spot: ObjectSpot | null, reach?: number): readonly Found[] | 'later' => {
		if (spot === null) return [];
		if (picker.findAll) return picker.findAll(spot.on, spot.x, spot.y, reach);
		const one = picker.find(spot.on, spot.x, spot.y);
		return one === 'later' ? 'later' : one ? [one] : [];
	};
	return async (picture, reach) => {
		win.clearTimeout(idle);
		idle = win.setTimeout(() => picker.release(), IDLE);
		const spot = picture();
		let found = look(spot, reach);
		if (spot && found === 'later') {
			await picker.prepare(spot.on);
			found = look(picture(), reach);
		}
		return found === 'later' ? [] : found.map((one) => one.object);
	};
}
