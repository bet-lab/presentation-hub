<script lang="ts">
	import CopyIcon from '@lucide/svelte/icons/copy';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { askText } from './ask.client.ts';
	import type { RequestRow } from './request.client.ts';

	let { workspace, rows, all = false, primary = false, disabled = false }: {
		workspace: string | null; rows: readonly RequestRow[]; all?: boolean; primary?: boolean; disabled?: boolean;
	} = $props();
	const scope = $derived(all ? (rows.length === 1 ? '열린 요청 1건' : '열린 요청 전체 ' + rows.length + '건') : '이 요청만');
	let trigger = $state<HTMLElement | null>(null);
	let field = $state<HTMLTextAreaElement | null>(null);
	let showing = $state(false);
	let text = $state('');
	let result = $state<'pending' | 'copied' | 'blocked'>('pending');
	let attempt = 0;

	// 저장 직후에는 대상의 이름이 뒤늦게 채워진다. 같은 파일·판이면 처음 복사한 문구를 그대로 보여 주고 다시 쓴다.
	const version = $derived(JSON.stringify([workspace, ...rows.map(({ file, etag }) => [file, etag]).sort()]));
	let opened = '';
	$effect(() => {
		if (showing && version !== opened) toggle(false);
	});

	function toggle(value: boolean) {
		showing = value;
		if (!value) {
			attempt++;
			return;
		}
		opened = version;
		text = askText(workspace, rows);
		void copy();
	}

	async function copy() {
		if (disabled || !showing || version !== opened) return;
		const ticket = ++attempt;
		result = 'pending';
		try {
			await navigator.clipboard.writeText(text);
			if (ticket === attempt) result = 'copied';
		} catch {
			if (ticket === attempt) result = 'blocked';
		}
	}

	function selectText() {
		field?.focus();
		field?.select();
	}

	// 긴 문구의 끝으로 스크롤되면 첫 줄의 작업 공간과 요청 건수를 볼 수 없다.
	function showStart(event: Event) {
		event.preventDefault();
		if (!field) return;
		field.setSelectionRange(0, 0);
		field.focus();
		field.scrollTop = 0;
	}
</script>

<Dialog.Root bind:open={() => showing, toggle}>
	<Dialog.Trigger bind:ref={trigger} {disabled} class={[buttonVariants({ variant: primary ? 'default' : 'outline' }), 'max-w-full max-sm:w-full [@media(hover:none)]:min-h-11']}>
		{#if !all}<CopyIcon aria-hidden="true" />{/if}{scope} 복사
	</Dialog.Trigger>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
		onOpenAutoFocus={showStart}
		onCloseAutoFocus={(event) => { event.preventDefault(); trigger?.focus(); }}>
		<Dialog.Header>
			<Dialog.Title>{all ? scope : '요청 1건'} 전달</Dialog.Title>
			<Dialog.Description role="status" class="break-keep">
				{result === 'copied' ? '복사했습니다. 에이전트 대화에 붙여 넣어 주세요.'
					: result === 'blocked' ? '자동으로 복사할 수 없습니다. 아래 문구를 선택해 직접 복사해 주세요.'
					: '보낼 말을 복사하고 있습니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<Textarea bind:ref={field} aria-label="에이전트에게 보낼 말" value={text} readonly rows={all ? 8 : 7}
			class="max-h-[45dvh] min-w-0 field-sizing-fixed wrap-anywhere" />
		<Dialog.Footer class="flex-col sm:items-center">
			<Button variant="ghost" class="sm:mr-auto" onclick={selectText}>문구 전체 선택</Button>
			<Button variant="outline" onclick={copy} disabled={disabled || result === 'pending'}><CopyIcon aria-hidden="true" />다시 복사</Button>
			<Dialog.Close class={buttonVariants()}>닫기</Dialog.Close>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
