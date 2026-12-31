/** 테마의 글꼴·색·레이아웃을 세대에 실린 테마 CSS에서 읽는다. 값은 무대와 크기와 뿌리가 같은 빈 문서에 걸고 브라우저가 계산한 것을 쓴다. */

/** missing은 테마가 정하지 않은 값이고 invalid는 그 속성에 쓸 수 없는 값이다. 어느 쪽도 다른 값으로 바꿔 보이지 않는다. */
export type SpecValue =
	| { state: 'read'; text: string }
	| { state: 'missing' }
	| { state: 'invalid'; text: string };

/** 글꼴 파일이 맡는 굵기. 한 파일이 여러 굵기를 담으면 low와 high가 다르다. unread는 수로 읽지 못한 선언이다. */
export type FaceWeight = { low: number; high: number } | { unread: string };
/** 테마가 싣는 글꼴 파일 하나 */
export type FontFace = { family: string; file: string; weight: FaceWeight };
/** 글꼴 역할 하나. families는 앞에서부터 쓰이는 차례다. */
export type SpecFont = { value: SpecValue; families: { name: string; supply: 'theme' | 'device' }[]; faces: FontFace[] };
/** 요청한 굵기를 그릴 때 쓰는 것. device는 기기의 글꼴이라 굵기를 알 수 없다. */
export type DrawnWeight =
	| { from: 'file'; weight: number }
	| { from: 'nearest'; weight: number }
	| { from: 'thickened'; weight: number }
	| { from: 'device' }
	| { from: 'unread'; text: string };

/** 테마로 그리는 화면의 크기 */
export type Canvas = { w: number; h: number };

export type ThemeSpec = {
	fonts: { heading: SpecFont; body: SpecFont; mono: SpecFont };
	/** 계약 이름마다 읽은 값 */
	value: (name: SpecName) => SpecValue;
};

const PROBES = {
	margin: ['--layout-margin-top', '--layout-margin-bottom', '--layout-margin-left', '--layout-margin-right', '--layout-title-top'],
	gap: ['--layout-title-gap', '--layout-column-gap'],
	offset: ['--layout-source-bottom', '--layout-page-number-bottom'],
	size: ['--font-size-3xl', '--font-size-xl', '--font-size-md', '--font-size-base', '--font-subtitle', '--font-body-small', '--font-number-huge',
		'--layout-source-font-size', '--chart-label-font-size', '--chart-tick-font-size', '--chart-legend-font-size'],
	limit: ['--layout-title-max-width'],
	color: ['--color-text-primary', '--color-text-secondary', '--color-text-muted', '--color-slide-bg', '--color-surface', '--color-border',
		'--color-accent', '--color-accent-light', '--color-accent-muted', '--color-success', '--color-success-bg', '--color-danger', '--color-danger-bg',
		'--chart-series-1', '--chart-series-2', '--chart-series-3', '--chart-series-4', '--chart-series-5', '--chart-series-6',
		'--chart-highlight-color', '--chart-axis-color', '--chart-grid-color', '--chart-label-color', '--chart-tick-color'],
	weight: ['--font-weight-title', '--font-weight-subtitle', '--font-weight-body', '--font-weight-light', '--font-weight-normal',
		'--font-weight-medium', '--font-weight-semibold', '--font-weight-bold', '--font-weight-extrabold'],
	leading: ['--leading-title-hero', '--leading-title-content', '--leading-normal', '--leading-snug', '--list-line-height'],
	tracking: ['--tracking-title-hero', '--tracking-title-content', '--tracking-tight'],
	align: ['--layout-title-align', '--layout-source-align', '--layout-page-number-align'],
	count: ['--layout-columns']
} as const;
type Kind = keyof typeof PROBES;
export type SpecName = (typeof PROBES)[Kind][number];

/** 값의 갈래마다 템플릿이 그 값을 쓰는 CSS 속성. 다른 속성으로 재면 쓸 수 없는 값도 통과한다(auto는 폭이지만 글자 크기가 아니다). */
const PROPERTY = {
	margin: 'padding-top', gap: 'row-gap', offset: 'bottom', size: 'font-size', limit: 'max-width', color: 'color', weight: 'font-weight', leading: 'line-height', tracking: 'letter-spacing', align: 'text-align', count: 'column-count'
} as const satisfies Record<Kind, string>;

