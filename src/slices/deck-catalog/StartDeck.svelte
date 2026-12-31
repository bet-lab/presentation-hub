<!--
	새 덱을 어떻게 시작할지 고르는 창. 빈 덱과 복제는 고른 뒤 만들기 창(CreateDeck)에 넘긴다. 허브는 에이전트를 부르지 않으므로,
	에이전트에게 맡기는 길은 부탁할 글을 주고 사람이 복사해 붙여 넣는다.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import BotIcon from '@lucide/svelte/icons/bot';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import FileIcon from '@lucide/svelte/icons/file';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import CardPicture from './CardPicture.svelte';
	import { deckName, type DeckListJson } from './list.wire.ts';
	import { agentRequest, REQUEST_FILE } from './start-deck.client.ts';

	let { list, writable, workspace, thumbnailUrl, blank, duplicate }: {
		/** 최근에 고친 차례의 덱 */
		list: DeckListJson | null;
		/** 창을 연 뒤에도 바뀔 수 있다. 잠기면 허브가 덱을 만드는 길만 끈다 */
		writable: boolean;
		workspace?: string;
		thumbnailUrl: (id: string, input: string | undefined, turn: number) => string;
		blank(opener: HTMLElement): void;
		duplicate(id: string, name: string, opener: HTMLElement): void;
	} = $props();

	type Step = 'choose' | 'agent' | 'copy';
	let open = $state(false);
	let step = $state<Step>('choose');
	let text = $state('');
	let copied = $state<'yes' | 'failed' | null>(null);
	let content = $state<HTMLElement | null>(null);
	let opener: HTMLElement | undefined;
	/** 만들기 창에 넘겼으면 초점은 그 창이 가져간다 */
	let handed = false;

	const decks = $derived(list?.decks ?? []);
	const ways = $derived([
		{ label: '에이전트용 요청문 만들기', about: '요청문을 복사해 PPT·PDF·원고와 함께 에이전트 대화에 붙여 넣으세요.', Icon: BotIcon, off: false, run: () => go('agent') },
		...(decks.length > 0 ? [{ label: '있는 덱에서 시작하기', about: '비슷한 덱을 복제해 내용만 바꿉니다.', Icon: CopyIcon, off: !writable, run: () => go('copy') }] : []),
		{ label: '빈 덱 만들기', about: '슬라이드를 하나씩 골라 직접 채웁니다.', Icon: FileIcon, off: !writable, run: () => hand(blank) }
	]);

	export function show(trigger: HTMLElement) {
		if (open) return;
		opener = trigger;
		step = 'choose';
		text = agentRequest(workspace);
		copied = null;
		handed = false;
		open = true;
	}

	/** 단계를 바꾸면 누른 단추가 사라진다. 새 단계의 첫 조작으로 초점을 옮기고, 부탁할 글은 고쳐 적을 자료의 위치를 골라 둔다. */
	async function go(next: Step) {
		step = next;
		copied = null;
		await tick();
		const first = content?.querySelector<HTMLElement>('[data-first]');
		first?.focus();
		const at = text.indexOf(REQUEST_FILE);
		if (first instanceof HTMLTextAreaElement && at >= 0) first.setSelectionRange(at, at + REQUEST_FILE.length);
	}

	function hand(run: (trigger: HTMLElement) => void) {
		if (!opener || !writable) return;
		handed = true;
		open = false;
		run(opener);
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = 'yes';
		} catch {
			copied = 'failed';
		}
	}
</script>

{#snippet locked()}
	<p role="status" class="text-2xs break-keep text-muted-foreground empty:hidden">{writable ? '' : '지금은 저장할 수 없어 덱을 만들 수 없습니다.'}</p>
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content bind:ref={content} class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
		onCloseAutoFocus={(event) => { event.preventDefault(); if (!handed) opener?.focus(); }}>
		{#if step === 'choose'}
			<Dialog.Header>
				<Dialog.Title>새 덱을 어떻게 시작할까요?</Dialog.Title>
				<Dialog.Description>어느 쪽이든 나중에 편집기에서 글과 순서를 고칠 수 있습니다.</Dialog.Description>
			</Dialog.Header>
			<ul class="grid gap-2">
				{#each ways as { label, about, Icon, off, run }, index (label)}
					<li>
						<button type="button" data-first={index === 0 ? '' : undefined} disabled={off} onclick={run}
							class="flex w-full items-start gap-3 rounded-md border p-3 text-left outline-none enabled:hover:bg-muted disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring">
							<Icon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
							<span class="grid min-w-0 gap-0.5">
								<span class="font-semibold">{label}</span>
								<span class="text-2xs text-pretty break-keep text-muted-foreground">{about}</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
			{@render locked()}
		{:else if step === 'agent'}
			<Dialog.Header>
				<Dialog.Title>에이전트용 요청문 만들기</Dialog.Title>
				<Dialog.Description class="break-keep">자료의 위치를 고쳐 적고 복사한 뒤, 허브가 켜진 컴퓨터의 에이전트에게 붙여 넣으세요.</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-1.5">
				<Label for="agent-request">부탁할 글</Label>
				<Textarea id="agent-request" data-first bind:value={text} rows={7} oninput={() => copied = null} />
				<p role="status" class="min-h-lh text-2xs text-muted-foreground">
					{copied === 'yes' ? '복사했습니다. 에이전트에게 붙여 넣으세요.' : copied === 'failed' ? '복사하지 못했습니다. 글을 직접 골라 복사해 주세요.' : ''}
				</p>
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => go('choose')}>뒤로</Button>
				<Button disabled={text.trim() === ''} onclick={copy}>글 복사</Button>
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>어느 덱에서 시작할까요?</Dialog.Title>
				<Dialog.Description>고른 덱은 그대로 두고 사본을 만듭니다.</Dialog.Description>
			</Dialog.Header>
			<ul class="-mx-1 grid max-h-[50dvh] gap-0.5 overflow-y-auto p-1">
				{#each decks as deck, index (deck.id)}
					<li>
						<button type="button" data-first={index === 0 ? '' : undefined} disabled={!writable}
							class="flex w-full items-center gap-3 rounded-md p-1.5 text-left outline-none enabled:hover:bg-muted disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring"
							onclick={() => hand((trigger) => duplicate(deck.id, deckName(deck), trigger))}>
							<span class="w-thumb shrink-0">
								<CardPicture url={(turn) => thumbnailUrl(deck.id, deck.bake?.input, turn)} generation={list?.generation} empty={deck.segmentCount === 0} visible small />
							</span>
							<span class="grid min-w-0 gap-0.5">
								<span class="line-clamp-2 font-medium text-pretty wrap-anywhere">{deckName(deck)}</span>
								<span class="text-2xs text-muted-foreground tabular-nums">{#if deck.excluded}발표 {deck.segmentCount}장 · 제외 {deck.excluded}장{:else}슬라이드 {deck.segmentCount}장{/if}</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
			{@render locked()}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => go('choose')}>뒤로</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
