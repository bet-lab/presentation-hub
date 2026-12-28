<!-- 원본과 태그는 폼을 열 때 함께 받는다. 목록 알림이나 세대 갱신은 편집 중인 범위를 바꾸지 않는다. -->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import { mediaUrl } from './pictures.client.ts';
	import { readAssetSelection } from './asset.wire.ts';
	import { choices, cropRect, names, saveAsset, type Snapshot } from './asset-screen.client.ts';

	let { source, api, writable, library, query, dirty = $bindable(), saving = $bindable(), stored = $bindable(), reload, saved }: {
		source: Snapshot; api: string; writable: boolean; library: string; query: string; dirty: boolean; saving: boolean; stored: boolean;
		reload: () => Promise<void>; saved: (id: string) => Promise<void>;
	} = $props();
	const item = untrack(() => source.item);
	const options = choices(item);
	const hintId = $props.id();
	const hint = untrack(() => new URLSearchParams(query));
	let kind = $state(options.available.find((k) => k === hint.get('kind')) ?? options.available[0]);
	let capture = $state(options.captures[Number(hint.get('capture'))] ? Number(hint.get('capture')) : 0);
	let page = $state(options.pages[Number(hint.get('page')) - 1] ? Number(hint.get('page')) : 1);
	let indices = $state<number[]>([]);
	let font = $state(options.fonts[0]?.index);
	let start = $state(0);
	let end = $state(0);
	let duration = $state(0);
	let video: HTMLVideoElement | undefined = $state();
	let image: HTMLImageElement | undefined = $state();
	let width = $state(0);
	let height = $state(0);
	let box = $state({ x: 0, y: 0, width: 0, height: 0 });
	let anchor: { id: number; x: number; y: number } | undefined = $state();
	let drag = $state<typeof box>();
	const rect = $derived(drag ?? box);
	let title = $state('');
	let slug = $state('');
	let firstId: string | undefined;
	let issue = $state('');
	let mediaError = $state(false);
	let attempt = $state(0);
	let composing = $state(false);
	const controller = new AbortController();
	onDestroy(() => controller.abort());

	const selection = $derived(readAssetSelection(
		kind === 'crop' ? { kind, capture, ...box } :
		kind === 'clip' ? { kind, from: start, to: end } :
		kind === 'page' ? { kind, page } :
		kind === 'palette' ? { kind, indices } : { kind, index: font }
	));
	const valid = $derived(selection && !drag && !mediaError &&
		(selection.kind !== 'crop' || (box.x + box.width <= width && box.y + box.height <= height)) &&
		(selection.kind !== 'clip' || (start < end && end <= duration)) &&
		(selection.kind !== 'page' || !!options.pages[page - 1]));
	const named = $derived(!slug || (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 244));
	/** 저장을 눌렀을 때 빠진 것. 캡처와 녹화의 범위는 그 칸 아래에 늘 적어 둔다 */
	const lack = $derived(
		kind === 'palette' && !indices.length ? '저장할 색을 고르세요.' : kind === 'font' && !selection ? '저장할 글꼴을 고르세요.'
			: !title.trim() ? '애셋 제목을 적으세요.' : !named ? '파일 이름을 고친 뒤 저장하세요.' : ''
	);
	let tried = $state(false);
	const fields = [
		{ key: 'x', text: '왼쪽' }, { key: 'y', text: '위쪽' },
		{ key: 'width', text: '너비' }, { key: 'height', text: '높이' }
	] as const;

	function resetImage(node: HTMLImageElement) {
		width = node.naturalWidth;
		height = node.naturalHeight;
		if (!box.width || !box.height) box = { x: 0, y: 0, width, height };
	}

	function point(event: PointerEvent, node: HTMLImageElement) {
		const bounds = node.getBoundingClientRect();
		return {
			x: Math.round(width * Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))),
			y: Math.round(height * Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)))
		};
	}

	function cancelDrag() {
		anchor = undefined;
		drag = undefined;
	}

	function range(event: PointerEvent) {
		if (!image || !width || saving || !writable) return;
		if (event.type === 'pointerdown') {
			if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
			event.currentTarget.setPointerCapture(event.pointerId);
			anchor = { ...point(event, image), id: event.pointerId };
		} else if (anchor?.id === event.pointerId) {
			drag = cropRect(anchor, point(event, image));
			if (event.type === 'pointerup') {
				if (drag.width && drag.height) { box = drag; dirty = true; }
				cancelDrag();
			}
		}
	}

	function toggle(index: number) {
		indices = indices.includes(index) ? indices.filter((i) => i !== index) : [...indices, index];
		dirty = true;
	}

	async function save() {
		if (saving || composing || !writable) return;
		tried = true;
		if (lack || !valid || !selection) return;
		issue = '';
		saving = true;
		const id = 'asset-' + (slug || (firstId ??= crypto.randomUUID()));
		try {
			const error = await saveAsset(api, id, source, title.trim(), selection, controller.signal);
			if (controller.signal.aborted) return;
			if (error) { issue = error; return; }
			dirty = false;
			stored = true;
			await saved(id);
		} catch {
			if (!controller.signal.aborted) issue = '저장 결과를 확인하지 못했습니다. 목록에서 ' + id + ' 항목을 확인하세요.';
		} finally {
			saving = stored = false;
		}
	}
