<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { rememberLabel } from './experiment-names.svelte.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { counterpart } from './counterpart.svelte.ts';
	import { scrollFocus } from './scroll-focus.client.ts';
	import ExperimentScope from './ExperimentScope.svelte';
	import { experimentScope } from './experiment-scope.svelte.ts';
	import { experimentGuard } from './experiment-guard.svelte.ts';
	import { changeExperiment, landedText, loadExperiment } from './experiment.client.ts';
	import {
		experimentNameProblem, validExperiment, type DropPreview, type ExperimentCommand, type ExperimentMode, type ExperimentResult,
		type ExperimentStatus
	} from './experiment.wire.ts';

	let { mode, current, chosen = null, available, onclose }: {
		mode: ExperimentMode;
		/** 보고 있는 실험 */
		current: string | null;
		/** 보고 있지는 않지만 고르지 않고 바로 관리할 실험 */
		chosen?: string | null;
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
		give: { title: '파일로 편집하기', detail: '실험 폴더에서 덱 파일을 직접 고치거나 에이전트에게 맡깁니다. 허브에서는 새 요청을 남길 수 있습니다.' },
		take: { title: '허브에서 편집하기', detail: '실험 폴더의 자동 저장을 멈추고 허브에서 편집을 이어갑니다.' },
		land: { title: '라이브에 합치기', detail: '두 커밋을 합친 결과가 검사를 통과하면 라이브에 반영합니다.' },
		abort: { title: '가져오기 중단', detail: '이번에 고른 내용을 버리고 라이브 변경을 가져오기 전의 실험으로 돌아갑니다. 충돌 파일을 직접 고쳤다면 그 내용은 따로 보관합니다.' }
	};
	type Confirmation = keyof typeof actions;
	type Arrival = Extract<ExperimentResult, { state: 'created' | 'restored' }>;
	const lifeline = new AbortController();
	let target = $state<string | null>(untrack(() => mode === 'manage' ? current ?? chosen : null));
	let selections = $state<Record<string, ('ours' | 'theirs')[]>>({});
	let status = $state.raw<ExperimentStatus | null>(null);
	let pending = $state<'read' | 'write' | null>(null);
	let notice = $state('');
	let error = $state('');
	let name = $state('');
	let label = $state('');
	let warning = $state<Extract<ExperimentResult, { state: 'warning' }>>();
	let confirmation = $state<Confirmation | null>(null);
	let preview = $state.raw<DropPreview | null>(null);
	let removeShared = $state(false);
	/** 버린 뒤에 보이는 글 */
	let dropped = $state<string | null>(null);
	let heading = $state<HTMLElement>();
	let warningHeading = $state<HTMLElement>();
	let input = $state<HTMLInputElement | null>(null);
	const manage = $derived(status?.data.state === 'managed' ? status.data : null);
	const comparison = experimentScope(() => status, () => !pending && !confirmation && !preview);
	const canLand = $derived(!!manage && !manage.dirty && !manage.parent && comparison.landable);
	const catalog = $derived(status?.data.state === 'live' ? status.data : null);
	const locked = $derived(pending !== null || dirty());
	const suggestion = $derived.by(() => {
		const taken = new Set([...available, ...(catalog?.archives.map((entry) => entry.name) ?? [])]);
		let number = 1;
		while (taken.has('trial-' + number)) number++;
		return 'trial-' + number;
	});
	const problem = $derived(experimentNameProblem(name) ?? (available.includes(name) ? '이미 열려 있는 실험 이름입니다. 다른 이름을 쓰세요.'
		: name.endsWith('-') ? '하이픈 뒤에 영문 소문자나 숫자를 적으세요.' : null));
	const canCreate = $derived(!locked && problem === null && validExperiment(name));
	/** 보던 실험을 버렸다. 창 뒤의 화면은 이제 없는 실험의 것이다 */
	const gone = $derived(dropped !== null && current !== null && current === target);
	const title = $derived(mode === 'create' ? '새 실험' : mode === 'restore' ? '버린 실험 복원' : '실험 관리');
	const description = $derived(mode === 'create'
		? '언제나 라이브에서 시작합니다. 다른 실험의 변경은 포함되지 않습니다. 합치기 전까지 실험에서 편집한 내용은 라이브에 반영되지 않습니다.'
		: mode === 'restore' ? '보관한 내용과 이름을 그대로 되살립니다. 같은 이름의 실험이 있으면 복원할 수 없습니다.'
			: target ?? '상태와 편집 권한을 확인할 실험을 고르세요.');

	onMount(() => {
		if (mode !== 'manage' || target) void refresh();
		return () => lifeline.abort();
	});

	/** 다른 작업이나 새 조회로 확인값을 넘기지 않는다. */
	function reset() {
		warning = undefined;
		confirmation = null;
		preview = null;
		removeShared = false;
		error = '';
		notice = '';
	}

	/** 닫을 수 없는 동안이다. 부르는 화면도 그동안 다른 창으로 바꾸지 않는다 */
	export const writing = () => pending === 'write';

	async function askForHelp(work: string) {
		const message = '실험 ' + work + '에서 라이브 변경을 가져오다 충돌했습니다. 양쪽 덱을 비교해 서로 다른 슬라이드의 변경은 모두 살리고, 같은 슬라이드에서 충돌하는 곳은 선택 전에 알려 주세요. 아직 라이브에 합치지 마세요.';
		try {
			await navigator.clipboard.writeText(message);
			showResult('복사했습니다. 에이전트 대화에 붙여 넣으세요.');
		} catch {
			showFailure('요청을 복사하지 못했습니다.', () => void askForHelp(work), '다시 복사');
		}
	}

	async function focusHeading() {
		await tick();
		(warningHeading ?? heading)?.focus();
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
			if (!name) name = suggestion;
			await tick();
			input?.focus();
			input?.select();
		} else await focusHeading();
	}

	/** 없어진 실험의 화면에는 어떻게 닫아도 남지 않는다. 뒤로 가기로 돌아올 주소도 바꿔 둔다 */
	function close() {
		const leaving = gone;
		onclose();
		if (leaving) void goto(resolve('/(hub)/(live)/decks'), { replace: true });
	}

	function confirm(action: Confirmation) {
		reset();
		confirmation = action;
		void focusHeading();
	}

	const place = () => (page.shallow?.url ?? page.url).pathname;

	/** 만들거나 복원한 실험의 같은 화면으로 간다. 그사이 다른 화면으로 옮겼거나 저장하지 않은 편집이 있으면 데려가지 않고 알림으로 연다. */
	async function arrive({ state, name }: Arrival, from: string) {
		if (state === 'created') rememberLabel(name, label);
		const open = () => goto(resolve(counterpart().workspace, { name }));
		const closed = lifeline.signal.aborted;
		const stay = closed || dirty() || navigating.to !== null || place() !== from;
		if (!closed) onclose();
		if (!stay) await open();
		// 저장하지 않은 메모처럼 떠나기 전에 묻는 화면에서 남기로 하면 실험에 이르지 않는다
		if (!stay && page.params.name === name) return;
		showResult(`「${name}」 실험을 ${state === 'created' ? '만들었습니다' : '복원했습니다'}.`, { action: { label: '실험 열기', run: () => void open() } });
	}

	/** 합치기 전 경고에는 원래 태그를 유지하고, 사람이 계속하기로 했을 때만 새 요청을 보낸다. */
	async function submit(command: ExperimentCommand) {
		if (!status || locked || error) return;
		const { tag } = status;
		const from = place();
		pending = 'write';
		notice = '';
		const response = await changeExperiment(endpoint, command, tag);
		if (response.result?.state === 'created' || response.result?.state === 'restored') return arrive(response.result, from);
		if (lifeline.signal.aborted) return;
		pending = null;
		reset();
		const result = response.result;
		if (!result) {
			// 결과를 잃었거나 권한이 바뀐 경우 옛 판으로 재전송하지 않는다.
			status = null;
			error = response.error;
		} else if (result.state === 'warning') {
			confirmation = 'land';
			warning = result;
		} else if (result.state === 'preview') {
			preview = result;
		} else if (result.state === 'dropped') {
			dropped = result.remote === 'failed' ? '실험을 보관했습니다. 공유 브랜치는 삭제하지 못했습니다.'
				: result.remote === 'deleted' ? '실험을 보관하고 공유 브랜치를 삭제했습니다.'
					: '실험을 보관했습니다. 보관 기한 안에 버린 실험 복원에서 되살릴 수 있습니다.';
		} else {
			const messages: Partial<Record<ExperimentCommand['action'], string>> = {
				take: '이제 허브에서 편집할 수 있습니다.', give: '이제 파일로 편집할 수 있습니다.',
				abort: '가져오기를 중단했습니다.' + (result.state === 'updated' && result.kept
					? ` 충돌 파일에서 고친 내용 ${result.kept.files}개는 커밋 ${result.kept.commit.slice(0, 9)}에 보관했습니다.` : ''),
				finish: '처음 두 커밋을 합쳐 저장했습니다.',
				resolve: '선택한 항목을 확정했습니다.', catchup: '라이브의 변경을 가져왔습니다.'
			};
			const message = result.state === 'landed' ? landedText(result)
				: result.state === 'updated' ? messages[command.action]
					: command.action === 'catchup' ? '새로 가져올 것이 없습니다.' : '이미 라이브에 반영된 커밋입니다.';
			await refresh(message);
			// 고를 것이 남았으면 아직 가져온 것이 아니다. 무엇을 할지는 아래의 충돌 목록이 적는다
			if (command.action === 'catchup' && manage?.parent) notice = '라이브와 실험이 같은 곳을 다르게 고쳤습니다.';
			return;
		}
		await focusHeading();
	}
