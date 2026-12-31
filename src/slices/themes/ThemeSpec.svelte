<!-- 테마가 정한 글꼴·크기·색·레이아웃의 기본값. 읽지 못한 값은 다른 값으로 채우지 않고 그 상태를 적는다. -->
<script lang="ts">
	import { languageName, languagesText, specimenLanguage } from './specimen-layouts.values.ts';
	import {
		alignText, drawnText, drawnWeight, facesText, leadingText, specText, weightOf, type SpecFont, type SpecName, type ThemeSpec
	} from './theme-spec.client.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let { theme, spec }: { theme: ThemeMeta; spec: ThemeSpec } = $props();
	const text = (name: SpecName) => specText(spec.value(name));
	const align = (name: SpecName) => alignText(spec.value(name));
	const languages = $derived(languagesText(theme) || `적지 않음 (견본은 ${languageName(specimenLanguage(theme))})`);

	const fonts = $derived([['제목', spec.fonts.heading], ['본문', spec.fonts.body], ['고정폭', spec.fonts.mono]] as const);
	const fontText = ({ value, families }: SpecFont) => value.state === 'read' ? families[0]?.name ?? value.text : specText(value);
	const suppliers = { theme: '테마에 포함', device: '기기 글꼴' };

	/** heading이나 body가 거짓이면 그 굵기를 그 글꼴로 그리지 않는다 */
	const weights: readonly { label: string; name: SpecName; heading: boolean; body: boolean }[] = [
		{ label: '제목', name: '--font-weight-title', heading: true, body: false },
		{ label: '부제', name: '--font-weight-subtitle', heading: false, body: true },
		{ label: '본문', name: '--font-weight-body', heading: false, body: true },
		{ label: 'light', name: '--font-weight-light', heading: true, body: true },
		{ label: 'normal', name: '--font-weight-normal', heading: true, body: true },
		{ label: 'medium', name: '--font-weight-medium', heading: true, body: true },
		{ label: 'semibold', name: '--font-weight-semibold', heading: true, body: true },
		{ label: 'bold', name: '--font-weight-bold', heading: true, body: true },
		{ label: 'extrabold', name: '--font-weight-extrabold', heading: true, body: true }
	];

	type Size = { label: string; size: SpecName; leading?: SpecName; tracking?: SpecName };
	const sizes: readonly Size[] = [
		{ label: '표지 제목', size: '--font-size-3xl', leading: '--leading-title-hero', tracking: '--tracking-title-hero' },
		{ label: '슬라이드 제목', size: '--font-size-xl', leading: '--leading-title-content', tracking: '--tracking-title-content' },
		{ label: '부제', size: '--font-subtitle', leading: '--leading-normal' },
		{ label: '요점', size: '--font-size-md', leading: '--list-line-height' },
		{ label: '본문', size: '--font-size-base', leading: '--leading-normal' },
		{ label: '그림 설명', size: '--font-body-small', leading: '--leading-normal' },
		{ label: '큰 숫자', size: '--font-number-huge', leading: '--leading-snug', tracking: '--tracking-tight' },
		{ label: '차트 축 이름', size: '--chart-label-font-size', leading: '--leading-snug' },
		{ label: '차트 눈금', size: '--chart-tick-font-size', leading: '--leading-snug' },
		{ label: '차트 범례', size: '--chart-legend-font-size', leading: '--leading-snug' },
		{ label: '출처', size: '--layout-source-font-size' }
	];

	const palettes: readonly { title: string; colors: readonly (readonly [string, SpecName])[] }[] = [
		{ title: '글자', colors: [['기본 글자', '--color-text-primary'], ['보조 글자', '--color-text-secondary'], ['옅은 글자', '--color-text-muted']] },
		{ title: '바탕', colors: [['슬라이드 배경', '--color-slide-bg'], ['면', '--color-surface'], ['테두리', '--color-border']] },
		{ title: '강조', colors: [['강조', '--color-accent'], ['강조 배경', '--color-accent-light'], ['흐린 강조', '--color-accent-muted']] },
		{ title: '상태', colors: [['좋음', '--color-success'], ['좋음 배경', '--color-success-bg'], ['나쁨', '--color-danger'], ['나쁨 배경', '--color-danger-bg']] },
		{ title: '차트 계열', colors: [['계열 1', '--chart-series-1'], ['계열 2', '--chart-series-2'], ['계열 3', '--chart-series-3'],
			['계열 4', '--chart-series-4'], ['계열 5', '--chart-series-5'], ['계열 6', '--chart-series-6']] },
		{ title: '차트 선과 글자', colors: [['강조 계열', '--chart-highlight-color'], ['축', '--chart-axis-color'], ['눈금선', '--chart-grid-color'],
			['축 이름', '--chart-label-color'], ['눈금 글자', '--chart-tick-color']] }
	];

	const layout = $derived<readonly { label: string; value: string; scope: string }[]>([
		{ label: '위 여백', value: text('--layout-margin-top'), scope: '표지와 큰 숫자처럼 위쪽에 제목 줄이 없는 템플릿' },
		{ label: '좌우 여백', value: `왼쪽 ${text('--layout-margin-left')}, 오른쪽 ${text('--layout-margin-right')}`, scope: '모든 템플릿' },
		{ label: '아래 여백', value: text('--layout-margin-bottom'), scope: '모든 템플릿' },
		{ label: '제목 위치', value: `위에서 ${text('--layout-title-top')}, ${align('--layout-title-align')}`, scope: '제목이 있는 템플릿. 표지와 큰 숫자는 좌우 맞춤만 따름' },
		{ label: '제목 최대 폭', value: text('--layout-title-max-width'), scope: '제목이 있는 템플릿' },
		{ label: '제목 아래 간격', value: text('--layout-title-gap'), scope: '제목 아래에 본문이 있는 템플릿' },
		{ label: '단 수', value: spec.value('--layout-columns').state === 'read' ? text('--layout-columns') + '단' : text('--layout-columns'),
			scope: '기본 템플릿은 이 값을 쓰지 않음. ‘두 단’ 템플릿은 언제나 2단' },
		{ label: '단 간격', value: text('--layout-column-gap'), scope: '‘두 단’ 템플릿' },
		{ label: '출처', value: `아래에서 ${text('--layout-source-bottom')}, ${align('--layout-source-align')}`, scope: '출처를 적은 슬라이드' },
		{ label: '쪽 번호', value: `아래에서 ${text('--layout-page-number-bottom')}, ${align('--layout-page-number-align')}`, scope: '쪽 번호를 보이는 슬라이드' }
	]);