</script>

<!-- 바깥 화면도 창에서 Esc를 듣고 폼을 닫는다. 끌던 영역만 먼저 놓도록 캡처 단계에서 받는다. -->
<svelte:window onkeydowncapture={(event) => {
	if (anchor && event.key === 'Escape') { event.preventDefault(); cancelDrag(); }
}} />

<form class="space-y-4 pt-4" oninput={() => dirty = true} onsubmit={(event) => { event.preventDefault(); void save(); }}>
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div class="space-y-1">
			<h3 class="text-base font-semibold">{item.title}</h3>
			<p class="text-muted-foreground">{item.rights.note}{item.rights.license ? ' · ' + item.rights.license : ''}</p>
		</div>
		<Button href={library + '?item=' + item.id} variant="link" class="underline">원본 보기</Button>
	</div>
	<fieldset class="min-w-0 space-y-4" disabled={!writable || saving}>
		<div class="flex flex-wrap gap-1" role="group" aria-label="애셋 종류">
			{#each options.available as option (option)}
				<ToggleButton variant="ghost" pressed={kind === option}
					onclick={() => { kind = option; issue = ''; tried = mediaError = false; cancelDrag(); }}>{names[option]}</ToggleButton>
			{/each}
		</div>
		<div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
			<div class="min-w-0 space-y-3">
				{#key kind + ':' + attempt}
					{#if kind === 'crop'}
						<div class="relative touch-none cursor-crosshair bg-canvas select-none" data-crop role="group" aria-label="캡처에서 영역 선택"
							onpointerdown={range} onpointermove={range} onpointerup={range} onpointercancel={cancelDrag} onlostpointercapture={cancelDrag}>
							<img bind:this={image} src={mediaUrl(options.captures[capture])} alt={item.title} class="block w-full" draggable="false"
								onload={() => { if (image) resetImage(image); }} onerror={() => mediaError = true} />
							{#if width && height && (drag || valid)}
								<span class="pointer-events-none absolute border-2 border-selected ring-1 ring-background"
									style:left={rect.x * 100 / width + '%'} style:top={rect.y * 100 / height + '%'}
									style:width={rect.width * 100 / width + '%'} style:height={rect.height * 100 / height + '%'}></span>
							{/if}
						</div>
						<p class="text-muted-foreground">그림을 드래그하거나 원본 픽셀로 범위를 입력하세요. {width} × {height} px</p>
					{:else if kind === 'clip'}
						<video class="aspect-video w-full bg-canvas object-contain" aria-label="원본 녹화" bind:this={video}
							controls muted playsinline src={mediaUrl(options.recording)} onerror={() => mediaError = true}
							onloadedmetadata={(event) => {
								duration = event.currentTarget.duration;
								if (!end && Number.isFinite(duration)) end = Math.floor(duration * 1000) / 1000;
							}}></video>
					{:else if kind === 'page'}
						{#if options.pages[page - 1]}
							<img src={mediaUrl(options.pages[page - 1].image)} class="w-full border border-border"
								alt={item.title + ' ' + page + '쪽'} onerror={() => mediaError = true} />
						{/if}
					{:else if kind === 'palette'}
						<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2" role="group" aria-label="원본 색">
							{#each options.colors as color, i (i)}
								<button type="button" class="cursor-pointer border border-border p-2 text-left hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-selected"
									aria-pressed={indices.includes(i)} onclick={() => toggle(i)}>
									<span class="block aspect-video border border-border" style:background-color={color}></span>
									<span class="mt-2 block font-mono">{color} {indices.includes(i) ? '· ' + (indices.indexOf(i) + 1) : ''}</span>
								</button>
							{/each}
						</div>
						<p class="text-muted-foreground">고른 순서로 저장합니다. 선택한 색 {indices.length}개</p>
					{:else}
						<fieldset class="min-w-0 divide-y divide-border border-y border-border">
							<legend class="sr-only">원본 글꼴</legend>
							{#each options.fonts as entry (entry.index)}
								<label class="flex cursor-pointer items-center gap-3 px-2 py-4 text-base hover:bg-muted">
									<input type="radio" bind:group={font} value={entry.index} />{entry.value}
								</label>
							{/each}
						</fieldset>
						<p class="text-muted-foreground">글꼴 이름을 저장합니다.</p>
					{/if}
				{/key}
				{#if mediaError}
					<p role="alert">파일을 불러오지 못했습니다.
						<Button variant="outline" onclick={() => { attempt++; mediaError = false; }}>다시 보기</Button>
					</p>
				{/if}
			</div>
			<div class="min-w-0 space-y-4 border border-border p-4">
				{#if kind === 'crop'}
					{#if options.captures.length > 1}
						<label class="grid gap-1">캡처
							<NativeSelect class="w-full" bind:value={capture}
								onchange={() => { width = height = 0; box.width = 0; attempt++; mediaError = false; }}>
								{#each options.captures as ref, i (i + ref)}<option value={i}>캡처 {i + 1}</option>{/each}
							</NativeSelect>
						</label>
					{/if}
					<div class="grid grid-cols-2 gap-3">
						{#each fields as field (field.key)}
							<label class="grid gap-1">{field.text} (px)
								<Input type="number" required min={field.key === 'x' || field.key === 'y' ? 0 : 1} step="1" bind:value={box[field.key]} />
							</label>
						{/each}
					</div>
					{#if !valid && width && !drag && !mediaError}<p role="status">원본 안에서 영역을 선택하세요.</p>{/if}
					<Button variant="outline" onclick={() => { box = { x: 0, y: 0, width, height }; dirty = true; }}>전체 영역</Button>
				{:else if kind === 'clip'}
					<div class="grid grid-cols-2 gap-3">
						<label class="grid gap-1">시작 (초)<Input type="number" required min="0" step="any" bind:value={start} /></label>
						<label class="grid gap-1">끝 (초)<Input type="number" required min="0" step="any" bind:value={end} /></label>
						<Button variant="outline" onclick={() => { if (video) start = +video.currentTime.toFixed(3); dirty = true; }}>현재부터</Button>
						<Button variant="outline" onclick={() => { if (video) end = +video.currentTime.toFixed(3); dirty = true; }}>현재까지</Button>
					</div>
					{#if duration && !(start >= 0 && start < end && end <= duration)}
						<p role="status">시작과 끝을 0초부터 {duration.toFixed(3)}초 사이에서 순서대로 정하세요.</p>
					{/if}
				{:else if kind === 'page'}
					<label class="grid gap-1">PDF 쪽 번호
						<NativeSelect class="w-full" bind:value={page} onchange={() => mediaError = false}>
							{#each options.pages as sheet, i (i + sheet.image)}<option value={i + 1}>{i + 1}쪽</option>{/each}
						</NativeSelect>
					</label>
				{/if}
				<label class="grid gap-1">애셋 제목
					<Input required bind:value={title} oncompositionstart={() => composing = true} oncompositionend={() => composing = false}
						onkeydown={(event) => { if (event.key === 'Enter' && event.isComposing) event.preventDefault(); }} />
				</label>
				<details class="space-y-2">
					<summary class="cursor-pointer text-muted-foreground [@media(hover:none)]:py-3">파일 이름 직접 정하기</summary>
					<label class="flex min-w-0 items-center gap-1"><span class="shrink-0 whitespace-nowrap text-muted-foreground">asset-</span><Input class="min-w-0 flex-1" aria-label="애셋 파일 이름" aria-invalid={!named} aria-describedby={hintId}
						bind:value={slug} maxlength={244} /></label>
					<p id={hintId} class="text-muted-foreground">영문 소문자와 숫자를 하이픈으로 이으세요. 비우면 자동으로 정합니다.</p>
					{#if !named}<p role="status" class="text-destructive">쓸 수 없는 파일 이름입니다. 예: river-map-2</p>{/if}
				</details>
				<Button type="submit" class="w-full" disabled={!writable || saving}>{saving ? '저장 중' : '애셋 저장'}</Button>
				{#if tried && lack}<p role="alert">{lack}</p>{/if}
				{#if issue}
					<p role="alert">{issue}</p>
					<Button variant="outline" onclick={reload}>원본 다시 불러오기</Button>
				{/if}
			</div>
		</div>
	</fieldset>
</form>
