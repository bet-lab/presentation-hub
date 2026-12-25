// 2D 캔버스에 내린 명령을 적어 두고, 한 점에 보이는 것을 어느 코드가 칠했는지 찾는다. 장면이 따로 할 일은 없다.
// 자리를 계산하지 않고 적은 그대로 다시 그려서 찾으므로, 그림을 고쳐도 누르는 자리가 어긋나지 않는다.
// 보이는 장면은 적지 않는다. 같은 입력으로 숨겨 올린 복사본(object-picker.client.ts)의 캔버스를 처음부터 적는다.
import type { ObjectLabel } from '@presentation-hub/scene-kit/core';

type Context = CanvasRenderingContext2D;
export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** 장면이 이름을 붙여 그린 물체 하나. stack 은 drawObject 를 부른 자리다 */
type Named = { readonly label: ObjectLabel; readonly stack: string };
/** 칠한 명령 하나와 그것을 부른 자리 */
type Paint = { readonly stack: string; readonly kind: string; readonly text: string | null; readonly named: Named | null; readonly backdrop: boolean };
/** 적어 둔 명령. erase 는 지우는 자리를 불투명하게 칠해 본다 */
type Step = { readonly run: (context: Context) => void; readonly paint: Paint | null; readonly erase: ((context: Context) => void) | null };
/** 캔버스 하나에 적은 것. from 앞의 그림은 통째로 지워졌거나 가려졌다 */
type Log = { steps: Step[]; from: number; readonly attributes: CanvasRenderingContext2DSettings };

/** 캔버스에서 찾은 물체 하나. 자리는 캔버스 px 다 */
export type CanvasFound = {
	readonly kind: string; readonly text: string | null; readonly label: ObjectLabel | null; readonly box: Box;
	/** 부른 자리. 같은 자리에서 그린 of 개 가운데 nth 번째다 */
	readonly stack: string; readonly nth: number; readonly of: number;
};

const PAINTS = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'putImageData']);
/** 그림을 바꾸지 않는 명령 */
const READS = new Set([
	'constructor', 'getImageData', 'createImageData', 'measureText', 'getTransform', 'isPointInPath', 'isPointInStroke', 'createLinearGradient',
	'createRadialGradient', 'createConicGradient', 'createPattern', 'getContextAttributes', 'getLineDash', 'isContextLost', 'drawFocusIfNeeded'
]);
/** 칠하지 않은 자리까지 지우는 합성 */
const WIDE = new Set<GlobalCompositeOperation>(['source-in', 'source-out', 'destination-in', 'destination-atop', 'copy']);
/** 장면이 그리는 물체의 이름을 알리는 자리. scene-kit 의 drawObject 와 약속한 이름이다 */
export const OBJECT = Symbol.for('presentation-hub.object');

/** 이보다 옅은 것은 보이지 않는 것으로 친다(255 가운데) */
const FAINT = 20;
/** 이만큼씩 함께 칠해 보고, 그 점에 닿은 묶음만 하나씩 다시 본다 */
const BATCH = 32;
/** 복사한 그림의 화소 합이 이보다 많으면 적기를 그만둔다 */
const COPIES = 64e6;

/** 새로 칠한 것과 앞의 그림이 한 점에 남는 몫. on 은 새로 칠한 진하기, had 는 그 앞까지 쌓인 진하기다(0에서 1까지) */
function shares(mode: GlobalCompositeOperation, on: number, had: number): readonly [mine: number, under: number] {
	switch (mode) {
		case 'destination-over': return [1 - had, 1];
		case 'destination-out': return [0, 1 - on];
		case 'destination-in': return [0, on];
		case 'destination-atop': return [1 - had, on];
		case 'source-atop': return [had, 1 - on];
		case 'source-in': return [had, 0];
		case 'source-out': return [1 - had, 0];
		case 'xor': return [1 - had, 1 - on];
		case 'copy': return [1, 0];
		case 'lighter': return [1, 1];
		default: return [1, 1 - on];
	}
}

