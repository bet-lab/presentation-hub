import { specText, type Canvas, type SpecName, type ThemeSpec } from './theme-spec.client.ts';

const lengths = [
	['--layout-margin-left', '왼쪽 여백'], ['--layout-margin-right', '오른쪽 여백'],
	['--layout-margin-top', '위 여백'], ['--layout-margin-bottom', '아래 여백'],
	['--font-size-3xl', '표지 제목 크기'], ['--font-size-xl', '슬라이드 제목 크기'],
	['--font-size-base', '본문 크기'], ['--font-size-md', '요점 크기']
] as const satisfies readonly (readonly [SpecName, string])[];
const colors = [
	['--color-text-primary', '기본 글자색'], ['--color-slide-bg', '슬라이드 배경색'], ['--color-accent', '강조색']
] as const satisfies readonly (readonly [SpecName, string])[];
const fonts = [['--font-heading', '제목 글꼴'], ['--font-sans', '본문 글꼴']] as const;
export const fields = [...lengths, ...fonts, ...colors];
export type DraftName = (typeof fields)[number][0];
export type Input = Partial<Record<DraftName, string>>;
export type Draft = { source: string; input: Input; original?: ThemeSpec };

/** 글꼴 하나를 고르면 해당 역할의 대체 글꼴까지 함께 쓴다. */
export function fontChoices(spec: ThemeSpec) {
	const options = (['heading', 'body', 'mono'] as const).flatMap((role) => {
		const { value, families } = spec.fonts[role];
		const label = { heading: '제목', body: '본문', mono: '고정폭' }[role];
		const name = families[0]?.name ?? specText(value);
		return value.state === 'read' ? [{ value: value.text, name, label: label + ' · ' + name }] : [];
	});
	// 두 역할이 같은 글꼴과 대체 순서를 쓰면 어느 쪽을 골라도 같다.
	return options.filter((item, index) => options.findIndex((other) => other.value === item.value) === index)
		.map((item) => options.some((other) => other !== item && other.value === item.value) ? { ...item, label: item.name } : item);
}

export function originalValue(spec: ThemeSpec, name: DraftName) {
	if (name === '--font-heading' || name === '--font-sans') return specText(spec.fonts[name === '--font-heading' ? 'heading' : 'body'].value);
	return specText(spec.value(name));
}

export function inputValue(spec: ThemeSpec, name: DraftName) {
	return originalValue(spec, name).replace(/^([\d.]+)px$/, '$1');
}

/** 초안에는 입력한 글을 그대로 둔다. 미리보기에는 스펙에서 아는 이름 중 검사한 값만 넘긴다. */
export function previewValues(input: Input, spec: ThemeSpec, canvas: Canvas) {
	const values: Input = {};
	const errors: Input = {};
	for (const [name] of lengths) {
		const raw = input[name];
		if (raw === undefined) continue;
		const n = Number(raw);
		const size = name.startsWith('--font-');
		if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw.trim()) || !Number.isFinite(n) || (size && (n <= 0 || n > canvas.h))) {
			errors[name] = size ? `0보다 크고 ${canvas.h} 이하인 수를 입력하세요.` : '0 이상의 수를 입력하세요.';
		} else values[name] = n + 'px';
	}
	for (const [a, b, limit] of [
		['--layout-margin-left', '--layout-margin-right', canvas.w],
		['--layout-margin-top', '--layout-margin-bottom', canvas.h]
	] as const) {
		const px = (name: typeof a | typeof b) => Number.parseFloat(values[name] ?? originalValue(spec, name)) || 0;
		if (px(a) + px(b) >= limit) {
			for (const key of [a, b]) if (values[key] !== undefined) {
				errors[key] = `양쪽 여백의 합이 ${limit}px보다 작아야 합니다.`;
				delete values[key];
			}
		}
	}
	for (const [name] of fonts) {
		const raw = input[name];
		if (raw === undefined) continue;
		if (fontChoices(spec).some((choice) => choice.value === raw)) values[name] = raw;
		else errors[name] = '현재 테마에 없는 글꼴입니다. 다른 글꼴을 고르세요.';
	}
	for (const [name] of colors) {
		const raw = input[name];
		if (raw === undefined) continue;
		if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(raw)) values[name] = raw;
		else errors[name] = '# 뒤에 6자리 또는 8자리 색상 코드를 입력하세요.';
	}
	return { values, errors };
}