/** 화면에 적는 글. 읽지 못한 값은 그 상태를 적는다. */
const unreadable = (text: string): string => `읽을 수 없는 값 (${text})`;
export const specText = (value: SpecValue): string =>
	value.state === 'read' ? value.text : value.state === 'missing' ? '정하지 않음' : unreadable(value.text);

const ALIGNS: Readonly<Record<string, string>> = { start: '왼쪽', left: '왼쪽', center: '가운데', end: '오른쪽', right: '오른쪽' };
export const alignText = (value: SpecValue): string => (value.state === 'read' && ALIGNS[value.text]) || specText(value);

/** 굵기의 글을 수로 바꾼다. normal과 bold는 400과 700이다 */
export const weightOf = (word: string): number => word === 'normal' ? 400 : word === 'bold' ? 700 : Number(word);

/**
 * 어느 자리에서 써도 같은 값인지. 글자 크기·글꼴·화면·컨테이너를 따르는 단위는 자리마다 달라 여기서 셈하면 틀린 값이 된다. 늘 같은 단위와
 * 셈 함수를 지우고도 글자가 남으면 자리를 따르는 값으로 본다. 모르는 단위도 그쪽으로 친다.
 */
export const isFixed = (raw: string): boolean => !/[a-z%]/.test(raw.toLowerCase().replace(/\/\*.*?\*\//gs, '')
	.replace(/\b(?:calc|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)\(/g, '(')
	.replace(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px|cm|mm|q|in|pt|pc)?(?![a-z\d.])/g, ' '));

/** 글꼴 파일이 선언한 굵기를 읽는다. 하나나 범위이고, 적지 않으면 normal이다. weigh는 식 하나를 셈하며 셈하지 못하면 null이다. */
export function faceWeight(declared: string, weigh: (part: string) => number | null): FaceWeight {
	let depth = 0;
	const parts = [''];
	for (const letter of declared.trim() || 'normal') {
		depth += letter === '(' ? 1 : letter === ')' ? -1 : 0;
		if (depth || /\S/.test(letter)) parts[parts.length - 1] += letter;
		else if (parts.at(-1)) parts.push('');
	}
	const read = parts.map((part) => {
		const plain = weightOf(part);
		return Number.isFinite(plain) ? plain : isFixed(part) ? weigh(part) : null;
	});
	const weights = read.filter((weight): weight is number => weight !== null && Number.isFinite(weight));
	if (weights.length !== read.length || weights.length > 2) return { unread: declared };
	return { low: Math.min(...weights), high: Math.max(...weights) };
}

const unquoted = (family: string): string => family.trim().replace(/^(["'])(.*)\1$/, '$2');

/** 파일 이름에서 굵기와 하위 집합 표시를 뗀 글꼴 이름. 한글과 라틴 파일의 이름이 다르면 함께 적고, 파일이 없으면 빈 글이다. */
export function fontName(files: readonly string[]): string {
	const names = new Set(files.map((file) => (file.split('.')[0] ?? '')
		.replace(/[-_]\d?(?:thin|(?:extra|ultra|semi|demi)?-?(?:light|bold)|regular|normal|book|medium|black|heavy|italic|variable|vf|[1-9]00)+$/i, '')));
	return [...names].filter(Boolean).join(', ');
}

/**
 * CSS 글꼴 맞추기의 차례로 고르는 굵기(CSS Fonts 4의 font-weight 단계). 400–500을 요청하면 500까지의 굵은 쪽, 가는 쪽, 더 굵은 쪽의 차례이고, 그보다
 * 가늘면 가는 쪽부터, 굵으면 굵은 쪽부터 찾는다. Chromium은 600 이상을 요청받고 600보다 가는 파일을 고르면 획을 덧그린다.
 */
export function drawnWeight(supplied: readonly FaceWeight[], asked: number): DrawnWeight {
	if (!supplied.length) return { from: 'device' };
	const faces: { low: number; high: number }[] = [];
	for (const weight of supplied) {
		// 굵기를 모르는 파일이 섞이면 어느 파일을 고를지 알 수 없다.
		if ('unread' in weight) return { from: 'unread', text: weight.unread };
		faces.push(weight);
	}
	if (faces.some(({ low, high }) => low <= asked && asked <= high)) return { from: 'file', weight: asked };
	const lighter = faces.filter(({ high }) => high < asked).map(({ high }) => high).sort((a, b) => b - a);
	const heavier = faces.filter(({ low }) => low > asked).map(({ low }) => low).sort((a, b) => a - b);
	const middle = asked >= 400 && asked <= 500 ? heavier.filter((weight) => weight <= 500) : [];
	const order = asked > 500 ? [...heavier, ...lighter] : [...middle, ...lighter, ...heavier];
	const weight = order[0] ?? asked;
	return { from: asked >= 600 && weight < 600 ? 'thickened' : 'nearest', weight };
}

/** 굵기를 무엇으로 그리는지 적는 글 */
export function drawnText(drawn: DrawnWeight): string {
	if (drawn.from === 'device') return '기기 글꼴에 따라 다름';
	if (drawn.from === 'unread') return unreadable(drawn.text);
	if (drawn.from === 'file') return `${drawn.weight} 파일`;
	return drawn.from === 'nearest' ? `${drawn.weight} 파일로 대신` : `${drawn.weight} 파일을 굵게`;
}

/** 테마에 든 글꼴 파일의 굵기 */
export const facesText = ({ value, faces }: SpecFont): string =>
	value.state !== 'read' ? '–' : faces.length
		? [...new Set(faces.map(({ weight }) => 'unread' in weight ? unreadable(weight.unread)
			: weight.low === weight.high ? `${weight.low}` : `${weight.low}–${weight.high}`))].join(', ')
		: '기기에 따라 다름';

/** 배수로 적은 줄 높이에는 그 크기에서의 px를 함께 적는다 */
export function leadingText(leading: SpecValue, size: SpecValue): string {
	const text = specText(leading);
	if (leading.state !== 'read' || size.state !== 'read' || !/^[\d.]+$/.test(leading.text) || !/^[\d.]+px$/.test(size.text)) return text;
	return `${text} (${Number((Number(leading.text) * Number.parseFloat(size.text)).toFixed(1))}px)`;
}

/** 불투명한 색은 여섯 자리, 비치는 색은 여덟 자리로 적는다. rgb로 계산되지 않는 색은 계산한 글 그대로 둔다. */
export function hexColor(computed: string): string {
	const parts = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(computed);
	if (!parts) return computed;
	const [red, green, blue, alpha] = [parts[1], parts[2], parts[3], parts[4] ?? '1'].map(Number);
	const channels = [red, green, blue, ...(alpha < 1 ? [alpha * 255] : [])];
	return '#' + channels.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('');
}

function readFaces(css: string, weigh: (part: string) => number | null): FontFace[] {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	return [...sheet.cssRules].flatMap((rule) => {
		if (!(rule instanceof CSSFontFaceRule)) return [];
		const url = /url\(\s*(["']?)(.*?)\1\s*\)/.exec(rule.style.getPropertyValue('src'))?.[2] ?? '';
		return [{
			family: unquoted(rule.style.getPropertyValue('font-family')), file: url.split(/[?#]/)[0]?.split('/').at(-1) ?? '',
			weight: faceWeight(rule.style.getPropertyValue('font-weight'), weigh)
		}];
	});
}

/** 값을 읽는 문서에서는 글을 그리지 않는다. 글꼴 선언을 남기면 그 문서에 없는 주소로 파일을 부른다. */
function dropFaces(sheet: CSSStyleSheet): void {
	for (let at = sheet.cssRules.length - 1; at >= 0; at--) {
		if (sheet.cssRules[at]?.cssText.startsWith('@font-face')) sheet.deleteRule(at);
	}
}

/** 캔버스와 크기가 같은 빈 문서. 화면의 스타일과 섞이지 않고, 화면 비율에 따라 바뀌는 CSS도 무대에서와 같게 정해진다. */
function canvasDocument({ w, h }: Canvas): Promise<HTMLIFrameElement> {
	const frame = document.createElement('iframe');
	frame.srcdoc = '<!doctype html><html><head></head><body></body></html>';
	frame.inert = true;
	frame.tabIndex = -1;
	frame.setAttribute('aria-hidden', 'true');
	frame.style.cssText = `position: fixed; top: 0; right: 100%; width: ${w}px; height: ${h}px; max-width: none; border: 0; visibility: hidden; pointer-events: none;`;
	return new Promise((resolve, reject) => {
		frame.onload = () => resolve(frame);
		frame.onerror = reject;
		document.body.append(frame);
	});
}

/** 계산한 값을 그 자리의 글자 크기에 견준다. 두 크기에서 똑같이 늘면 배수이고 그대로면 길이다. */
function leadingOf(measure: (size: number) => string): string {
	const [small, large] = [measure(100), measure(200)].map(Number.parseFloat);
	if (!Number.isFinite(small) || !Number.isFinite(large)) return measure(100);
	return small === large ? `${small}px` : String(Number((small / 100).toFixed(4)));
}

/** 문서는 읽는 동안에만 두고, 끝나면 흔적을 남기지 않는다. */
export async function readThemeSpec(css: string, theme: string, canvas: Canvas): Promise<ThemeSpec> {
	const frame = await canvasDocument(canvas);
	try {
		const inner = frame.contentDocument;
		const view = frame.contentWindow;
		if (!inner || !view) throw new Error('테마의 값을 읽을 문서를 열지 못했다');
		const style = inner.createElement('style');
		style.textContent = css;
		inner.head.append(style);
		if (style.sheet) dropFaces(style.sheet);
		const root = inner.createElement('div');
		root.className = 'ph-theme';
		root.dataset.theme = theme;
		const probe = inner.createElement('i');
		root.append(probe);
		inner.body.append(root);
		const declared = view.getComputedStyle(root);
		const drawn = view.getComputedStyle(probe);
		const faces = readFaces(css, (part) => {
			probe.style.cssText = `font-weight: ${part}`;
			return probe.style.fontWeight ? Number(drawn.fontWeight) : null;
		});
		const read = (name: string, property: string): SpecValue => {
			const raw = declared.getPropertyValue(name).trim();
			if (!raw) return { state: 'missing' };
			if (!CSS.supports(property, raw)) return { state: 'invalid', text: raw };
			const measure = (size: number) => {
				probe.style.cssText = `position: absolute; font-size: ${size}px; ${property}: var(${name})`;
				return drawn.getPropertyValue(property);
			};
			if (property === 'color') return { state: 'read', text: hexColor(measure(100)) };
			if (property === 'font-weight') return { state: 'read', text: measure(100) };
			// 자리마다 달라지는 값은 계산한 px 대신 적은 식을 보인다. none처럼 수가 없는 값도 적은 그대로가 뜻이다.
			if (!isFixed(raw)) return { state: 'read', text: raw };
			// 배수와 단 수는 식으로 적었을 때만 셈한 값으로 바꾼다.
			if (property === 'line-height') return { state: 'read', text: raw.includes('(') ? leadingOf(measure) : raw };
			if (property === 'letter-spacing' && !raw.includes('(')) return { state: 'read', text: raw };
			return { state: 'read', text: measure(100) };
		};
		const values = new Map<string, SpecValue>();
		for (const [kind, property] of Object.entries(PROPERTY)) {
			for (const [group, names] of Object.entries(PROBES)) {
				if (group === kind) for (const name of names) values.set(name, read(name, property));
			}
		}
		const fontOf = (name: string): SpecFont => {
			const value = read(name, 'font-family');
			if (value.state !== 'read') return { value, families: [], faces: [] };
			const list = value.text.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(unquoted);
			const first = list[0];
			return {
				value,
				families: list.map((family) => {
					const own = faces.filter((face) => face.family === family);
					return { name: own.length ? fontName(own.map(({ file }) => file)) || family : family, supply: own.length ? 'theme' : 'device' };
				}),
				faces: faces.filter(({ family }) => family === first).sort((a, b) => ('low' in a.weight ? a.weight.low : Infinity) - ('low' in b.weight ? b.weight.low : Infinity))
			};
		};
		return {
			fonts: { heading: fontOf('--font-heading'), body: fontOf('--font-sans'), mono: fontOf('--font-mono') },
			value: (name) => values.get(name) ?? { state: 'missing' }
		};
	} finally {
		frame.remove();
	}
}
