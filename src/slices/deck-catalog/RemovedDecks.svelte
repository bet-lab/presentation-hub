<!--
	지운 덱을 되찾는 창. 덱 목록의 조작부가 연다. 목록은 저장소의 커밋에서 오므로 새로고침한 뒤나 다른 기기에서도 같다. 머리줄의 「최근 삭제」는
	이 탭에서 지운 참고 자료와 최종본, 슬라이드의 것이라 서로 다른 이름을 쓴다.
	열 때마다 새로 받고, 열려 있는 동안 덱 목록(decks)이 바뀌면 조용히 다시 받는다.
-->
<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { madeText } from './final-text.client.ts';
	import { loadRemovedDecks } from './removed-decks.client.ts';
	import type { RemovedDeck, RemovedDecksJson } from './removed-decks.wire.ts';

	let { url, workspace, decks, writable, restore }: {
		/** 지운 덱의 목록 주소 */
		url: string;
		workspace?: string;
		/** 지금 그린 덱 목록. 새로 받을 때마다 다른 값이다 */
		decks: object | null;
		writable: boolean;
		restore: (deck: { id: string; name: string }, commit: string) => void;
	} = $props();

	let open = $state(false);
	let list = $state.raw<RemovedDecksJson | null>(null);
	let failed = $state(false);
	let now = $state(0);
	let opener: HTMLElement | undefined;
	let asking: AbortController | undefined;

	export function show(trigger?: HTMLElement) {
		if (open) return;
		opener = trigger;
		list = null;
		open = true;
	}

	async function load() {
		asking?.abort();
		const { signal } = (asking = new AbortController());
		failed = false;
		const got = await loadRemovedDecks(url, signal);
		if (signal.aborted) return;
		now = Date.now();
		// 다시 받지 못했으면 앞 목록을 남긴다. 낡은 줄의 복원은 서버가 거절한다.
		if (got) list = got;
		else failed = list === null;
	}

	$effect(() => {
		void decks;
		if (open) untrack(() => void load());
	});

	/** 화면에서 되돌릴 수 없는 까닭과 그때 할 일이다. 뒤에 명령이 온다 */
	const REASONS = {
		merge: '다른 변경과 합치는 과정에서 사라진 덱이라 여기서는 복원할 수 없습니다. 실험 폴더에서 다음 명령으로 복원해 주세요.',
		mixed: '다른 변경과 함께 저장된 삭제라 여기서는 복원할 수 없습니다. 실험 폴더에서 다음 명령으로 복원해 주세요.',
		left: '덱 폴더에 파일이 남아 있어 여기서는 복원할 수 없습니다. 실험 폴더에서 남은 파일을 다른 곳으로 옮긴 뒤 다음 명령으로 복원해 주세요.',
		unsure: '이 기기에는 예전 저장 기록이 일부만 있어 마지막 삭제인지 확인할 수 없습니다. 허브를 운영하는 사람이 이 저장소에서 다음 명령으로 전체 기록을 받으면 복원할 수 있습니다.'
	};

	const command = ({ id, commit, why }: RemovedDeck) => why === 'unsure' ? 'git fetch --unshallow' : `hub deck restore ${id} ${commit.slice(0, 12)}`;

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			showResult('명령을 복사했습니다.');
		} catch {
			showFailure('클립보드에 담지 못했습니다.', () => void copy(text), '다시 복사');
		}
	}

	function pick({ id, title: name, commit }: RemovedDeck) {
		open = false;
		restore({ id, name }, commit);
	}

	onDestroy(() => asking?.abort());
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="{Dialog.STEADY} grid-rows-[auto_minmax(0,1fr)] sm:max-w-lg" data-testid="removed-decks"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>최근 삭제한 덱</Dialog.Title>
			<Dialog.Description class="break-keep wrap-anywhere">
				{workspace === undefined ? '라이브에서 삭제한 덱입니다.' : `‘${workspace}’ 실험에서 삭제한 덱입니다. 라이브에서 삭제한 덱은 라이브의 덱 목록에서 복원할 수 있습니다.`}
				복원하면 노트와 버전도 삭제하기 전 그대로 돌아옵니다.
			</Dialog.Description>
		</Dialog.Header>
		<div class="-mx-1 min-h-16 overflow-y-auto px-1">
			{#if list}
				{#if list.decks.length}
					<ul class="divide-y">
						{#each list.decks as deck (deck.id)}
							<li class="flex min-w-0 items-center gap-3 py-2 first:pt-0" data-removed-deck={deck.id}>
								<div class="min-w-0 grow">
									<p class="font-medium wrap-anywhere">{deck.title}</p>
									<p class="text-2xs text-muted-foreground tabular-nums wrap-anywhere">
										{deck.id} · <span class="whitespace-nowrap">{madeText(new Date(deck.at).toISOString(), now)}</span>{deck.by === null ? '' : ` · ${deck.by}`}
									</p>
									{#if deck.why !== null}
										<p class="mt-0.5 break-keep text-pretty text-2xs">{REASONS[deck.why]}</p>
										<div class="mt-1.5 flex items-center gap-1 rounded-md bg-muted ps-2">
											<code class="min-w-0 grow py-1.5 font-mono text-2xs wrap-anywhere">{command(deck)}</code>
											<Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground [@media(hover:none)]:min-w-11" aria-label="{deck.title} 명령 복사" onclick={() => void copy(command(deck))}><CopyIcon /></Button>
										</div>
									{/if}
								</div>
								{#if deck.why === null && writable}
									<Button variant="outline" class="shrink-0 [@media(hover:none)]:min-w-11" aria-label="{deck.title} 복원" onclick={() => pick(deck)}>복원</Button>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="py-6 text-center text-muted-foreground">{list.since === null ? '삭제한 덱이 없습니다.' : '최근에 삭제한 덱이 없습니다.'}</p>
				{/if}
				{#if list.decks.length && !writable}
					<p class="mt-2 break-keep text-muted-foreground">지금은 읽기만 할 수 있어 복원할 수 없습니다.</p>
				{/if}
				{#if list.shallow}
					<p class="mt-2 border-t pt-2 break-keep text-2xs text-muted-foreground">
						이 기기에는 예전 저장 기록이 일부만 있어, 더 오래전에 삭제한 덱은 보이지 않을 수 있습니다.
					</p>
				{:else if list.since !== null}
					<p class="mt-2 border-t pt-2 break-keep text-2xs text-muted-foreground">
						{madeText(new Date(list.since).toISOString(), now)} 이후에 삭제한 덱만 보입니다. 그 전에 삭제한 덱은
						{workspace === undefined ? 'hub deck history 명령으로 찾을 수 있습니다.' : '이 실험의 폴더에서 hub deck history <덱 ID> 명령으로 찾을 수 있습니다.'}
					</p>
				{/if}
			{:else if failed}
				<LoadFailure message="삭제한 덱을 불러오지 못했습니다." retry={() => void load()} class="py-4" />
			{:else}
				<p role="status" class="py-6 text-center text-muted-foreground">불러오는 중입니다.</p>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