/** 경로를 만든 명령으로 도형의 종류를 말한다 */
function shape(path: readonly { name: string; args: readonly unknown[] }[], filled: boolean): string {
	const drawn = path.filter(({ name }) => name !== 'moveTo' && name !== 'closePath');
	const [one] = drawn;
	if (drawn.length === 1 && (one.name === 'rect' || one.name === 'roundRect')) return '사각형';
	const [from, to] = one?.name === 'ellipse' ? [one.args[5], one.args[6]] : one?.name === 'arc' ? [one.args[3], one.args[4]] : [];
	if (drawn.length === 1 && typeof from === 'number' && typeof to === 'number' && Math.abs(to - from) > 6.28) return one.name === 'arc' ? '원' : '타원';
	if (!filled) return '선';
	return drawn.every(({ name }) => name === 'lineTo') ? '다각형' : '도형';
}

type Watched = { readonly log: Log; unwatch(): void };

/** 돌리지 않은 사각형이 캔버스를 모두 덮는가 */
export function covers(context: Context, [x, y, w, h]: readonly unknown[]): boolean {
	if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number') return false;
	const { a, b, c, d, e, f } = context.getTransform();
	const [left, right] = [a * x + e, a * (x + w) + e].sort((p, q) => p - q);
	const [top, bottom] = [d * y + f, d * (y + h) + f].sort((p, q) => p - q);
	return b === 0 && c === 0 && left <= 0.5 && top <= 0.5 && right >= context.canvas.width - 0.5 && bottom >= context.canvas.height - 0.5;
}

/** 오려 낸(clip) 자리 안에만 칠하는 중인지 본다. 부른 명령의 이름을 차례로 받아 save 와 restore 를 따라간다 */
export function clipping(): { follow(name: string): void; on(): boolean } {
	let layers = [false];
	return {
		follow: (name) => {
			if (name === 'reset') layers = [false];
			else if (name === 'save') layers.push(layers.at(-1) ?? false);
			else if (name === 'restore' && layers.length > 1) layers.pop();
			else if (name === 'clip') layers[layers.length - 1] = true;
		},
		on: () => layers.at(-1) ?? false
	};
}

/** 지금 칠하면 앞의 그림을 다 가리는가. 반투명한 색은 rgba( 나 / 로 적힌다 */
export const opaque = ({ globalAlpha, globalCompositeOperation, fillStyle }: Context): boolean =>
	globalAlpha === 1 && globalCompositeOperation === 'source-over' && typeof fillStyle === 'string' && !/^rgba|\//.test(fillStyle);

