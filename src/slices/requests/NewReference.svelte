<!-- 새 참고의 주소를 요청으로 남긴다. 넣을 묶음은 고르지 않아도 된다. 남길 수 없는 화면에서는 같은 글을 복사해 에이전트에게 보낼 수 있다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { writeClipboard } from '$hub-ui/parts/clipboard.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { newReferenceText, readAddress, type ReferenceSet } from './new-reference.client.ts';
	import { requestHref } from './reference-request.client.ts';
	import type { KeepDrafts, RequestClient, RequestState } from './request.client.ts';

	let { workspace, client, snapshot, sets, current, keepDrafts }: {
		workspace: string | null; client: RequestClient | undefined; snapshot: RequestState | undefined;
		/** 참고 목록을 읽는 동안에는 null이고, 읽지 못했으면 비어 있다. */
		sets: readonly ReferenceSet[] | null; current: string | undefined; keepDrafts: KeepDrafts;
	} = $props();

	const uid = $props.id();
	let open = $state(false);
	let address = $state('');
	let note = $state('');
	/** 이 요청에 고른 묶음. 묶음에 넣지 않으면 빈 글이고, 아직 고르지 않았으면 보고 있던 묶음을 따른다. */
	let picked = $state<string>();
	let sending = $state(false);
	let error = $state('');
	let wrong = $state(false);
	let copied = $state('');
	let field = $state<HTMLInputElement | null>(null);
	let start = $state<HTMLElement | null>(null);
	const written = () => !!(address.trim() || note.trim());
	untrack(() => keepDrafts)({
		// 잠긴 목록은 요청 부품이 다시 읽는다.
		held: false,
		get drafting() { return written(); },
		refresh: async () => {}
	});

	const chosen = $derived(sets?.find(({ id }) => id === (picked ?? current)));
	const reading = $derived(!sets || !snapshot || snapshot.loading);
	const problem = $derived(snapshot?.error ?? (snapshot?.held ? '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.' : ''));
	/** 읽기 전용이면 글을 복사한다. */
	const copying = $derived(!reading && !problem && !snapshot?.writable);
	const notice = $derived(reading ? '' : problem || (copying ? '읽기 전용이라 요청을 남길 수 없습니다. 글을 복사해 에이전트에게 보내 주세요.' : ''));
	const ready = $derived(!reading && !problem && !sending && !!address.trim());

	/** 취소해도 쓰던 글과 그 묶음은 남는다. 쓴 것이 없으면 다음에는 그때 보는 묶음에서 시작한다. */
	function toggle(value: boolean) {
		if (sending) return;
		open = value;
		wrong = false;
		error = copied = '';
		if (!written()) picked = undefined;
		else if (!value && sets) picked ??= chosen?.id ?? '';
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!ready) return;
		const url = readAddress(address);
		wrong = url === null;
		if (url === null) {
			field?.focus();
			return;
		}
		const text = newReferenceText(url, note);
		if (copying) await copy(text);
		else if (client) await send(client, chosen, text);
	}

	/** 복사 권한이 없어도 글이 창에 남아 직접 고를 수 있다. */
	async function copy(text: string) {
		copied = text;
		try {
			await writeClipboard(text);
			showResult('요청 글을 복사했습니다.');
		} catch { /* 창에 남은 글을 고른다 */ }
	}

	async function send(to: RequestClient, set: ReferenceSet | undefined, text: string) {
		sending = true;
		error = '';
		const result = await to.create({ deck: null, target: set ? { set: set.id } : { library: true }, text });
		sending = false;
		if (!result.ok) {
			error = result.message;
			return;
		}
		address = note = '';
		picked = undefined;
		open = false;
		const url = requestHref(resolve('/').slice(0, -1), workspace, result.request.id);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- requestHref includes the configured base and workspace.
		showResult(set ? `「${set.name}」 묶음에 참고를 넣어 달라고 요청했습니다.` : '새 참고 요청을 저장했습니다. 에이전트에게 전달하세요.', { action: { label: '요청 보기', run: () => void goto(url) } });
	}
</script>

<Dialog.Root bind:open={() => open, toggle}>
	<Dialog.Trigger bind:ref={start} class={buttonVariants({ variant: 'outline' })} data-new-reference>참고 추가</Dialog.Trigger>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
		onOpenAutoFocus={(event) => { event.preventDefault(); field?.focus(); }}
		onCloseAutoFocus={(event) => { event.preventDefault(); start?.focus(); }}>
		<Dialog.Header>
			<Dialog.Title>참고 추가</Dialog.Title>
			<Dialog.Description>주소를 요청으로 저장한 뒤 에이전트에게 전달하세요. 처리가 끝나면 참고에 들어옵니다.</Dialog.Description>
		</Dialog.Header>
		<form class="grid gap-4" onsubmit={submit} novalidate>
			<div class="grid gap-1.5">
				<Label for={uid + '-address'}>주소</Label>
				<Input id={uid + '-address'} class="[@media(hover:none)]:h-11" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck={false}
					aria-invalid={wrong || undefined} aria-describedby={uid + '-address-help'} readonly={sending} bind:ref={field}
					bind:value={() => address, (value) => { address = value; wrong = false; copied = ''; }} />
				<p id={uid + '-address-help'} role={wrong ? 'alert' : undefined} class={wrong ? 'text-destructive' : 'text-2xs text-muted-foreground'}>
					{wrong ? 'https://로 시작하는 웹 주소를 적어 주세요.' : '사이트나 영상의 주소를 적습니다. PDF 파일은 에이전트에게 직접 건네 주세요.'}
				</p>
			</div>
			<div class="grid gap-1.5">
				<Label for={uid + '-note'}>한 줄 설명</Label>
				<Input id={uid + '-note'} class="[@media(hover:none)]:h-11" placeholder="어디가 좋은지 적어 주세요." autocomplete="off" readonly={sending}
					bind:value={() => note, (value) => { note = value; copied = ''; }} />
			</div>
			{#if sets?.length}
				<div class="grid gap-1.5">
					<Label for={uid + '-set'}>넣을 묶음</Label>
					<NativeSelect id={uid + '-set'} class="w-full" disabled={sending} bind:value={() => chosen?.id ?? '', (value) => { picked = value; }}>
						<option value="">묶음에 넣지 않음</option>
						{#each sets as { id, name } (id)}<option value={id}>{name}</option>{/each}
					</NativeSelect>
				</div>
			{/if}
			{#if error || notice}
				<p role={copying && !error ? 'status' : 'alert'} class={['wrap-anywhere', (error || !copying) && 'text-destructive']}>{error || notice}
					{#if snapshot?.error}<Button variant="outline" class="ml-1" onclick={() => client?.refresh()}>다시 불러오기</Button>{/if}
				</p>
			{/if}
			{#if copied}<p class="border border-border bg-muted p-2 whitespace-pre-wrap wrap-anywhere select-all" data-request-text>{copied}</p>{/if}
			<Dialog.Footer>
				<Dialog.Close class={buttonVariants({ variant: 'outline' })} disabled={sending}>취소</Dialog.Close>
				<Button type="submit" class="transition-none" disabled={!ready}>{copying ? '글 복사' : sending ? '저장 중' : '요청 남기기'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
