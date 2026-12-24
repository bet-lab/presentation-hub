<script lang="ts">
	import { tick } from 'svelte';
	import { Minus, Plus, RotateCcw } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import { patchType, pickFont, roleFont, scaleStep, type TypeRole } from './deck-type.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { submit } from './inspector.client.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import { themeFonts, weightLabel, type ThemeFonts } from './theme-fonts.client.ts';

	let { view, actions }: EditorPart = $props();
	const uid = $props.id();
	const THEME = 'theme';
	const type = $derived(view.deck.type);
	const theme = $derived(view.deck.theme);
	const css = $derived(view.generation.themes[theme]?.css);
	const scale = $derived(type?.scale ?? 1);
	let loaded = $state.raw<{ css: string | undefined; fonts: ThemeFonts | null } | null>(null);
	let retry = $state(0);
	let issue = $state('');
	// 테마를 바꾼 직후에는 앞 테마의 글꼴을 보이지 않는다.
	const fonts = $derived(loaded?.css === css ? loaded?.fonts ?? null : null);
	const failed = $derived(loaded?.css === css && !!loaded && !loaded.fonts);
	const roles: { role: TypeRole; name: string }[] = [{ role: 'title', name: '제목' }, { role: 'body', name: '본문' }];
	const roleNames = new Map([['heading', '제목 글꼴'], ['sans', '본문 글꼴'], ['mono', '고정폭 글꼴']]);
	const every = [100, 200, 300, 400, 500, 600, 700, 800, 900];

	$effect(() => {
		void retry;
		const url = css;
		const id = theme;
		const controller = new AbortController();
		const { signal } = controller;
		loaded = null;
		void (async () => {
			let next: ThemeFonts | null = null;
			try {
				const response = url === undefined ? null : await fetch(url, { signal, redirect: 'error' });
				if (response?.ok) next = themeFonts(await response.text(), id);
			} catch { /* 아래에서 읽지 못했다고 알린다 */ }
			if (!signal.aborted) loaded = { css: url, fonts: next };
		})();
		return () => controller.abort();
	});

	const change = (patch: Parameters<typeof patchType>[1]) =>
		submit({ view, actions }, { kind: 'setDeck', type: patchType(actions.current().deck.type, patch) });
	function step(direction: 1 | -1) {
		const next = scaleStep(scale, direction);
		if (next !== null) issue = change({ scale: next });
	}
	const round = '[@media(hover:none)]:size-11';
	let smaller = $state<HTMLButtonElement | null>(null);
	let larger = $state<HTMLButtonElement | null>(null);

	/** 누른 단추가 꺼지면 초점이 문서로 빠지므로 next로 옮긴다. 초점 없이 누른 때는 그대로 둔다. */
	async function press(button: HTMLElement, next: HTMLElement | null, act: () => void) {
		const held = document.activeElement === button;
		act();
		await tick();
		if (held && button.matches(':disabled')) next?.focus();
	}
</script>

<section class="grid gap-2 border-t pt-3" aria-labelledby={uid + '-title'} data-deck-type>
	<div class="flex items-center">
		<h3 id={uid + '-title'} class="mr-auto font-semibold">덱 전체 글자</h3>
		<Button variant="ghost" size="sm" class="[@media(hover:none)]:h-11" disabled={!type || !view.writable}
			onclick={(event) => press(event.currentTarget, larger, () => { issue = submit({ view, actions }, { kind: 'setDeck', type: null }); })}>
			<RotateCcw aria-hidden="true" />테마 값으로</Button>
	</div>
	<div class="grid gap-1">
		<span class="font-medium">크기</span>
		<div class="flex w-fit items-center rounded-md border border-input" role="group" aria-label="전체 글자 크기">
			<Button bind:ref={smaller} variant="ghost" size="icon" class={round} aria-label="전체 글자 작게"
				disabled={!view.writable || scaleStep(scale, -1) === null}
				onclick={(event) => press(event.currentTarget, larger, () => step(-1))}><Minus aria-hidden="true" /></Button>
			<output class="w-12 text-center tabular-nums">{Math.round(scale * 100)}%</output>
			<Button bind:ref={larger} variant="ghost" size="icon" class={round} aria-label="전체 글자 크게"
				disabled={!view.writable || scaleStep(scale, 1) === null}
				onclick={(event) => press(event.currentTarget, smaller, () => step(1))}><Plus aria-hidden="true" /></Button>
		</div>
	</div>
	{#if failed}
		<div role="status" class="flex items-center gap-2 text-warning">
			<p class="min-w-0 grow">테마의 글꼴을 읽지 못했습니다.</p>
			<Button size="sm" variant="outline" class="[@media(hover:none)]:h-11" onclick={() => retry++}>다시 읽기</Button>
		</div>
	{/if}
	{#each roles as { role, name } (role)}
		{@const choice = type?.[role]}
		{@const picked = fonts && roleFont(fonts, role, choice?.font)}
		{@const weights = picked?.family?.weights ?? every}
		<div class="fonts grid grid-cols-2 items-end gap-2">
			<InspectorChoice label={name + ' 글꼴'} name={role + '-font'} disabled={!view.writable || !fonts}
				description={picked?.missing ? '이 테마에 없는 글꼴입니다.' : null}
				options={[{ value: THEME, label: '테마 글꼴' }, ...(fonts?.families ?? []).map((family) => ({ value: family.name, label: family.label }))]}
				value={(picked ? picked.value : choice?.font) ?? THEME} fallback={roleNames.get(choice?.font ?? '') ?? choice?.font}
				choose={(next) => fonts ? change({ [role]: pickFont(fonts, role, choice, next === THEME ? null : next) }) : '테마의 글꼴을 다시 읽으세요.'} />
			<InspectorChoice label={name + ' 굵기'} name={role + '-weight'} disabled={!view.writable || !fonts}
				options={[{ value: THEME, label: '테마 굵기' }, ...weights.map((weight) => ({ value: String(weight), label: weightLabel(weight) }))]}
				value={choice?.weight === undefined ? THEME : String(choice.weight)} fallback={choice?.weight === undefined ? undefined : weightLabel(choice.weight)}
				choose={(next) => change({ [role]: { weight: next === THEME ? null : Number(next) } })} />
		</div>
	{/each}
	{#if issue}<Field.Error>{issue}</Field.Error>{/if}
</section>

<style>
	@media (hover: none) {
		.fonts :global([data-slot='select-trigger']) { height: 2.75rem; }
	}
</style>
