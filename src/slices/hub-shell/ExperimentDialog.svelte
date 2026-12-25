<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { scrollFocus } from './scroll-focus.client.ts';
	import { experimentGuard } from './experiment-guard.svelte.ts';
	import { changeExperiment, landedText, loadExperiment } from './experiment.client.ts';
	import { validExperiment, type DropPreview, type ExperimentCommand, type ExperimentMode, type ExperimentStatus } from './experiment.wire.ts';

	let { mode, current, available, onclose }: {
		mode: ExperimentMode;
		current: string | null;
		available: string[];
		onclose(): void;
	} = $props();

	const endpoint = resolve('/api/experiments');
	const id = $props.id();
	const dirty = experimentGuard();
	const choices = [
		{ value: 'ours', text: '실험 사용' },
		{ value: 'theirs', text: '라이브 사용' },
		{ value: 'current', text: '현재 파일 사용' }
	] as const;
	const kinds = { text: '텍스트 변경', delete: '삭제', binary: '바이너리 변경', rename: '이름 변경' };
	const actions = {
		give: { title: '파일 편집자에게 인계', detail: '허브에서는 읽기만 할 수 있습니다. 파일 편집자는 작업 사본에서 편집을 이어갈 수 있습니다.' },
		take: { title: '허브로 인수', detail: '파일 편집자의 자동 저장을 멈추고 허브에서 편집을 이어갑니다.' },
		land: { title: '라이브에 합치기', detail: '두 커밋을 합친 결과가 검사를 통과하면 라이브에 반영합니다.' },
		abort: { title: '따라잡기 중단', detail: '이번에 고른 내용을 버리고 따라잡기 전의 실험으로 돌아갑니다. 충돌 파일을 직접 고쳤다면 그 내용은 따로 보관합니다.' }
	};
	type Confirmation = keyof typeof actions;
	const lifeline = new AbortController();
	let target = $state<string | null>(untrack(() => mode === 'manage' ? current : null));
	let status = $state.raw<ExperimentStatus | null>(null);
	let pending = $state<'read' | 'write' | null>(null);
	let notice = $state('');
	let error = $state('');
	let name = $state('');
	let confirmation = $state<Confirmation | null>(null);
	let preview = $state.raw<DropPreview | null>(null);
	let removeShared = $state(false);
	let completed = $state<{ name: string | null; message: string } | null>(null);
	let heading = $state<HTMLElement>();
	let input = $state<HTMLInputElement | null>(null);
	const manage = $derived(status?.data.state === 'managed' ? status.data : null);
	const catalog = $derived(status?.data.state === 'live' ? status.data : null);
	const locked = $derived(pending !== null || dirty());
	const title = $derived(mode === 'create' ? '새 실험' : mode === 'restore' ? '버린 실험 복원' : '실험 관리');
	const description = $derived(mode === 'create'
		? '현재 라이브에서 시작합니다. 합치기 전까지 실험에서 편집한 내용은 라이브에 반영되지 않습니다.'
		: mode === 'restore' ? '보관한 내용과 이름을 그대로 되살립니다. 같은 이름의 작업 공간이 있으면 복원할 수 없습니다.'
			: target ?? '상태와 편집 권한을 확인할 작업 공간을 고르세요.');

	onMount(() => {
		if (mode !== 'manage' || target) void refresh();
		return () => lifeline.abort();
	});

	function reset() {
		confirmation = null;
		preview = null;
		removeShared = false;
		error = '';
		notice = '';
	}

	async function focusHeading() {
		await tick();
		heading?.focus();
	}

	async function refresh(message = '') {
		if (pending) return;
		reset();
		pending = 'read';
		status = null;
		const response = await loadExperiment(endpoint, target, lifeline.signal);
		if (lifeline.signal.aborted) return;
		pending = null;
		notice = message;
		if (response.status) status = response.status;
		else error = response.error;
		if (mode === 'create' && status) {
			await tick();
			input?.focus();
		} else await focusHeading();
	}

	function confirm(action: Confirmation) {
		reset();
		confirmation = action;
		void focusHeading();
	}

	async function submit(command: ExperimentCommand) {
		if (!status || locked || error) return;
		const { tag } = status;
		pending = 'write';
		notice = '';
		const response = await changeExperiment(endpoint, command, tag);
		if (lifeline.signal.aborted) return;
		pending = null;
		reset();
		const result = response.result;
		if (!result) {
			// 결과를 잃었거나 권한이 바뀐 경우 옛 판으로 재전송하지 않는다.
			status = null;
			error = response.error;
		} else if (result.state === 'preview') {
			preview = result;
		} else if (result.state === 'dropped') {
			completed = {
				name: null,
				message: result.remote === 'failed' ? '실험을 보관했습니다. 공유 브랜치는 삭제하지 못했습니다.'
					: result.remote === 'deleted' ? '실험을 보관하고 공유 브랜치를 삭제했습니다.'
						: '실험을 보관했습니다. 보관 기한 안에 버린 실험 복원에서 되살릴 수 있습니다.'
			};
		} else if (result.state === 'created' || result.state === 'restored') {
			completed = { name: result.name, message: result.state === 'created' ? '실험을 만들었습니다.' : '실험을 복원했습니다.' };
		} else {
			const messages: Partial<Record<ExperimentCommand['action'], string>> = {
				take: '허브가 편집 권한을 인수했습니다.', give: '파일 편집자에게 인계했습니다.',
				abort: '따라잡기를 중단했습니다.' + (result.state === 'updated' && result.kept
					? ` 충돌 파일에서 고친 내용 ${result.kept.files}개는 커밋 ${result.kept.commit.slice(0, 9)}에 보관했습니다.` : ''),
				finish: '처음 두 커밋을 합쳐 저장했습니다.',
				resolve: '선택한 항목을 확정했습니다.', catchup: '라이브와 실험의 변경을 대조했습니다.'
			};
			const message = result.state === 'landed' ? landedText(result)
				: result.state === 'unchanged' ? '이미 라이브에 반영된 커밋입니다.' : messages[command.action];
			await refresh(message);
			return;
		}
		await focusHeading();
	}
