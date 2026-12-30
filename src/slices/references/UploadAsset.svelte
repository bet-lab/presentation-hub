<!-- 파일과 출처, 이용 조건을 함께 받아야 저장한다. 저장하지 못하면 고른 파일과 쓰던 글을 그대로 둔다. -->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { fileProblem, uploadAsset } from './asset-upload.client.ts';
	import { panelEscape } from './keyboard.client.ts';

	let { api, writable, close, saved }: {
		api: string; writable: boolean; close: () => Promise<void>; saved: (id: string) => Promise<void>;
	} = $props();
	const uid = $props.id();
	let file = $state.raw<File>();
	let preview = $state('');
	let unreadable = $state(false);
	let title = $state('');
	let source = $state('');
	let rights = $state('');
	let slug = $state('');
	let issue = $state('');
	let hovering = $state(false);
	let dirty = $state(false);
	let saving = $state(false);
	/** 저장이 끝나 상세로 옮기는 중이다. 양식은 잠근 채 떠나게 둔다. */
	let stored = $state(false);
	let input: HTMLInputElement | undefined = $state();
	let firstId: string | undefined;
	const controller = new AbortController();
	const named = $derived(!slug || (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 244));
	const leave = () => stored || !saving && (!dirty || window.confirm('저장하지 않은 애셋이 있습니다. 나갈까요?'));

	beforeNavigate((navigation) => {
		if (!navigation.willUnload && !leave()) navigation.cancel();
	});
	function unload(event: BeforeUnloadEvent) {
		if (!stored && (dirty || saving)) { event.preventDefault(); event.returnValue = true; }
	}

	function pick(next: File | undefined) {
		if (!next || saving || !writable) return;
		issue = fileProblem(next) ?? '';
		if (issue) return;
		if (preview) URL.revokeObjectURL(preview);
		preview = URL.createObjectURL(next);
		unreadable = false;
		// 고른 파일의 이름은 제목이 비었을 때만 채운다. 쓰던 제목을 바꾸지 않는다.
		title ||= next.name.replace(/\.[^.]+$/, '');
		file = next;
		dirty = true;
	}

	function drop(event: DragEvent) {
		event.preventDefault();
		hovering = false;
		if (event.dataTransfer?.files.length !== 1) { issue = '파일 한 개를 놓으세요.'; return; }
		pick(event.dataTransfer.files[0]);
	}

	async function back() {
		if (!leave()) return;
		dirty = false;
		await close();
	}

	/** 파일 칸은 숨어 있어 브라우저가 빈 칸으로 짚지 못한다. 나머지 빈 칸은 그다음에 브라우저가 짚는다 */
	function check(event: Event) {
		if (file) return;
		event.preventDefault();
		issue = '올릴 파일을 먼저 고르세요.';
	}

	async function save() {
		if (saving || !writable || !file) return;
		issue = ![title, source, rights].every((text) => text.trim()) ? '애셋 제목과 출처, 이용 조건을 모두 적으세요.'
			: !named ? '파일 이름을 고친 뒤 저장하세요.' : '';
		if (issue) return;
		saving = true;
		const id = 'asset-' + (slug || (firstId ??= crypto.randomUUID()));
		try {
			const error = await uploadAsset(api, { id, file, title: title.trim(), source: source.trim(), rights: rights.trim() }, controller.signal);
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

	onDestroy(() => {
		controller.abort();
		if (preview) URL.revokeObjectURL(preview);
	});
</script>

<svelte:window onbeforeunload={unload} onkeydown={(event) => {
	if (panelEscape(event)) { event.preventDefault(); void back(); }
}} />

<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 [@media(hover:none)]:[&_[data-slot=button]]:min-h-11">
	<h2 class="text-base font-semibold">파일 올리기</h2>
	<Button variant="outline" disabled={saving} onclick={back}>닫기</Button>
</div>
<form class="pt-4 [@media(hover:none)]:[&_[data-slot=button]]:min-h-11 [@media(hover:none)]:[&_[data-slot=input]]:min-h-11"
	oninput={() => dirty = true} onsubmit={(event) => { event.preventDefault(); void save(); }}>
	<fieldset class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]" disabled={!writable || saving}>
		<div class="min-w-0 space-y-2">
			<input hidden type="file" accept="image/*" aria-label="올릴 파일" bind:this={input}
				onchange={(event) => { pick(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
			<!-- 놓는 자리는 마우스의 지름길이다. 키보드와 손가락은 안의 단추로 같은 일을 한다. -->
			<div class={['grid aspect-video place-items-center overflow-hidden border border-dashed border-input bg-canvas', hovering && 'bg-accent']}
				role="group" aria-label="올릴 파일을 놓는 곳" data-drop-zone
				ondragover={(event) => { event.preventDefault(); hovering = true; }} ondragleave={() => hovering = false} ondrop={drop}>
				{#if preview && !unreadable}
					<img src={preview} alt="고른 파일 미리보기" class="size-full object-contain" onerror={() => unreadable = true} />
				{:else}
					<div class="space-y-2 p-pane text-center">
						<p>{unreadable ? '이 파일의 미리보기를 표시할 수 없습니다.' : '그림이나 SVG 파일을 여기에 놓으세요.'}</p>
						{#if !file}<Button variant="outline" onclick={() => input?.click()}>파일 선택</Button>{/if}
					</div>
				{/if}
			</div>
			{#if file}
				<div class="flex flex-wrap items-center justify-between gap-2">
					<p class="min-w-0 text-muted-foreground">{file.name} · {Math.max(1, Math.round(file.size / 1024)).toLocaleString('ko')} KiB</p>
					<Button variant="outline" onclick={() => input?.click()}>다른 파일 선택</Button>
				</div>
			{/if}
		</div>
		<div class="min-w-0 space-y-4 border border-border p-4">
			<label class="grid gap-1">애셋 제목<Input required bind:value={title} /></label>
			<div class="grid gap-1">
				<label for={uid + '-source'}>출처</label>
				<Input id={uid + '-source'} required bind:value={source} aria-describedby={uid + '-source-hint'} />
				<p id={uid + '-source-hint'} class="text-muted-foreground">웹 주소를 적거나, 만든 사람과 기관을 적으세요.</p>
			</div>
			<div class="grid gap-1">
				<label for={uid + '-rights'}>이용 조건</label>
				<Input id={uid + '-rights'} required bind:value={rights} aria-describedby={uid + '-rights-hint'} />
				<p id={uid + '-rights-hint'} class="text-muted-foreground">예: 직접 제작, CC BY 4.0, 발표에만 사용 허락</p>
			</div>
			<details class="space-y-2">
				<summary class="cursor-pointer text-muted-foreground [@media(hover:none)]:py-3">파일 이름 직접 정하기</summary>
				<label class="flex min-w-0 items-center gap-1"><span class="shrink-0 whitespace-nowrap text-muted-foreground">asset-</span><Input class="min-w-0 flex-1" aria-label="애셋 파일 이름" aria-invalid={!named} aria-describedby={uid + '-slug-hint'}
					bind:value={slug} maxlength={244} /></label>
				<p id={uid + '-slug-hint'} class="text-muted-foreground">영문 소문자와 숫자를 하이픈으로 이으세요. 비우면 자동으로 정합니다.</p>
				{#if !named}<p role="status" class="text-destructive">쓸 수 없는 파일 이름입니다. 예: river-map-2</p>{/if}
			</details>
			<p class="text-muted-foreground">저장한 애셋은 여러 덱에서 다시 쓸 수 있고 참고 목록에도 나옵니다. 한 덱에서만 쓸 그림은 편집기에 바로 넣으세요.</p>
			<Button type="submit" class="w-full" disabled={!writable || saving} onclick={check}>{saving ? '저장 중' : '애셋 저장'}</Button>
			{#if issue}<p role="alert">{issue}</p>{/if}
		</div>
	</fieldset>
</form>
