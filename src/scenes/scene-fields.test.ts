import type { Component } from 'svelte';
import { expect, it } from 'vitest';
import { svelteScene, type SceneInput } from '@presentation-hub/scene-kit';
import BigNumber from './big-number/Scene.svelte';
import Chart from './chart/Scene.svelte';
import Cover from './cover/Scene.svelte';
import FullImage from './full-image/Scene.svelte';
import KeyQuestion from './key-question/Scene.svelte';
import Placeholder from './placeholder/Scene.svelte';
import Section from './section/Scene.svelte';
import Title from './title/Scene.svelte';

const text = '같은 문장';
const fields = (target: Element) => [...target.querySelectorAll('[data-object-from]')]
	.map((element) => [element.textContent, element.getAttribute('data-object-from')]);

function draw(scene: Component<SceneInput>, props: SceneInput['props'], check: (target: HTMLElement) => void): void {
	const target = document.createElement('div');
	const mounted = svelteScene(scene)(target, {
		props, progress: 1, time: 0, phase: 'active', mode: 'present', seed: 1, canvas: { width: 1280, height: 720 }
	});
	try {
		check(target);
	} finally {
		mounted.destroy();
	}
}

it.each([
	{ scene: Section, paths: ['index', 'title', 'subtitle'] },
	{ scene: Cover, paths: ['title', 'subtitle', 'speaker', 'affiliation', 'date'] },
	{ scene: Title, paths: ['title'] },
	{ scene: Placeholder, paths: ['name', 'note'] },
	{ scene: FullImage, paths: ['caption'] },
	{ scene: BigNumber, paths: ['value', 'unit', 'description'] }
])('같은 글도 실제로 그린 원본 필드를 가리킨다 ($paths)', ({ scene, paths }) => {
	const props = Object.fromEntries(paths.map((key) => [key, text]));
	draw(scene, props, (target) => {
		expect(fields(target)).toEqual(paths.map((key) => [text, '/' + key]));
		expect(target.querySelector('[data-object], [data-object-id]')).toBeNull();
	});
});

it('핵심 질문은 글자마다 그려도 문장 하나의 원본을 가리키고 같은 머리글과 구별된다', () => {
	draw(KeyQuestion, { label: text, question: text }, (target) => {
		expect(fields(target)).toEqual([[text, '/label'], [text, '/question']]);
		const letters = [...target.querySelectorAll('.letter')];
		expect(letters.length).toBeGreaterThan(1);
		expect(letters.every((letter) => letter.closest('[data-object-from]')?.getAttribute('data-object-from') === '/question')).toBe(true);
		expect(target.querySelector('.backdrop [data-object-from]')).toBeNull();
	});
});

it('차트에서 제목과 같은 글의 범례·범주도 따로 가리키되 계산한 눈금은 그대로 둔다', () => {
	draw(Chart, { title: text, series: [text, text], categories: [text, text], values: [[2, 3], [4, 5]], showValues: true }, (target) => {
		expect(fields(target).filter(([word]) => word === text)).toEqual([
			[text, '/title'], [text, '/series/0'], [text, '/series/1'], [text, '/categories/0'], [text, '/categories/1']
		]);
		expect(target.querySelector('.tick')).toBeTruthy();
		expect(target.querySelector('.tick[data-object-from], text.value[data-object-from]')).toBeNull();
		expect([...target.querySelectorAll('[data-object]')].map((element) => [
			element.getAttribute('data-object'), element.getAttribute('data-object-id'), element.getAttribute('data-object-from')
		])).toEqual([
			['막대', '1-1', '/values/0/0'], ['막대', '1-2', '/values/0/1'],
			['막대', '2-1', '/values/1/0'], ['막대', '2-2', '/values/1/1']
		]);
	});
});