/** 캔버스 하나의 명령을 적기 시작한다. 그리는 일은 그대로 한다 */
function watch(canvas: HTMLCanvasElement, context: Context, copy: (source: unknown) => unknown): Watched {
	const log: Log = { steps: [], from: 0, attributes: context.getContextAttributes() };
	let path: { name: string; args: readonly unknown[] }[] = [];
	const clip = clipping();
	const labels: Named[] = [];
	const restart = (): void => {
		log.steps = [];
		log.from = 0;
		path = [];
		clip.follow('reset');
	};
	const whole = (args: readonly unknown[]): boolean => !clip.on() && covers(context, args);
	const note = (name: string, args: readonly unknown[]): void => {
		if (name === 'reset') return restart();
		clip.follow(name);
		if (name === 'beginPath') path = [];
		else if (/To$|^(?:rect|roundRect|arc|ellipse|closePath)$/.test(name) && path.length < 64) path.push({ name, args });
		const kept = args.map(copy);
		const run = (to: Context): void => void Reflect.apply(Reflect.get(CanvasRenderingContext2D.prototype, name), to, kept);
		if (name === 'clearRect') {
			log.steps.push({
				run, paint: null,
				erase: (to) => {
					to.save();
					Object.assign(to, { filter: 'none', shadowColor: 'transparent', globalAlpha: 1, fillStyle: '#000' });
					Reflect.apply(to.fillRect, to, kept);
					to.restore();
				}
			});
			if (whole(args)) log.from = log.steps.length;
			return;
		}
		if (!PAINTS.has(name)) {
			log.steps.push({ run, paint: null, erase: null });
			return;
		}
		const backdrop = name === 'fillRect' && whole(args);
		const kind = name.endsWith('Text') ? '글' : name.endsWith('Rect') ? '사각형' : name === 'drawImage' || name === 'putImageData' ? '그림'
			: args.some((arg) => arg instanceof Path2D) ? '도형' : shape(path, name === 'fill');
		log.steps.push({
			run, erase: null,
			paint: { stack: new Error().stack ?? '', kind, text: name.endsWith('Text') ? String(args[0]) : null, named: labels.at(-1) ?? null, backdrop }
		});
		// 불투명한 바탕을 다시 깔았으면 그 앞의 그림은 보이지 않는다
		if (backdrop && opaque(context)) log.from = log.steps.length - 1;
	};

	const own: string[] = [];
	for (const [name, { value, get, set }] of Object.entries(Object.getOwnPropertyDescriptors(CanvasRenderingContext2D.prototype))) {
		if (READS.has(name)) continue;
		if (typeof value === 'function') {
			Object.defineProperty(context, name, {
				configurable: true, writable: true,
				value: (...args: unknown[]): unknown => {
					note(name, args);
					return Reflect.apply(value, context, args);
				}
			});
		} else if (get && set) {
			Object.defineProperty(context, name, {
				configurable: true, get: () => get.call(context),
				set: (next: unknown) => {
					log.steps.push({ run: (to) => set.call(to, next), paint: null, erase: null });
					set.call(context, next);
				}
			});
		} else continue;
		own.push(name);
	}
	Object.defineProperty(context, OBJECT, {
		configurable: true,
		value: (label: ObjectLabel, draw: () => void): void => {
			labels.push({ label, stack: new Error().stack ?? '' });
			try {
				draw();
			} finally {
				labels.pop();
			}
		}
	});
	// 크기를 적으면 같은 값이어도 캔버스가 비고 상태가 처음으로 돌아간다
	for (const name of ['width', 'height'] as const) {
		const size = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, name);
		Object.defineProperty(canvas, name, {
			configurable: true, get: () => size?.get?.call(canvas),
			set: (next: unknown) => {
				restart();
				size?.set?.call(canvas, next);
			}
		});
	}
	canvas.setAttribute = (name, value) => {
		if (/^(?:width|height)$/i.test(name)) restart();
		Element.prototype.setAttribute.call(canvas, name, value);
	};
	return {
		log,
		unwatch() {
			for (const name of [...own, OBJECT]) Reflect.deleteProperty(context, name);
			for (const name of ['width', 'height', 'setAttribute']) Reflect.deleteProperty(canvas, name);
		}
	};
}

/** 캔버스 전체를 읽어 보이는 화소를 두르는 상자 */
function bounds(context: Context): Box | null {
	const { width, height } = context.canvas;
	const { data } = context.getImageData(0, 0, width, height);
	let [left, up, right, down] = [width, height, -1, -1];
	for (let i = 3, at = 0; i < data.length; i += 4, at++) {
		if (data[i] < FAINT) continue;
		const x = at % width, y = (at - x) / width;
		if (x < left) left = x;
		if (x > right) right = x;
		if (y < up) up = y;
		down = y;
	}
	return right < 0 ? null : { x: left, y: up, width: right - left + 1, height: down - up + 1 };
}

const TILE = 16;
/** 두 그림이 이만큼 다르면 다른 화소로 센다. 가장자리를 다르게 다듬은 것은 곁의 화소와 견주어 뺀다 */
const APART = 48;

/** 두 그림이 다른 자리. 장면이 같은 입력에서 다른 그림을 그렸거나 기록이 모자란 자리다 */
function differences(one: Uint8ClampedArray, other: Uint8ClampedArray, width: number, height: number): Set<number> {
	const across = Math.ceil(width / TILE);
	const counts = new Map<number, number>();
	const near = (at: number, to: number): boolean =>
		[0, 1, 2, 3].every((i) => Math.abs(one[at + i] - other[to + i]) <= APART) && Math.abs(one[at + 3] - other[to + 3]) <= APART;
	for (let y = 0, at = 0; y < height; y++) {
		for (let x = 0; x < width; x++, at += 4) {
			if (near(at, at)) continue;
			let alike = false;
			for (let dy = -1; dy <= 1 && !alike; dy++) {
				for (let dx = -1; dx <= 1 && !alike; dx++) {
					if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) alike = near(at, at + (dy * width + dx) * 4);
				}
			}
			if (alike) continue;
			const tile = Math.floor(y / TILE) * across + Math.floor(x / TILE);
			counts.set(tile, (counts.get(tile) ?? 0) + 1);
		}
	}
	return new Set([...counts].filter(([, count]) => count > 3).map(([tile]) => tile));
}

