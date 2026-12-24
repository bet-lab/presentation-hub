// 장면이 물체에 붙인 이름이 저마다 물체 하나를 가리키는지 본다. 틀린 이름은 수정 요청이 엉뚱한 물체나 덱의 엉뚱한 값을 말하게 하므로 장면
// 검사에서 막는다. 이름을 붙이지 않은 장면에는 볼 것이 없다. 캡처 문서에서만 쓰고, 보이는 그림이 붙이는 이름을 그대로 모은다.
import type { ObjectLabel } from '@presentation-hub/scene-kit/core';
import { clipping, covers, OBJECT, opaque } from './canvas-record.client.ts';
import { deckPlace, labelData, seen, writtenData, type ObjectStage } from './object.client.ts';
import { canvasesIn } from './webgl.client.ts';

/** 이름표 하나 */
export type NamedLabel = {
	/** 이름 없이 덱의 자리만 적은 요소는 null 이다 */
	readonly name: string | null;
	readonly id: string | null;
	readonly data: Readonly<Record<string, string>>;
	readonly from: string | null;
	/** from 이 가리키는 자리에 덱의 값이 있는가. 적지 않았으면 참이다 */
	readonly held: boolean;
};

/** objectAt 으로 내놓은 물체는 이만큼 띄워 물어 모은다(논리 px) */
const GRID = 40;

/** 같은 값끼리 모은다 */
const grouped = <T>(items: readonly T[], key: (item: T) => string): T[][] => [...Map.groupBy(items, key).values()];
const others = (count: number): string => (count > 1 ? `. 이런 물체가 ${count - 1}개 더 있다` : '');
const called = ({ name, id }: NamedLabel): string => (name === null ? '이름 없는 물체' : `물체 「${name}」${id === null ? '' : ` ${id}번`}`);

/** 이름과 번호가 같은데 서로 어긋나게 적은 칸 하나. 한쪽에만 적은 것은 어긋난 것이 아니다 */
function clash(labels: readonly NamedLabel[]): string | null {
	const written = labels.flatMap(({ data, from }) => [...Object.entries(data), ...(from === null ? [] : [['덱의 자리', from]])]);
	for (const same of grouped(written, ([key]) => key)) {
		const values = [...new Set(same.map(([, value]) => value))];
		if (values.length > 1) return `${same[0][0]} ${values.slice(0, 2).join(', ')}`;
	}
	return null;
}

/** 이름 있는 물체는 이름과 번호로 하나가 정해진다. 어긋난 것을 이름마다 한 줄로 적는다. 모두 맞으면 비어 있다 */
export function namingProblems(labels: readonly NamedLabel[]): string[] {
	const named = labels.filter(({ name }) => name !== null);
	const problems = named.some(({ name }) => name === '') ? ['이름이 빈 물체가 있다. 이름을 적거나 이름표를 뗀다'] : [];
	for (const group of grouped(named.filter(({ name }) => name !== ''), ({ name }) => name ?? '')) {
		if (group.length > 1 && group.some(({ id }) => id === null)) {
			problems.push(`물체 「${group[0].name}」: 같은 이름이 여럿인데 번호가 없는 것이 있다. 물체마다 다른 번호를 붙인다`);
		}
		const clashing = grouped(group.filter(({ id }) => id !== null), ({ id }) => id ?? '').flatMap((same) => {
			const what = clash(same);
			return what === null ? [] : [`${called(same[0])}: 같은 번호에 다른 값을 적었다(${what}). 다른 물체면 번호를 달리 붙인다`];
		});
		if (clashing.length > 0) problems.push(clashing[0] + others(clashing.length));
	}
	for (const lost of grouped(labels.filter(({ held }) => !held), ({ name }) => name ?? '')) {
		problems.push(`${called(lost[0])}: 적은 자리 ${lost[0].from} 에 덱의 값이 없다${others(lost.length)}`);
	}
	return problems;
}

/**
 * 이 문서의 2D 캔버스가 비워지거나 불투명한 바탕으로 덮일 때마다 알린다. 오려 낸 자리 안에서만 지우거나 칠하면 그 밖의 그림은 남아 있다.
 * 크기를 적으면 같은 값이어도 비워진다
 */