</script>

{#snippet drawn(font: SpecFont, name: SpecName, used: boolean)}
	{@const value = spec.value(name)}
	{#if !used || value.state !== 'read'}
		<td class="text-muted-foreground">–</td>
	{:else}
		{@const result = drawnWeight(font.faces.map(({ weight }) => weight), weightOf(value.text))}
		<td data-drawn={result.from} class={result.from === 'file' ? 'text-muted-foreground' : undefined}>{drawnText(result)}</td>
	{/if}
{/snippet}

<div class="@container text-xs" data-spec={theme.id}>
	<p class="mb-5 text-pretty text-muted-foreground">
		테마가 정한 기본값입니다. 덱이나 슬라이드에서 따로 바꾼 값은 나오지 않습니다. 길이는 폭 1280px 화면을 기준으로 합니다.
	</p>
	<div class="grid gap-x-10 gap-y-7 @4xl:grid-cols-2">
		<div class="column">
			<section aria-labelledby="spec-fonts">
				<h3 id="spec-fonts">글꼴</h3>
				<dl class="mb-3 flex flex-wrap gap-x-3"><dt class="font-semibold">지원 언어</dt><dd data-spec-languages>{languages}</dd></dl>
				<table>
					<thead><tr><th scope="col" class="w-14">쓰임</th><th scope="col" class="w-[30%]">글꼴</th><th scope="col" class="w-[30%]">있는 굵기</th><th scope="col">대체 순서</th></tr></thead>
					<tbody>
						{#each fonts as [label, font] (label)}
							<tr data-spec-font={label}>
								<th scope="row">{label}</th>
								<td><span class="inline-block">{fontText(font)}</span>{#if font.families[0]}<span class="block text-2xs text-muted-foreground">{suppliers[font.families[0].supply]}</span>{/if}</td>
								<td class="tabular-nums">{facesText(font)}</td>
								<td>{#each font.families.slice(1) as { name }, i (i)}{i ? ' ' : ''}<span class="inline-block">{name}{i < font.families.length - 2 ? ',' : ''}</span>{:else}없음{/each}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>
			<section aria-labelledby="spec-weights">
				<h3 id="spec-weights">굵기</h3>
				<table>
					<thead><tr><th scope="col" class="w-22">쓰임</th><th scope="col" class="w-14">요청</th><th scope="col">제목 글꼴</th><th scope="col">본문 글꼴</th></tr></thead>
					<tbody class="tabular-nums">
						{#each weights as { label, name, heading, body } (name)}
							<tr data-spec-weight={name}>
								<th scope="row">{label}</th>
								<td>{text(name)}</td>
								{@render drawn(spec.fonts.heading, name, heading)}
								{@render drawn(spec.fonts.body, name, body)}
							</tr>
						{/each}
					</tbody>
				</table>
				<p class="mt-2 text-2xs text-pretty text-muted-foreground">요청한 굵기의 글꼴 파일이 없으면 가까운 굵기로 대신하거나 획을 덧그려 굵게 보입니다.</p>
			</section>
			<section aria-labelledby="spec-sizes">
				<h3 id="spec-sizes">글자 크기</h3>
				<table>
					<thead><tr><th scope="col">쓰임</th><th scope="col" class="number w-[18%]">크기</th><th scope="col" class="number w-[34%]">줄 높이</th><th scope="col" class="number">자간</th></tr></thead>
					<tbody class="tabular-nums">
						{#each sizes as { label, size, leading, tracking } (label)}
							<tr data-spec-size={size}>
								<th scope="row">{label}</th>
								<td class="number">{text(size)}</td>
								<td class="number">{leading ? leadingText(spec.value(leading), spec.value(size)) : '–'}</td>
								<td class="number">{tracking ? text(tracking) : '–'}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>
		</div>
		<div class="column">
			<section aria-labelledby="spec-colors">
				<h3 id="spec-colors">색</h3>
				<div class="palettes">
					{#each palettes as { title, colors } (title)}
						<div class="min-w-0">
							<h4>{title}</h4>
							<ul class="grid gap-1.5">
								{#each colors as [label, name] (name)}
									{@const value = spec.value(name)}
									<li class="flex min-w-0 items-center gap-2" data-spec-color={name}>
										<span class="size-6 shrink-0 border border-input" style:background-color={value.state === 'read' ? value.text : undefined}></span>
										<span class="min-w-0 flex-1">{label}</span>
										<span class="shrink-0 font-mono text-2xs text-muted-foreground">{specText(value)}</span>
									</li>
								{/each}
							</ul>
						</div>
					{/each}
				</div>
			</section>
			<section aria-labelledby="spec-layout">
				<h3 id="spec-layout">레이아웃</h3>
				<table>
					<thead><tr><th scope="col" class="w-26">항목</th><th scope="col">값</th><th scope="col">적용 범위</th></tr></thead>
					<tbody>
						{#each layout as { label, value, scope } (label)}
							<tr data-spec-layout={label}><th scope="row">{label}</th><td class="tabular-nums">{value}</td><td class="text-pretty text-muted-foreground">{scope}</td></tr>
						{/each}
					</tbody>
				</table>
			</section>
		</div>
	</div>
</div>

<style>
	.column { display: grid; align-content: start; gap: 2.25rem; min-width: 0; }
	section { min-width: 0; }
	h3 { margin-bottom: 0.625rem; font-size: var(--text-base); line-height: var(--text-base--line-height); font-weight: 700; }
	h4 { margin-bottom: 0.5rem; font-weight: 600; }
	table { width: 100%; table-layout: fixed; text-align: left; }
	thead { border-block: 1px solid var(--border); background: var(--muted); }
	th { font-weight: 600; }
	th, td { padding: 0.375rem 0.5rem; vertical-align: top; word-break: keep-all; overflow-wrap: anywhere; }
	tbody tr { border-bottom: 1px solid var(--border); }
	.number { text-align: right; }
	.palettes { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 12rem), 1fr)); gap: 1.25rem 1.5rem; }
</style>