</script>

<Dialog.Root open onOpenChange={(value) => { if (!value && pending !== 'write') onclose(); }}>
	<Dialog.Content
		class="max-h-[90dvh] min-w-0 gap-4 overflow-y-auto p-5 sm:max-w-md"
		showCloseButton={false}
		escapeKeydownBehavior={pending === 'write' ? 'ignore' : 'close'}
		interactOutsideBehavior={pending === 'write' ? 'ignore' : 'close'}
		onOpenAutoFocus={(event) => { event.preventDefault(); void focusHeading(); }}
		onCloseAutoFocus={(event) => event.preventDefault()}
	>
		<Dialog.Header class="min-w-0 text-left">
			<Dialog.Title>
				<span bind:this={heading} tabindex="-1" class="block text-base font-semibold outline-none">{title}</span>
			</Dialog.Title>
			<Dialog.Description class="text-sm leading-relaxed break-keep wrap-anywhere">{description}</Dialog.Description>
		</Dialog.Header>

		{#if dirty()}
			<p role="alert" class="rounded-md border bg-muted p-3 text-sm break-keep">이 탭의 저장 완료를 확인할 수 없습니다. 편집기로 돌아가 저장 상태를 확인하세요.</p>
		{/if}
		{#if notice}<p role="status" class="text-sm leading-relaxed break-keep whitespace-pre-line wrap-anywhere">{notice}</p>{/if}
		{#if error}
			<p role="alert" class="text-sm leading-relaxed break-keep">{error}</p>
		{:else if completed}
			<div class="min-w-0 space-y-3 text-sm break-keep">
				<p role="status">{completed.message}</p>
				{#if completed.name}
					<p class="font-medium wrap-anywhere">{completed.name}</p>
					<Button href={resolve('/w/[name]', { name: completed.name })} target="_blank" rel="noopener" data-sveltekit-preload-data={false} class="h-10 px-4">새 탭에서 열기</Button>
				{:else if current === target}
					<Button href={resolve('/')} class="h-10 px-4">라이브로 돌아가기</Button>
				{/if}
			</div>
		{:else if pending === 'read'}
			<p role="status" class="text-sm text-muted-foreground">상태를 확인하고 있습니다.</p>
		{:else if mode === 'manage' && !target}
			<ul use:scrollFocus class="max-h-64 space-y-2 overflow-y-auto p-1" aria-label="작업 공간">
				{#each available as entry (entry)}
					<li><Button variant="outline" class="h-10 w-full justify-start" onclick={() => { target = entry; void refresh(); }}>
						<span class="truncate">{entry}</span>
					</Button></li>
				{/each}
			</ul>
		{:else if mode === 'create' && catalog}
			<form class="space-y-2" onsubmit={(event) => {
				event.preventDefault();
				if (catalog && validExperiment(name)) void submit({ action: 'create', name, base: catalog.base });
			}}>
				<Label for={id} class="text-sm">실험 이름</Label>
				<Input id={id} bind:ref={input} bind:value={name} maxlength={64} autocapitalize="none" autocomplete="off" spellcheck={false}
					class="h-10 px-3 text-base md:text-sm" disabled={pending === 'write'}
					aria-invalid={!!name && !validExperiment(name)} aria-describedby={id + '-help'} />
				<p id={id + '-help'} class="text-xs break-keep text-muted-foreground">영문 소문자와 숫자를 하이픈으로 이을 수 있습니다. 최대 64자이며 main은 사용할 수 없습니다.</p>
				<Button type="submit" class="mt-2 h-10 w-full" disabled={locked || !validExperiment(name)}>실험 만들기</Button>
			</form>
		{:else if mode === 'restore' && catalog}
			{#if catalog.archives.length}
				<ul use:scrollFocus class="max-h-64 divide-y overflow-y-auto p-1" aria-label="보관한 실험">
					{#each catalog.archives as archive (archive.id)}
						<li class="flex items-center justify-between gap-3 py-3">
							<div class="min-w-0">
								<p class="text-sm font-medium wrap-anywhere">{archive.name}</p>
								<p class="text-xs text-muted-foreground">{new Date(archive.archivedAt).toLocaleString('ko-KR')} · {archive.commit.slice(0, 8)}</p>
							</div>
							<Button class="h-10 px-3" variant="outline" disabled={locked} aria-label={archive.name + ' 복원'}
								onclick={() => submit({ action: 'restore', archive: archive.id })}>복원</Button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm">복원할 실험이 없습니다.</p>
			{/if}
		{:else if manage}
			{@const work = manage.name}
			<div class="flex flex-wrap gap-x-4 gap-y-1 rounded-md bg-muted px-3 py-2.5 text-xs">
				<span>실험 <code>{manage.commit.slice(0, 9)}</code></span>
				<span>{manage.parent ? '시작 당시 라이브' : '라이브'} <code>{(manage.parent ?? manage.live).slice(0, 9)}</code></span>
			</div>
			{#if preview}
				<div class="space-y-2 text-sm break-keep">
					<p class="font-medium">실험을 버리시겠습니까?</p>
					<p>라이브 미반영 커밋 {preview.unlanded}개와 저장하지 않은 파일 변경 {preview.changed}개를 보관하고 작업 공간을 닫습니다.</p>
					{#if preview.remote}
						<p>공유 커밋 <code>{preview.remote.slice(0, 9)}</code>은 기본적으로 유지합니다.</p>
						<Button variant="outline" class="h-10" aria-pressed={removeShared} disabled={locked} onclick={() => (removeShared = !removeShared)}>
							{removeShared ? '공유 브랜치 삭제 취소' : '공유 브랜치도 삭제'}
						</Button>
						{#if removeShared}<p>다른 기기가 쓰는 공유 브랜치도 삭제합니다. 실험을 복원해도 공유는 복구되지 않습니다.</p>{/if}
					{/if}
				</div>
				<div class="flex flex-wrap gap-2">
					<Button class="h-10 px-3" variant="outline" disabled={locked} onclick={() => { reset(); void focusHeading(); }}>취소</Button>
					<Button class="h-10 px-3" variant="destructive" disabled={locked} onclick={() => preview && submit({
						action: 'drop', name: work, token: preview.token, remote: removeShared ? preview.remote : null
					})}>{removeShared ? '버리고 공유 브랜치 삭제' : '보관하고 버리기'}</Button>
				</div>
			{:else if confirmation}
				<p class="text-sm leading-relaxed break-keep">{actions[confirmation].detail}</p>
				<div class="flex flex-wrap gap-2">
					<Button variant="outline" class="h-10 px-3" disabled={locked} onclick={() => { reset(); void focusHeading(); }}>취소</Button>
					<Button variant={confirmation === 'abort' ? 'destructive' : 'default'} class="h-10 px-3" disabled={locked}
						onclick={() => confirmation && submit({ action: confirmation, name: work })}>{actions[confirmation].title} 확인</Button>
				</div>
			{:else}
				{#if manage.dirty}
					<p class="text-sm break-keep">저장하지 않은 파일 변경이 있습니다. 편집을 끝내고 저장한 뒤 다시 확인하세요.</p>
				{/if}
				{#if manage.parent}
					<div class="space-y-1">
						<h3 class="text-sm font-semibold">남은 충돌 {manage.items.length}개</h3>
						<p class="text-xs break-keep text-muted-foreground">해결을 마칠 때까지 자동 저장과 빌드가 멈춥니다. 각 항목에서 남길 내용을 고르세요.
							덱은 고른 쪽을 통째로 씁니다. 고르지 않은 쪽이 다른 슬라이드에서 고친 것도 빠집니다.</p>
					</div>
				{/if}
				{#if !manage.parent}
					<Button variant="outline" class="h-10" href={resolve('/(hub)/w/[name]/changes', { name: work })} data-sveltekit-preload-data={false} onclick={onclose}>바뀐 구간 보기</Button>
				{/if}
				{#if manage.owner === 'files'}
					<p class="text-sm break-keep">파일 편집자가 작업 중입니다. 허브에서는 읽기 전용입니다.</p>
					<Button class="h-10" disabled={locked || manage.dirty} onclick={() => confirm('take')}>허브로 인수</Button>
				{:else}
					{#if manage.parent}
						{#if manage.items.length}
							<ul use:scrollFocus aria-label="미해결 항목" class="max-h-60 divide-y overflow-y-auto p-1">
								{#each manage.items as item (item.id)}
									<li class="space-y-2 py-2">
										<p class="text-sm font-medium wrap-anywhere">{item.label} <span class="text-xs text-muted-foreground">{kinds[item.kind]}</span></p>
										<div class="flex flex-wrap gap-2">
											{#each choices as { value, text } (value)}
												<Button variant="outline" class="h-10" disabled={locked} aria-label={item.label + ' ' + text}
													onclick={() => submit({ action: 'resolve', name: work, item: item.id, choice: value })}>{text}</Button>
											{/each}
										</div>
									</li>
								{/each}
							</ul>
						{:else}
							<Button class="h-10" disabled={locked} onclick={() => submit({ action: 'finish', name: work })}>해결 내용 저장</Button>
						{/if}
					{:else}
						<div class="grid gap-2 sm:grid-cols-2">
							<Button class="h-10" disabled={locked || manage.dirty} onclick={() => confirm('land')}>라이브에 합치기</Button>
							<Button variant="outline" class="h-10" disabled={locked || manage.dirty} onclick={() => submit({ action: 'catchup', name: work })}>라이브 따라잡기</Button>
						</div>
					{/if}
					<div class="flex flex-wrap items-center justify-between gap-1 border-t pt-3">
						<Button variant="ghost" class="h-10" disabled={locked || manage.dirty} onclick={() => confirm('give')}>파일 편집자에게 인계</Button>
						{#if manage.parent}
							<Button variant="destructive" class="h-10" disabled={locked} onclick={() => confirm('abort')}>따라잡기 중단</Button>
						{:else}
							<Button variant="destructive" class="h-10" disabled={locked} onclick={() => submit({ action: 'preview', name: work })}>버리기</Button>
						{/if}
					</div>
				{/if}
			{/if}
		{/if}
		{#if pending === 'write'}<p role="status" class="text-sm">처리하고 있습니다. 완료될 때까지 기다려 주세요.</p>{/if}
		<Dialog.Footer class="flex-row flex-wrap justify-end gap-2">
			{#if !completed && (error || (manage && !confirmation && !preview))}
				<Button class="h-10 px-3" variant="ghost" disabled={!!pending} onclick={() => refresh()}>상태 다시 확인</Button>
			{/if}
			<Button class="h-10 px-3" variant="outline" disabled={pending === 'write'} onclick={onclose}>닫기</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
