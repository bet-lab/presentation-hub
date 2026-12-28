<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import { setMode, userPrefersMode } from 'mode-watcher';
	import CoveredFrame from '$hub-ui/parts/CoveredFrame.svelte';
	import { buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { readBuildEvent } from './catalog.wire.ts';
	import { createCoverKeys, isHubShortcut } from './cover-keys.client.ts';
	import { createEmbedPlayer, drawing } from './embed-player.svelte.ts';
	import type { EmbedPageJson } from './embed.wire.ts';
	import { createGenerationSync } from './generation-sync.client.ts';
	import { createPlayerDocuments } from './player-documents.svelte.ts';
	import { framePlayer, playerDocumentOf, type PlayerDocumentJson } from './player-frame.wire.ts';

	// 플레이어를 덮개 아래에 넣은 화면. 주소의 ?deck= 로 고른 덱을 ?at= 의 정지 자리(없으면 0)부터 플레이어에 펴고, 무대의 키는
	// key 메시지로 넘긴다. 서버의 build 알림(SSE)을 받아 새 세대면 데이터를 다시 읽고 덱을 그 처음 자리부터 다시 보낸다.
	// 플레이어 문서는 플레이어 파일이 바뀐 세대가 올 때만 다시 띄운다. 새 문서가 다 읽힐 때까지는 앞 문서에 입력을 보내지 않고
	// 그 답도 읽지 않는다(화면은 그리는 중).

	let { page }: { page: EmbedPageJson } = $props();

	const MODES = [
		{ value: 'light', label: '밝게' },
		{ value: 'dark', label: '어둡게' },
		{ value: 'system', label: '시스템' }
	] as const;

	let frame = $state<HTMLIFrameElement | null>(null);
	let interactive = $state(false);
	let shortcutsOpen = $state(false);
	let theme = $state('');
	// 다 읽힌 플레이어 문서. 띄우려는 문서가 다 읽히면 덱을 보내고, 새 문서가 다 읽힐 때마다 다시 보낸다
	const documents = createPlayerDocuments();

	let shown: PlayerDocumentJson | null = null;
	const player = $derived.by(() => {
		shown = framePlayer(shown, playerDocumentOf(page.generation));
		return shown;
	});
	const themes = $derived(Object.keys(page.generation?.themes ?? {}));
	const title = $derived(page.deck.ok ? page.deck.deck.title : '덱');

	const embed = createEmbedPlayer({ post: (message) => frame?.contentWindow?.postMessage(message, location.origin) });
	const keys = createCoverKeys();

	// 이 페이지가 떠 있는 동안 시작을 들은 이동의 수. 이동이 시작되면 돌고 있던 다시 읽기의 결과가 버려진다. 앞 이동이 끝나기 전에
	// 겹쳐 시작된 이동은 진행 중인 이동을 가리키는 값(navigating.complete)이 바뀐 것으로 안다
	let moves = 0;
	beforeNavigate(() => {
		moves += 1;
	});

	const noteDocument = (): void => {
		documents.note(frame?.contentDocument);
	};

	$effect(() => {
		const generation = page.generation;
		const deck = page.deck;
		// 서버가 덱을 열지 못했으면(새 세대에서 덱 파일이 깨진 것 등) 앞 덱의 자리·알림·실패를 남기지 않고 입력도 보내지 않는다
		if (generation === null || !deck.ok) {
			untrack(() => embed.clear());
			return;
		}
		// 띄우려는 문서가 아직 다 읽히지 않았으면 iframe 에는 앞 문서가 있다. 그 문서에 입력을 보내지 않고 답도 읽지 않는다.
		// 새 문서가 다 읽히면 이 $effect 가 다시 돌아 덱을 보내고, 그때부터 다시 받는다
		if (!documents.ready(player?.src ?? null)) {
			untrack(() => embed.clear());
			return;
		}
		untrack(() => {
			theme = deck.deck.theme;
			embed.deck(generation, deck.deck, page.at);
		});
	});

	// 보내지 않았으면(거절 뒤, 덱 없음, 문서 대기) 메뉴의 테마 표시를 바꾸지 않는다
	const pickTheme = (id: string): void => {
		if (embed.theme(id)) theme = id;
	};

	const coverKeyDown = (event: KeyboardEvent): void => {
		const result = keys.down(event);
		if (result.prevent) event.preventDefault();
		if (result.send !== null) embed.key(result.send);
	};

	const windowKeyDown = (event: KeyboardEvent): void => {
		if (!isHubShortcut(event) || event.defaultPrevented) return;
		event.preventDefault();
		shortcutsOpen = true;
	};

	onMount(() => {
		// 하이드레이션 전에 플레이어 문서가 이미 다 읽혔으면 load 이벤트를 놓쳤다
		noteDocument();

		const onMessage = (event: MessageEvent): void => {
			if (event.source !== frame?.contentWindow || event.origin !== location.origin) return;
			embed.receive(event.data);
		};
		addEventListener('message', onMessage);

		const sync = createGenerationSync({
			rendered: () => page.generation?.id ?? null,
			moves: () => moves,
			pending: () => navigating.complete,
			refresh: async () => {
				await invalidateAll();
				await tick();
			}
		});
		const events = new EventSource('/events');
		events.addEventListener('build', (event: MessageEvent<string>) => {
			const build = readBuildEvent(event.data);
			if (build?.ok === true) sync.built(build.generation);
		});

		return () => {
			removeEventListener('message', onMessage);
			events.close();
			sync.stop();
		};
	});
</script>

<svelte:window onkeydown={windowKeyDown} />

<main class="mx-auto grid max-w-6xl gap-4 p-6" data-testid="embed-page" data-generation={page.generation?.id ?? ''}>
	<div class="flex items-center justify-between gap-4">
		<h1 class="text-xl font-semibold">{title}</h1>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger class={buttonVariants({ variant: 'outline' })} data-testid="embed-menu">보기</DropdownMenu.Trigger>
			<!-- 비모달 메뉴: bits-ui 2 의 메뉴는 Root 에 modal 이 없고, Content 의 preventScroll(기본 참)이 body 에 overflow: hidden 과
			     pointer-events: none 을 건다. 그것을 끄면 열린 동안에도 iframe 이 포인터를 받을 수 있으므로, 무대 위 누르기는 덮개가
			     허브 문서에서 받아 바깥 누르기로 메뉴를 닫는다 -->
			<DropdownMenu.Content align="end" class="w-56" preventScroll={false}>
				<DropdownMenu.Group>
					<DropdownMenu.GroupHeading>덱 테마</DropdownMenu.GroupHeading>
					<DropdownMenu.RadioGroup value={theme}>
						{#each themes as id (id)}
							<DropdownMenu.RadioItem value={id} onSelect={() => pickTheme(id)}>{id}</DropdownMenu.RadioItem>
						{/each}
					</DropdownMenu.RadioGroup>
				</DropdownMenu.Group>
				<DropdownMenu.Separator />
				<DropdownMenu.Group>
					<DropdownMenu.GroupHeading>화면 모드</DropdownMenu.GroupHeading>
					<DropdownMenu.RadioGroup value={userPrefersMode.current}>
						{#each MODES as item (item.value)}
							<DropdownMenu.RadioItem value={item.value} onSelect={() => setMode(item.value)}>{item.label}</DropdownMenu.RadioItem>
						{/each}
					</DropdownMenu.RadioGroup>
				</DropdownMenu.Group>
				<DropdownMenu.Separator />
				<DropdownMenu.CheckboxItem bind:checked={interactive}>화면에서 직접 조작</DropdownMenu.CheckboxItem>
				<DropdownMenu.Item onSelect={() => (shortcutsOpen = true)}>
					단축키
					<DropdownMenu.Shortcut>?</DropdownMenu.Shortcut>
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>

	<CoveredFrame
		bind:frame
		src={player?.src ?? null}
		title={title}
		label="슬라이드. 방향키로 이전·다음 장면으로 갑니다"
		{interactive}
		class="aspect-video overflow-hidden border border-border"
		onload={noteDocument}
		onkeydown={coverKeyDown}
		onkeyup={(event) => keys.up(event)}
		onblur={() => keys.reset()}
	/>

	<!-- 세대가 없다는 것과 덱 오류는 따로 보인다. 지금 자리 줄은 그리는 중(대기)과 그린 자리를 가른다. 플레이어가 덱을 거절했거나
	     첫 자리의 준비됨이 실패했으면 그 줄 대신 아래 실패 글이 까닭을 적는다 -->
	<div class="grid gap-1 text-sm" aria-live="polite">
		{#if page.generation === null}
			<p class="text-muted-foreground" data-testid="embed-no-generation">슬라이드를 아직 준비하지 못했습니다.</p>
		{/if}
		{#if !page.deck.ok}
			<ul class="grid gap-1 text-destructive" data-testid="embed-deck-errors">
				{#each page.deck.errors as issue, i (i)}
					<li><code>{issue.rule}</code> {issue.message}</li>
				{/each}
			</ul>
		{:else if page.generation !== null && (embed.view.at !== null || drawing(embed.view))}
			<p class="text-muted-foreground" data-testid="embed-stop" data-at={embed.view.at ?? ''}>
				{embed.view.at === null ? '그리는 중' : `${embed.view.at + 1}번째 장면`}
			</p>
		{/if}
		{#each embed.view.notices as notice, i (i)}
			<p data-testid="embed-notice" data-kind={notice.kind}>{notice.text}</p>
		{/each}
		{#if embed.view.failure !== null}
			<p class="text-destructive" data-testid="embed-failure">{embed.view.failure}</p>
		{/if}
	</div>
</main>

<Dialog.Root bind:open={shortcutsOpen}>
	<Dialog.Content data-testid="shortcuts-dialog">
		<Dialog.Header>
			<Dialog.Title>단축키</Dialog.Title>
			<Dialog.Description>슬라이드를 누른 뒤 쓰는 단축키</Dialog.Description>
		</Dialog.Header>
		<dl
			class="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2 [&_dt]:flex [&_dt]:flex-wrap [&_dt]:gap-1 [&_kbd]:rounded-sm [&_kbd]:border [&_kbd]:px-1.5 [&_kbd]:font-sans [&_kbd]:text-xs"
		>
			<dt><kbd>→</kbd> <kbd>↓</kbd> <kbd>Space</kbd> <kbd>PageDown</kbd></dt>
			<dd>다음 장면</dd>
			<dt><kbd>←</kbd> <kbd>↑</kbd> <kbd>PageUp</kbd></dt>
			<dd>이전 장면</dd>
			<dt><kbd>Home</kbd> <kbd>End</kbd></dt>
			<dd>처음과 끝</dd>
			<dt><kbd>?</kbd></dt>
			<dd>이 창</dd>
		</dl>
	</Dialog.Content>
</Dialog.Root>
