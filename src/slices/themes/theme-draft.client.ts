import { specText, type Canvas, type ThemeSpec } from './theme-spec.client.ts';

import { draftValues, type DraftName, type Input } from './theme-draft.wire.ts';
export { fields, type DraftName, type Input } from './theme-draft.wire.ts';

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

export function previewValues(input: Input, spec: ThemeSpec, canvas: Canvas) {
	return draftValues(input, canvas, (name) => originalValue(spec, name), fontChoices(spec).map(({ value }) => value));
}
