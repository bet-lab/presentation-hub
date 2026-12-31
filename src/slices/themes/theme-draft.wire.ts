const lengths = [
	['--layout-margin-left', '왼쪽 여백'], ['--layout-margin-right', '오른쪽 여백'],
	['--layout-margin-top', '위 여백'], ['--layout-margin-bottom', '아래 여백'],
	['--font-size-3xl', '표지 제목 크기'], ['--font-size-xl', '슬라이드 제목 크기'],
	['--font-size-base', '본문 크기'], ['--font-size-md', '요점 크기']
] as const;
const colors = [
	['--color-text-primary', '기본 글자색'], ['--color-slide-bg', '슬라이드 배경색'], ['--color-accent', '강조색']
] as const;
const fonts = [['--font-heading', '제목 글꼴'], ['--font-sans', '본문 글꼴']] as const;
export const fields = [...lengths, ...fonts, ...colors];
export type DraftName = (typeof fields)[number][0];
export type Input = Partial<Record<DraftName, string>>;

type Canvas = { w: number; h: number };
const minSize = 8;
const minSpace = 16;

type Amount = { size: number; length: boolean };
/** 부호는 바로 뒤의 수에 붙는다. 띄어 쓰지 않은 덧셈은 CSS에서도 식이 아니다 */
const TOKEN = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:[a-z%][a-z\d%-]*)?|[a-z-]+\(|[-+*/(),]|\S/g;
const NUMBER = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([a-z%][a-z\d%-]*)?$/;

/** 캔버스만으로 정할 수 있는 길이만 환산한다. 글꼴이나 부모에 따른 길이와 모르는 함수가 든 식은 실제 무대에서 확인한다. */
function marginPixels(text: string, canvas: Canvas): number | null {
	const units = new Map([['px', 1], ['in', 96], ['cm', 96 / 2.54], ['mm', 96 / 25.4], ['q', 96 / 101.6], ['pt', 96 / 72], ['pc', 16],
		['vw', canvas.w / 100], ['vh', canvas.h / 100]]);
	const rest = text.toLowerCase().replace(/\/\*.*?\*\//gs, ' ').match(TOKEN) ?? [];
	/** 괄호 안의 식을 쉼표로 나눠 닫는 괄호까지 읽는다 */
	const inside = (): Amount[] | null => {
		const parts: Amount[] = [];
		for (;;) {
			const part = sum();
			const end = rest.shift();
			if (!part || (end !== ',' && end !== ')')) return null;
			parts.push(part);
			if (end === ')') return parts;
		}
	};
	const single = (): Amount | null => {
		const token = rest.shift() ?? '';
		const [, digits, unit] = NUMBER.exec(token) ?? [];
		if (digits !== undefined) {
			const scale = unit === undefined ? 1 : units.get(unit);
			return scale === undefined ? null : { size: Number(digits) * scale, length: unit !== undefined };
		}
		const count = { '(': 1, 'calc(': 1, 'min(': 0, 'max(': 0, 'clamp(': 3 }[token];
		const parts = count === undefined ? null : inside();
		if (!parts || (count && parts.length !== count) || parts.some(({ length }) => length !== parts[0].length)) return null;
		const sizes = parts.map(({ size }) => size);
		const size = token === 'min(' ? Math.min(...sizes) : token === 'max(' ? Math.max(...sizes)
			: token === 'clamp(' ? Math.max(sizes[0], Math.min(sizes[1], sizes[2])) : sizes[0];
		return { size, length: parts[0].length };
	};
	const product = (): Amount | null => {
		let left = single();
		while (left && (rest[0] === '*' || rest[0] === '/')) {
			const by = rest.shift();
			const right = single();
			if (!right || (right.length && (left.length || by === '/'))) return null;
			left = { size: by === '*' ? left.size * right.size : left.size / right.size, length: left.length || right.length };
		}
		return left;
	};
	const sum = (): Amount | null => {
		let left = product();
		while (left && (rest[0] === '+' || rest[0] === '-')) {
			const sign = rest.shift() === '+' ? 1 : -1;
			const right = product();
			if (!right || right.length !== left.length) return null;
			left = { size: left.size + sign * right.size, length: left.length };
		}
		return left;
	};
	const bare = !text.includes('(');
	const all = single();
	return all && !rest.length && (all.length || (bare && all.size === 0)) && Number.isFinite(all.size) && all.size >= 0 ? all.size : null;
}

/** 초안에는 입력한 글을 그대로 둔다. 미리보기에는 스펙에서 아는 이름 중 검사한 값만 넘긴다. */
export function draftValues(
	input: Input, canvas: Canvas, original: (key: DraftName) => string, choices: readonly string[]
) {
	const values: Input = {};
	const errors: Input = {};
	const notices: Input = {};
	// 새 원본과 같아진 입력은 남겨 두되, 원본 위에 다시 덧씌우지 않는다.
	const edited = (name: DraftName) => input[name] !== undefined && input[name] !== original(name).replace(/^([\d.]+)px$/, '$1') ? input[name] : undefined;
	for (const [name] of lengths) {
		const raw = edited(name);
		if (raw === undefined) continue;
		const n = Number(raw);
		const size = name.startsWith('--font-');
		if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw.trim()) || !Number.isFinite(n) || (size && (n < minSize || n > canvas.h))) {
			errors[name] = size ? `글자 크기는 ${minSize}px 이상 ${canvas.h}px 이하로 입력하세요.` : '0 이상의 수를 입력하세요.';
		} else values[name] = n + 'px';
	}
	for (const [a, b, limit] of [
		['--layout-margin-left', '--layout-margin-right', canvas.w],
		['--layout-margin-top', '--layout-margin-bottom', canvas.h]
	] as const) {
		const px = (name: typeof a | typeof b) => marginPixels(values[name] ?? original(name), canvas);
		const first = px(a);
		const second = px(b);
		for (const key of [a, b]) {
			if (values[key] === undefined) continue;
			if (first === null || second === null) {
				notices[key] = '반대쪽 여백을 픽셀로 환산할 수 없어 남는 공간을 확인할 수 없습니다. 미리보기에서 확인하세요.';
			} else if (limit - first - second < minSpace) {
				errors[key] = `양쪽 여백 사이에 ${minSpace}px 이상 남겨 주세요.`;
				delete values[key];
			}
		}
	}
	for (const [name] of fonts) {
		const raw = edited(name);
		if (raw === undefined) continue;
		if (choices.includes(raw)) values[name] = raw;
		else errors[name] = '현재 테마에 없는 글꼴입니다. 다른 글꼴을 고르세요.';
	}
	for (const [name] of colors) {
		const color = edited(name)?.trim();
		if (color === undefined) continue;
		if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(color)) errors[name] = '# 뒤에 6자리 또는 8자리 색상 코드를 입력하세요.';
		else if (name === '--color-slide-bg' && color.length === 9 && !/ff$/i.test(color)) errors[name] = '불투명한 배경색을 입력하세요.';
		else values[name] = color;
	}
	return { values, errors, notices };
}