function onWipe(wiped: (canvas: HTMLCanvasElement) => void): void {
	const clips = new WeakMap<HTMLCanvasElement, ReturnType<typeof clipping>>();
	const clipOf = (canvas: HTMLCanvasElement): ReturnType<typeof clipping> => {
		const clip = clips.get(canvas) ?? clipping();
		clips.set(canvas, clip);
		return clip;
	};
	const whole = (context: CanvasRenderingContext2D, area: readonly unknown[]): boolean => !clipOf(context.canvas).on() && covers(context, area);
	const { clearRect, fillRect, reset } = CanvasRenderingContext2D.prototype;
	Object.assign(CanvasRenderingContext2D.prototype, {
		clearRect(this: CanvasRenderingContext2D, ...area: Parameters<typeof clearRect>): void {
			if (whole(this, area)) wiped(this.canvas);
			clearRect.apply(this, area);
		},
		fillRect(this: CanvasRenderingContext2D, ...area: Parameters<typeof fillRect>): void {
			if (opaque(this) && whole(this, area)) wiped(this.canvas);
			fillRect.apply(this, area);
		},
		reset(this: CanvasRenderingContext2D): void {
			clips.delete(this.canvas);
			wiped(this.canvas);
			reset.call(this);
		}
	});
	for (const name of ['save', 'restore', 'clip'] as const) {
		const run = CanvasRenderingContext2D.prototype[name];
		Object.assign(CanvasRenderingContext2D.prototype, {
			[name](this: CanvasRenderingContext2D, ...args: unknown[]): void {
				clipOf(this.canvas).follow(name);
				Reflect.apply(run, this, args);
			}
		});
	}
	for (const name of ['width', 'height'] as const) {
		const size = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, name);
		Object.defineProperty(HTMLCanvasElement.prototype, name, {
			...size,
			set(this: HTMLCanvasElement, next: unknown) {
				clips.delete(this);
				wiped(this);
				size?.set?.call(this, next);
			}
		});
	}
}

/** 이 문서의 2D 캔버스에 붙이는 이름을 모으기 시작한다. 돌려받은 함수는 지금 선 그림의 이름을 모두 읽어 틀린 것을 한 줄씩 적는다 */
export function watchNames(standing: () => ObjectStage | null): () => string[] {
	/** 캔버스마다 마지막 그리기에서 붙인 이름 */
	let drawn = new WeakMap<HTMLCanvasElement, ObjectLabel[]>();
	/** 지금 그리는 중인 캔버스. 그리기 하나는 한 차례에 끝나므로, 다음 차례에 처음 붙인 이름은 새 그리기의 것이다 */
	const drawing = new Set<HTMLCanvasElement>();
	Object.defineProperty(CanvasRenderingContext2D.prototype, OBJECT, {
		configurable: true,
		value(this: CanvasRenderingContext2D, label: ObjectLabel, draw: () => void): void {
			// 이름 붙인 바탕이 앞의 그림을 지우기도 하므로 그린 뒤에 적는다
			draw();
			if (drawing.size === 0) queueMicrotask(() => drawing.clear());
			if (!drawing.has(this.canvas)) drawn.set(this.canvas, []);
			drawing.add(this.canvas);
			drawn.get(this.canvas)?.push(label);
		}
	});
	// 장면은 한 차례에 두 번 그리기도 한다(효과가 고친 값으로 다시 그린다). 지운 그림에 붙인 이름은 버린다
	onWipe((canvas) => {
		drawing.delete(canvas);
		drawn.delete(canvas);
	});
	const read = ({ segment: { placed: { frame: { target }, mounted } }, props, canvas }: ObjectStage): readonly NamedLabel[] => {
		const held = (from: string | null): boolean => from === null || deckPlace(props, from) !== null;
		const labelled = ({ name, id, data = {}, from }: ObjectLabel): NamedLabel =>
			({ name: name.trim(), id: id === undefined ? null : String(id), data: labelData(data), from: from ?? null, held: held(from ?? null) });
		const elements = [...target.querySelectorAll('[data-object], [data-object-from]')].filter(seen).map((element): NamedLabel => {
			const from = element.getAttribute('data-object-from');
			return { name: element.getAttribute('data-object')?.trim() ?? null, id: element.getAttribute('data-object-id') || null, data: writtenData(element), from, held: held(from) };
		});
		const painted = canvasesIn(target).flatMap((one) => drawn.get(one) ?? []).map(labelled);
		drawn = new WeakMap();
		// 같은 물체를 여러 점에서 만나므로 한 번만 센다
		const met = new Map<string, NamedLabel>();
		for (let y = GRID / 2; y < canvas.height; y += GRID) {
			for (let x = GRID / 2; x < canvas.width; x += GRID) {
				const object = mounted.objectAt?.(x, y);
				if (!object) continue;
				const label = labelled(object);
				met.set(JSON.stringify(label), label);
			}
		}
		return [...elements, ...painted, ...met.values()];
	};
	return () => {
		const on = standing();
		return on === null ? [] : namingProblems(read(on));
	};
}