</script>

<Dialog.Root open onOpenChange={(value) => { if (!value && pending !== 'write') close(); }}>
	<!--
		읽는 동안과 읽은 뒤의 높이가 달라, 닫는 단추를 내용 아래에 두면 누르기 전에 옮겨 간다. 오른쪽 위에 둔다.
		확인을 받는 동안에는 「취소」와 실행 단추만 둔다. 닫는 단추까지 있으면 무엇이 그만두는 것인지 헷갈린다.
	-->
	<Dialog.Content
		class="{Dialog.STEADY} min-w-0 overflow-y-auto sm:max-w-md"
		closable={!confirmation && !preview && !gone}
		held={pending === 'write'}
		escapeKeydownBehavior={pending === 'write' ? 'ignore' : 'close'}
		interactOutsideBehavior={pending === 'write' ? 'ignore' : 'close'}
		onOpenAutoFocus={(event) => { event.preventDefault(); void focusHeading(); }}
		onCloseAutoFocus={(event) => event.preventDefault()}
	>
		<Dialog.Header class="min-w-0 text-left">
			<Dialog.Title>
				<span bind:this={heading} tabindex="-1" class="block outline-none">{title}</span>
			</Dialog.Title>
			<Dialog.Description class="break-keep wrap-anywhere">{description}</Dialog.Description>
		</Dialog.Header>

		{#if dirty()}
			<p role="alert" class="rounded-md border bg-muted p-3 break-keep">이 탭의 저장 완료를 확인할 수 없습니다. 편집기로 돌아가 저장 상태를 확인하세요.</p>
		{/if}
		{#if notice}<p role="status" class="leading-relaxed break-keep whitespace-pre-line wrap-anywhere">{notice}</p>{/if}
		{#if error}
			<p role="alert" class="rounded-md border border-destructive/40 bg-destructive/5 p-3 leading-relaxed break-keep whitespace-pre-line wrap-anywhere">{error}</p>
		{:else if dropped}
			<div class="min-w-0 space-y-3 break-keep">
				<p role="status">{dropped}</p>
				{#if gone}<Button onclick={close}>라이브로 돌아가기</Button>{/if}
			</div>
		{:else if pending === 'read'}
			<p role="status" class="text-muted-foreground">상태를 확인하고 있습니다.</p>
		{:else if mode === 'manage' && !target}
			<ul use:scrollFocus class="max-h-64 space-y-2 overflow-y-auto p-1" aria-label="실험">
				{#each available as entry (entry)}
					<li><Button variant="outline" class="w-full justify-start" onclick={() => { target = entry; void refresh(); }}>
						<span class="truncate">{entry}</span>
					</Button></li>
				{/each}
			</ul>
		{:else if mode === 'create' && catalog}
			<form class="space-y-2" onsubmit={(event) => {
				event.preventDefault();
				if (catalog && canCreate) void submit({ action: 'create', name, base: catalog.base });
			}}>
				<div class="flex items-center justify-between gap-2">
					<Label for={id}>실험 이름</Label>
					<Button type="button" size="sm" variant="outline" disabled={locked}
						onclick={() => { name = suggestion; input?.focus(); input?.select(); }}>{suggestion} 사용</Button>
				</div>
				<Input id={id} placeholder={suggestion} bind:ref={input} bind:value={name} maxlength={64} autocapitalize="none" autocomplete="off" spellcheck={false}
					class="text-base md:text-xs/relaxed" disabled={pending === 'write'}
					aria-invalid={problem !== null} aria-describedby={id + '-help'} />
				<p id={id + '-help'} aria-live="polite" class={['text-xs break-keep', problem === null ? 'text-muted-foreground' : 'text-destructive']}>
					{#if problem !== null}<span class="font-medium">{problem}</span><br />{/if}
					영문 소문자와 숫자를 하이픈으로 이을 수 있습니다. 최대 64자이며 main은 사용할 수 없습니다.
				</p>
				<Label for={id + '-label'}>표시 이름 (선택)</Label>
				<Input id={id + '-label'} bind:value={label} maxlength={40} placeholder="예를 들어 발표 연습" disabled={locked} />
				<p class="text-xs text-muted-foreground">한글로 적어도 됩니다. 이 브라우저의 실험 메뉴에만 표시됩니다.</p>
				<Button type="submit" class="mt-2 w-full" disabled={!canCreate}>실험 만들기</Button>
			</form>
		{:else if mode === 'restore' && catalog}
			{#if catalog.archives.length}
				<ul use:scrollFocus class="max-h-64 divide-y overflow-y-auto p-1" aria-label="보관한 실험">
					{#each catalog.archives as archive (archive.id)}
						<li class="flex items-center justify-between gap-3 py-3">
							<div class="min-w-0">
								<p class="font-medium wrap-anywhere">{archive.name}</p>
								<p class="text-xs text-muted-foreground">{new Date(archive.archivedAt).toLocaleString('ko-KR')} · {archive.commit.slice(0, 8)}</p>
							</div>
							<Button variant="outline" disabled={locked} aria-label={archive.name + ' 복원'}
								onclick={() => submit({ action: 'restore', archive: archive.id })}>복원</Button>
						</li>
					{/each}
				</ul>
			{:else}
				<p>복원할 실험이 없습니다.</p>
			{/if}
		{:else if manage}
			{@const work = manage.name}
			{#if !preview && (!confirmation || confirmation === 'land')}
				{#if comparison.scope}
					<ExperimentScope changes={comparison.scope} display={confirmation === 'land' ? 'confirm' : 'summary'} />
					{#if comparison.waiting}
						<p role="status" class="text-xs break-keep wrap-anywhere">실험의 컴포넌트를 읽는 중이며, 끝나면 합칠 수 있는지 자동으로 다시 확인합니다.</p>
					{:else}
						{#each comparison.scope.blocks as block, index (index)}
							<p class="text-xs break-keep wrap-anywhere">{block.message}</p>
						{/each}
					{/if}
				{:else if comparison.problem}
					<p role="alert" class="break-keep">{comparison.problem}</p>
				{:else}
					<p class="text-muted-foreground">합칠 범위를 확인하고 있습니다.</p>
				{/if}
			{/if}
			{#if preview}
				<div class="space-y-2 break-keep">
					<p class="font-medium">실험을 버리시겠습니까?</p>
					<p>
						{#if preview.unlanded || preview.changed}
							라이브에 없는 저장 {preview.unlanded}개와 저장하지 않은 파일 변경 {preview.changed}개를 보관하고 실험을 닫습니다.
						{:else}
							라이브에 없는 저장이 없습니다. 실험을 보관하고 닫습니다.
						{/if}
					</p>
					{#if preview.remote}
						<p>공유 커밋 <code>{preview.remote.slice(0, 9)}</code>은 기본적으로 유지합니다.</p>
						<ToggleButton pressed={removeShared} disabled={locked} onclick={() => (removeShared = !removeShared)}>공유 브랜치도 삭제</ToggleButton>
						{#if removeShared}<p>다른 기기가 쓰는 공유 브랜치도 삭제합니다. 실험을 복원해도 공유는 복구되지 않습니다.</p>{/if}
					{/if}
				</div>
				<div class="flex flex-wrap gap-2">
					<Button variant="outline" disabled={locked} onclick={() => { reset(); void focusHeading(); }}>취소</Button>
					<Button variant="destructive" disabled={locked} onclick={() => preview && submit({
						action: 'drop', name: work, token: preview.token, remote: removeShared ? preview.remote : null
					})}>{removeShared ? '버리고 공유 브랜치 삭제' : '보관하고 버리기'}</Button>
				</div>
			{:else if warning}
				<div class="min-w-0 space-y-1">
					<h3 bind:this={warningHeading} tabindex="-1" class="text-sm font-semibold outline-none">컴포넌트가 빠집니다</h3>
					<p role="alert" class="leading-relaxed break-keep whitespace-pre-line wrap-anywhere">{warning.message}</p>
				</div>
				<div class="flex flex-wrap justify-end gap-2">
					<Button size="lg" disabled={locked} onclick={() => { reset(); void focusHeading(); }}>취소</Button>
					<Button size="lg" variant="outline" disabled={locked}
						onclick={() => warning && submit({ action: 'land', name: work, confirmMissing: warning.token })}>그래도 합치기</Button>
				</div>
			{:else if confirmation}
				<p class="break-keep">{actions[confirmation].detail}</p>
				<div class="flex flex-wrap gap-2">
					<Button variant="outline" disabled={locked} onclick={() => { reset(); void focusHeading(); }}>취소</Button>
					<Button variant={confirmation === 'abort' ? 'destructive' : 'default'} disabled={locked}
						onclick={() => confirmation && submit({ action: confirmation, name: work })}>
						{actions[confirmation].title} 확인
					</Button>
				</div>
			{:else}
				{#if manage.dirty}
					<p class="break-keep">저장하지 않은 파일 변경이 있습니다. 편집을 끝내고 저장한 뒤 다시 확인하세요.</p>
				{/if}
				{#if manage.parent}
					<div class="space-y-1">
						<h3 class="font-semibold">남은 충돌 {manage.items.length}개</h3>
						<p class="text-xs break-keep text-muted-foreground">해결을 마칠 때까지 자동 저장과 빌드가 멈춥니다. 각 항목에서 남길 내용을 고르세요.
							‘실험 사용’과 ‘라이브 사용’은 고른 쪽의 덱을 통째로 씁니다. 고르지 않은 쪽이 다른 슬라이드에서 고친 것도 빠집니다.</p>
						<Button variant="outline" onclick={() => void askForHelp(work)}>양쪽 변경 보존 요청문 복사</Button>
					</div>
				{/if}
				{#if comparison.comparing}
					<Button variant="outline" disabled={!!pending} onclick={() => { comparison.comparing?.back(status?.tag ?? ''); close(); }}>변경 비교로 돌아가기</Button>
				{:else if !manage.parent}
					<Button variant="outline" href={resolve('/(hub)/w/[name]/changes', { name: work })} data-sveltekit-preload-data={false} onclick={onclose}>바뀐 슬라이드 보기</Button>
				{/if}
				{#if canLand}
					<Button disabled={locked} onclick={() => {
						const current = comparison.comparing;
						if (current) { close(); void tick().then(current.approve); }
						else confirm('land');
					}}>라이브에 합치기</Button>
				{/if}
				{#if manage.owner === 'files'}
					<p class="break-keep">덱을 파일로 편집하는 중입니다. 허브에서는 새 요청을 남길 수 있습니다.</p>
					<Button disabled={locked || manage.dirty} onclick={() => confirm('take')}>허브에서 편집하기</Button>
				{:else}
					{#if manage.parent}
						{#if manage.items.length}
							<ul use:scrollFocus aria-label="미해결 항목" class="max-h-60 divide-y overflow-y-auto p-1">
								{#each manage.items as item (item.id)}
									<li class="space-y-2 py-2">
										<p class="font-medium wrap-anywhere">{item.label} <span class="text-xs text-muted-foreground">{kinds[item.kind]}</span></p>
										<div class="flex flex-wrap gap-2">
											{#if item.slides}
												<div class="grid w-full gap-2 rounded-md border p-2">
													<p class="font-medium">슬라이드별로 합치기</p>
													{#if item.slides.experiment.length}<p>실험 변경 유지 · {item.slides.experiment.join(', ')}번</p>{/if}
													{#if item.slides.live.length}<p>라이브 변경 유지 · {item.slides.live.join(', ')}번</p>{/if}
													{#each item.slides.both as number, index (number)}
														<label>{number}번 슬라이드
															<select class="rounded border bg-background p-1" disabled={locked} value={selections[item.id]?.[index] ?? ''}
																onchange={(event) => {
																	const next = [...(selections[item.id] ?? [])];
																	next[index] = event.currentTarget.value === 'ours' ? 'ours' : 'theirs';
																	selections[item.id] = next;
																}}>
																<option disabled value="">남길 쪽 선택</option>
																<option value="ours">실험</option>
																<option value="theirs">라이브</option>
															</select>
														</label>
													{/each}
													<Button disabled={locked || item.slides.both.some((_, index) => !selections[item.id]?.[index])}
														onclick={() => submit({ action: 'resolve', name: work, item: item.id, choice: selections[item.id] ?? [] })}>장별 선택 적용</Button>
												</div>
											{/if}
											{#each choices as { value, text } (value)}
												<Button variant="outline" disabled={locked} aria-label={item.label + ' ' + text}
													onclick={() => submit({ action: 'resolve', name: work, item: item.id, choice: value })}>{text}</Button>
											{/each}
										</div>
									</li>
								{/each}
							</ul>
						{:else}
							<Button disabled={locked} onclick={() => submit({ action: 'finish', name: work })}>해결 내용 저장</Button>
						{/if}
					{:else}
						<Button variant="outline" disabled={locked || manage.dirty} onclick={() => submit({ action: 'catchup', name: work })}>라이브 변경 가져오기</Button>
					{/if}
					<div class="flex flex-wrap items-center justify-between gap-1 border-t pt-3">
						<Button variant="ghost" disabled={locked || manage.dirty} onclick={() => confirm('give')}>파일로 편집하기</Button>
						{#if manage.parent}
							<Button variant="destructive" disabled={locked} onclick={() => confirm('abort')}>가져오기 중단</Button>
						{:else}
							<Button variant="destructive" disabled={locked} onclick={() => submit({ action: 'preview', name: work })}>버리기</Button>
						{/if}
					</div>
				{/if}
			{/if}
		{/if}
		{#if pending === 'write'}<p role="status">처리하고 있습니다. 완료될 때까지 기다려 주세요.</p>{/if}
		{#if !confirmation && !preview && !dropped && (error || manage)}
			<Dialog.Footer class="flex-row flex-wrap justify-end gap-2">
				<Button variant="ghost" disabled={!!pending} onclick={() => refresh()}>상태 다시 확인</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