export type CanvasRecord = ReturnType<typeof recordCanvases>;

/** root 안의 캔버스에 내린 명령을 적기 시작한다. 장면을 올리기 전에 부르고, 첫 그리기가 끝나면 stop 한다 */
export function recordCanvases(root: Element) {
	const watched = new Map<HTMLCanvasElement, Watched>();
	const deep = new WeakMap<HTMLCanvasElement, WebGLRenderingContext | WebGL2RenderingContext>();
	const copies = new WeakMap<object, { mark: unknown; count: number; canvas: HTMLCanvasElement }>();
	const layers = new WeakMap<HTMLCanvasElement, Context>();
	const boxes = new WeakMap<Paint, Box | null>();
	let copied = 0;
	let on = true;
	const own = HTMLCanvasElement.prototype.getContext;

	/**
	 * 여기서만 쓰는 캔버스. 적는 동안 만들어도 적히지 않는다. 글을 다시 그릴 것은 본래 캔버스(home) 안에 둔다. em 으로 적은 글꼴의 크기와, 글꼴에
	 * 없는 글자를 대신할 글꼴을 고르는 언어를 캔버스가 놓인 자리에서 물려받아야 같은 글이 된다. 캔버스 안의 요소는 보이지 않는다
	 */
	const canvasOf = (width: number, height: number, settings: CanvasRenderingContext2DSettings = { willReadFrequently: true }, home?: HTMLCanvasElement): Context | null => {
		const canvas = document.createElement('canvas');
		Object.assign(canvas, { width, height });
		home?.append(canvas);
		const context: unknown = Reflect.apply(own, canvas, ['2d', settings]);
		return context instanceof CanvasRenderingContext2D ? context : null;
	};

	/** 나중에 다시 그릴 때 달라져 있을 수 있는 값은 지금의 것을 남긴다. 그림 원본은 적은 뒤로 바뀌지 않았으면 앞의 사본을 다시 쓴다 */
	const copy = (value: unknown): unknown => {
		if (typeof value !== 'object' || value === null) return value;
		if (Array.isArray(value)) return [...value];
		if (value instanceof Path2D) return new Path2D(value);
		if (value instanceof DOMMatrixReadOnly) return DOMMatrix.fromMatrix(value);
		if (value instanceof ImageData) return new ImageData(new Uint8ClampedArray(value.data), value.width, value.height);
		if (!(value instanceof HTMLVideoElement || value instanceof HTMLCanvasElement || value instanceof OffscreenCanvas || value instanceof ImageBitmap)) return value;
		const [width, height] = value instanceof HTMLVideoElement ? [value.videoWidth, value.videoHeight] : [value.width, value.height];
		if (width === 0 || height === 0) return value;
		const mark = value instanceof HTMLCanvasElement ? watched.get(value)?.log.steps : undefined;
		const last = copies.get(value);
		if (mark && last?.mark === mark && last.count === mark.length) return last.canvas;
		copied += width * height;
		const context = copied > COPIES ? null : canvasOf(width, height);
		if (context === null) return value;
		context.drawImage(value, 0, 0);
		copies.set(value, { mark, count: mark?.length ?? 0, canvas: context.canvas });
		return context.canvas;
	};

	Reflect.set(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, ...args: unknown[]): unknown {
		const context: unknown = Reflect.apply(own, this, args);
		// 이 문서에는 보이는 장면도 있다. 다른 자리에 붙은 캔버스는 적지 않는다
		if (context instanceof CanvasRenderingContext2D && !watched.has(this) && (!this.isConnected || root.contains(this))) {
			watched.set(this, watch(this, context, copy));
		}
		if (context instanceof WebGLRenderingContext || context instanceof WebGL2RenderingContext) deep.set(this, context);
		return context;
	});

	/** 다시 그릴 빈 캔버스. 캔버스마다 하나를 두고 쓴다 */
	const layerOf = (canvas: HTMLCanvasElement): Context | null => {
		const { width, height } = canvas;
		const layer = layers.get(canvas) ?? canvasOf(width, height, undefined, canvas);
		if (layer) layers.set(canvas, layer);
		layer?.reset();
		return layer;
	};

	/** area 에 무언가를 칠하거나 지운 명령마다 그 화소를 넘긴다 */
	function sweep(canvas: HTMLCanvasElement, { steps, from }: Log, area: Box, seen: (step: Step, index: number, alpha: Uint8ClampedArray, mode: GlobalCompositeOperation) => void): void {
		const { x, y, width, height } = area;
		const blank = new ImageData(width, height);
		const marks = steps.reduce((count, { paint, erase }, i) => count + Number(i >= from && (paint !== null || erase !== null)), 0);
		const pass = (use: (batch: number) => boolean, look: (mark: number, layer: Context, index: number, mode: GlobalCompositeOperation) => void): void => {
			const layer = layerOf(canvas);
			if (layer === null) return;
			layer.beginPath();
			layer.rect(x, y, width, height);
			layer.clip();
			layer.beginPath();
			let mark = 0;
			for (const [index, { run, paint, erase }] of steps.entries()) {
				if (paint === null && erase === null) run(layer);
				else if (index >= from) {
					if (use(Math.floor(mark / BATCH))) {
						// 무엇과 어떻게 섞이든 그 명령이 닿은 자리를 본다
						const mode = layer.globalCompositeOperation;
						layer.globalCompositeOperation = 'source-over';
						(erase ?? run)(layer);
						layer.globalCompositeOperation = mode;
						look(mark, layer, index, mode);
					}
					mark++;
				}
			}
		};
		const touched = new Set<number>();
		if (marks <= BATCH * 2) for (let batch = 0; batch * BATCH < marks; batch++) touched.add(batch);
		else pass(() => true, (mark, layer, _, mode) => {
			const batch = Math.floor(mark / BATCH);
			if (WIDE.has(mode)) touched.add(batch);
			if (mark % BATCH !== BATCH - 1 && mark !== marks - 1) return;
			if (!layer.getImageData(x, y, width, height).data.some((value) => value !== 0)) return;
			touched.add(batch);
			layer.putImageData(blank, x, y);
		});
		pass((batch) => touched.has(batch), (_, layer, index, mode) => {
			const { data } = layer.getImageData(x, y, width, height);
			const drawn = data.some((value) => value !== 0);
			if (drawn || WIDE.has(mode)) seen(steps[index], index, data, mode);
			if (drawn) layer.putImageData(blank, x, y);
		});
	}

	/** 그 물체를 그린 명령만 칠해 둘레를 잰다 */
	function boxOf(canvas: HTMLCanvasElement, { steps }: Log, mine: ReadonlySet<Paint>, key: Paint): Box | null {
		const known = boxes.get(key);
		if (known !== undefined) return known;
		const layer = layerOf(canvas);
		if (layer === null) return null;
		for (const { run, paint, erase } of steps) {
			if (paint === null ? erase !== null : !mine.has(paint)) continue;
			if (paint) {
				const mode = layer.globalCompositeOperation;
				layer.globalCompositeOperation = 'source-over';
				run(layer);
				layer.globalCompositeOperation = mode;
			} else run(layer);
		}
		const box = bounds(layer);
		boxes.set(key, box);
		return box;
	}

	return {
		/** 적기를 마친다. 복사본 밖의 캔버스에 걸어 둔 것은 모두 푼다. 다시 불러도 그사이 시작한 다른 기록을 건드리지 않는다 */
		stop(): void {
			if (!on) return;
			on = false;
			HTMLCanvasElement.prototype.getContext = own;
			for (const [canvas, { unwatch }] of watched) {
				if (root.contains(canvas)) continue;
				unwatch();
				watched.delete(canvas);
			}
		},
		/** 적은 그리기가 부른 자리 */
		stacks(): ReadonlySet<string> {
			return new Set([...watched.values()].flatMap(({ log }) => log.steps.flatMap(({ paint }) => (paint ? [paint.named?.stack ?? paint.stack] : []))));
		},
		/** 화면에 낸 뒤에는 그린 것을 읽을 수 없는 캔버스인지. WebGL 은 preserveDrawingBuffer 를 켜지 않으면 화면에 낸 다음 버퍼를 비운다 */
		fades(canvas: HTMLCanvasElement): boolean {
			const context = deep.get(canvas);
			return context !== undefined && context.getContextAttributes()?.preserveDrawingBuffer !== true;
		},
		/** 적은 그대로 다시 그린 것이 화면의 캔버스와 같은 자리에서만 참이다 */
		agrees(canvas: HTMLCanvasElement, shown: HTMLCanvasElement): (x: number, y: number) => boolean {
			const log = watched.get(canvas)?.log;
			const { width, height } = canvas;
			// 견줄 것은 화면의 캔버스와 같은 설정으로 그린다. 다른 길로 그리면 가장자리와 줄여 그린 그림의 화소가 달라진다
			const [again, one, other] = log ? [canvasOf(width, height, log.attributes, canvas), canvasOf(width, height), canvasOf(width, height)] : [];
			if (!log || !again || !one || !other || copied > COPIES || shown.width !== width || shown.height !== height) return () => false;
			try {
				for (const { run } of log.steps) run(again);
				one.drawImage(again.canvas, 0, 0);
				again.canvas.remove();
				other.drawImage(shown, 0, 0);
				const apart = differences(one.getImageData(0, 0, width, height).data, other.getImageData(0, 0, width, height).data, width, height);
				return (x, y) => !apart.has(Math.floor(y / TILE) * Math.ceil(width / TILE) + Math.floor(x / TILE));
			} catch {
				// 크기가 0 이거나 화소를 읽지 못하는 캔버스다
				return () => false;
			}
		},
		/** 점 (x, y) 에서 reach 안의 가장 가까운 것. 겹친 자리에서는 맨 위에 보이는 것이다 */
		find(canvas: HTMLCanvasElement, x: number, y: number, reach: number): CanvasFound | null {
			const log = watched.get(canvas)?.log;
			if (!log) return null;
			const r = Math.ceil(reach), size = r * 2 + 1;
			const area = { x: Math.floor(x) - r, y: Math.floor(y) - r, width: size, height: size };
			/** 화소마다 아직 보이는 것과 그 남은 진하기. 아래에 깔린 것부터 적는다 */
			const piles: { readonly paint: Paint; readonly left: number }[][] = Array.from({ length: size * size }, () => []);
			const had = new Float32Array(size * size);
			sweep(canvas, log, area, ({ paint }, _, data, mode) => {
				for (let i = 0; i < piles.length; i++) {
					const alpha = data[i * 4 + 3];
					const [mine, under] = shares(paint === null ? 'destination-out' : mode, alpha / 255, had[i]);
					// 서서히 스러지게 지운 자리에서는 덜 지워진 만큼 아직 보인다
					if (under < 1) piles[i] = piles[i].map(({ paint, left }) => ({ paint, left: left * under })).filter(({ left }) => left >= FAINT);
					const left = alpha * mine;
					if (paint !== null && left >= FAINT && (paint.named !== null || !paint.backdrop)) {
						if (mode.startsWith('destination')) piles[i].unshift({ paint, left });
						else piles[i].push({ paint, left });
					}
					had[i] = Math.min(1, left / 255 + had[i] * under);
				}
			});
			// 이름 있는 물체 위에 이름 없는 것이 옅게 겹쳤으면 그 물체를 고른다
			const top = piles.map((pile) => (pile.findLast(({ paint }) => paint.named !== null) ?? pile.at(-1))?.paint ?? null);
			let best: Paint | null = null;
			let near = Infinity;
			for (const [i, paint] of top.entries()) {
				const far = Math.hypot((i % size) - r, Math.floor(i / size) - r);
				if (paint !== null && far < near && far <= Math.max(reach, 0.5)) [best, near] = [paint, far];
			}
			if (best === null) return null;
			const { named, kind } = best;
			const paints = log.steps.slice(log.from).flatMap(({ paint }) => (paint ? [paint] : []));
			const mine = named === null ? [best] : paints.filter(({ named: one }) => one === named ||
				(named.label.id !== undefined && one?.label.name === named.label.name && one.label.id === named.label.id));
			const box = boxOf(canvas, log, new Set(mine), mine[0] ?? best);
			if (box === null) return null;
			// 이름을 붙인 물체는 칠한 명령이 아니라 물체를 센다
			const thing = named ?? best;
			const same = [...new Set(paints.map((paint) => paint.named ?? paint))].filter((one) => one.stack === thing.stack);
			const text = mine.flatMap((paint) => (paint.text === null ? [] : [paint.text])).join(' ');
			return { kind, label: named?.label ?? null, box, stack: thing.stack, text: text || null, nth: same.indexOf(thing) + 1, of: same.length };
		}
	};
}
