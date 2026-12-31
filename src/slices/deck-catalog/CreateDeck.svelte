<!--
	목록 한 곳에서 여는 새 덱과 복제 창. 만드는 동안 무엇을 하는지와 지난 시간을 보이고, 그대로 두면 편집기를 연다. 창을 닫거나 목록을
	떠나도 일은 deck-creation.svelte.ts 에서 이어지고 알림이 결과를 말한다.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { draftIssue, sourceTag, themeOptions, themeRefusal, type ChosenSlides, type DeckDraft, type DeckRefusal } from './create-deck.client.ts';
	import { lastCreation } from './creation-time.client.ts';
	import { attachWindow, isMaking, startDeck } from './deck-creation.svelte.ts';
	import { copiedDeckId, newDeckId } from './deck-id.client.ts';
	import type { FinalRow } from './final.wire.ts';
	import type { DeckCreation, DeckJson, DeckLanguage } from './ports.ts';
	import { DEFAULT_THEME, startingTheme, type ListedTheme } from './theme-names.wire.ts';

	const EXISTS_MS = 10_000;

	let { ports, writable, taken, retry, themes = [], recentTheme }: {
		ports: DeckCreation;
		writable: boolean;
		/** 화면이 가진 목록에 그 id가 있는지다. 다른 탭이 방금 만든 덱은 서버가 가린다 */
		taken(id: string): boolean;
		retry(): void;
		/** 빈 덱에서 고를 테마와, 가장 최근에 고친 덱의 테마. 빈 덱을 만들지 않는 화면에는 없다 */
		themes?: readonly ListedTheme[];
		recentTheme?: string;
	} = $props();
	/** 작업 공간이 바뀌면 목록과 함께 새로 그린다. 화면을 떠난 뒤의 확인도 이 이름으로 묻는다 */
	const workspace = untrack(() => ports.workspace);
	let open = $state(false);
	let title = $state('');
	let theme = $state(DEFAULT_THEME);
	let language = $state<DeckLanguage | undefined>();
	let from = $state.raw<{ id: string; name: string } | null>(null);
	/** 이 최종본의 모습으로 시작한다 */
	let final = $state.raw<FinalRow | null>(null);
	/** 고른 슬라이드의 수와, 그 슬라이드만 든 덱. 덱은 창을 연 뒤에 읽는다 */
	let count = $state<number | null>(null);
	let slides = $state.raw<DeckJson | null>(null);
	let preview = $state.raw<ChosenSlides['preview']>();
	/** 사람이 적은 id. 손대기 전에는 제목이나 원본에서 지은 이름을 채워 둔다 */
	let editingAddress = $state(false);
	let written = $state<string | null>(null);
	/** 새 id를 지을 원래 덱. 빈 덱이면 없다 */
	const source = $derived(from?.id ?? final?.deck.id ?? null);
	/** 만드는 중인 덱은 아직 목록에 없다 */
	const inUse = (name: string) => taken(name) || isMaking(name, workspace);
	const id = $derived(written ?? (source ? copiedDeckId(source, inUse) : newDeckId(title, new Date(), inUse)));
	let etag = $state<string | null>(null);
	let error = $state<DeckRefusal | null>(null);
	const fields = $state<{ title: HTMLElement | null; id: HTMLElement | null; theme: HTMLSelectElement | null }>({ title: null, id: null, theme: null });
	/** 이 창이 보고 있는 만들기. 창을 닫으면 놓아 주고 알림에 맡긴다 */
	let work = $state.raw<ReturnType<typeof startDeck> | null>(null);
	const submitting = $derived(work !== null);
	/** 덱을 만들었고 편집기로 옮기는 중인 일. 그 이동이 늦는 동안 창을 닫고 다음 덱을 만들 수 있다 */
	let arriving = $state.raw<typeof work>(null);
	const opening = $derived(work !== null && work === arriving);
	let seconds = $state(0);
	let last = $state<number | null>(null);
	let composing = false;
	let opener: HTMLElement | undefined;
	let request: AbortController | undefined;
	/** 복제할 원본이나 고른 슬라이드를 아직 읽지 못했다 */
	const reading = $derived((from !== null && etag === null) || (count !== null && slides === null));
	const ready = $derived(writable && !submitting && !reading);
	/** 빈 덱이나 고른 슬라이드로 시작해 언어와 테마를 고른다 */
	const styled = $derived(from === null && final === null);
	const refusal = $derived(styled ? themeRefusal(ports, { theme, language, copy: null }, themes) : '');
	const picked = $derived(themes.find(({ id }) => id === theme));
	/** 만들 수는 있지만 덱의 언어를 다 지원하지 않는 테마의 안내 */
	const warning = $derived(styled && !refusal && picked ? ports.languages.warning(language, picked) : '');

	/** 복제할 덱과 채워 둘 제목이거나, 그 모습으로 시작할 최종본이거나, 고른 슬라이드이거나, 앞서 만들지 못한 그 덱이다. 빈 덱이면 null이다 */
	type Wanted = { from: string; name: string; title: string } | { final: FinalRow } | ChosenSlides | { deck: DeckJson } | null;

	/** 복제 창을 연 시점의 원본 태그를 고정한다. 최종본은 바뀌지 않아 태그를 확인하지 않는다. */
	export function show(wanted: Wanted, trigger: HTMLElement) {
		if (!writable || open) return;
		start(wanted, trigger);
	}

	/** 창을 닫은 뒤 만들지 못한 덱을 적은 그대로 다시 연다. 목록을 막 열었으면 권한을 읽기 전이다. */
	function resume(draft: DeckDraft, refusal: DeckRefusal) {
		if (open) return;
		start(draft.copy && 'from' in draft.copy ? { ...draft.copy, title: draft.title } : draft.copy);
		({ title, theme, language } = draft);
		written = draft.id;
		refuse(refusal);
	}

	function start(wanted: Wanted, trigger?: HTMLElement) {
		request?.abort();
		request = new AbortController();
		const { signal } = request;
		opener = trigger;
		from = wanted && 'from' in wanted ? { id: wanted.from, name: wanted.name } : null;
		final = wanted && 'final' in wanted ? wanted.final : null;
		slides = wanted && 'deck' in wanted ? wanted.deck : null;
		count = wanted && 'count' in wanted ? wanted.count : slides?.segments.length ?? null;
		title = from && wanted && 'title' in wanted ? wanted.title : final?.name ?? '';
		theme = wanted && 'theme' in wanted ? wanted.theme : slides?.theme ?? startingTheme(recentTheme, themes);
		language = wanted && 'language' in wanted ? wanted.language : undefined;
		preview = wanted && 'preview' in wanted ? wanted.preview : undefined;
		written = etag = error = null;
		editingAddress = false;
		composing = false;
		open = true;
		if (wanted && 'read' in wanted) {
			void wanted.read(signal).then((got) => {
				if (signal.aborted) return;
				if (got.ok) slides = got.deck;
				else error = { message: got.message };
			});
		}
		if (!from) return;
		void sourceTag(deckUrl(from.id), signal).then((tag) => {
			if (signal.aborted) return;
			etag = tag;
			if (!tag) error = { message: '원본을 확인하지 못했습니다. 복제 창을 다시 열어 주세요.' };
		});
	}

	const deckUrl = (deck: string) => workspace === undefined ? resolve('/api/decks/[id]', { id: deck })
		: resolve('/api/w/[name]/decks/[id]', { name: workspace, id: deck });

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!ready || composing) return;
		const draft: DeckDraft = {
			id: id.trim(), title, theme, ...(language && { language }),
			copy: from && etag ? { from: from.id, name: from.name, etag } : slides ? { deck: slides } : final && { final }
		};
		// 저장하는 동안 목록에 이 덱이 실려도 칸에 채운 이름은 그대로 둔다
		written = draft.id;
		error = null;
		const issue = draftIssue(ports, draft, inUse);
		if (issue) return refuse(issue);
		// 까닭은 테마 칸 아래에 이미 있다.
		if (refusal) return fields.theme?.focus();
		last = lastCreation();
		seconds = 0;
		const mine = work = startDeck({
			draft, ports, exists: async (name) => await sourceTag(deckUrl(name), AbortSignal.timeout(EXISTS_MS)) !== null
		});
		const refused = await mine.answer;
		if (work !== mine) return;
		if (refused) {
			work = null;
			retry();
			return refuse(refused);
		}
		arriving = mine;
		await ports.openEditor(draft.id);
		if (work !== mine) return;
		work = null;
		open = false;
	}

	/** 채워 둔 제목을 골라 두어 바로 새로 적는다. 실패한 덱을 다시 열었으면 거절된 칸에 선다. */
	function begin(event: Event) {
		event.preventDefault();
		const field = fields[error?.field ?? 'title'];
		field?.focus();
		if (field instanceof HTMLInputElement) field.select();
	}

	/** 이유를 보이고 고칠 칸으로 초점을 옮긴다. */
	async function refuse(refusal: DeckRefusal) {
		error = refusal;
		if (refusal.field === 'id') editingAddress = true;
		await tick();
		if (refusal.field) fields[refusal.field]?.focus();
	}

	$effect(() => {
		if (!work) return;
		const { since } = work;
		const timer = setInterval(() => { seconds = Math.floor((performance.now() - since) / 1000); }, 250);
		return () => clearInterval(timer);
	});

	/** 거절된 칸을 고치기 시작하면 앞의 이유를 걷는다. */
	function mended(field: 'title' | 'id') {
		if (error?.field === field) error = null;
	}

	function close(value: boolean) {
		if (value) return;
		// 편집기로 가던 이동은 늦거나 끊길 수 있다. 만든 덱으로 갈 길을 알림에 남긴다.
		if (opening) work?.announce();
		release();
		open = false;
	}

	function release() {
		request?.abort();
		work?.leave();
		work = null;
	}

	onMount(() => attachWindow(workspace, resume));
	onDestroy(release);
</script>

<Dialog.Root {open} onOpenChange={close}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm"
		onOpenAutoFocus={begin}
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>{from ? '덱 복제' : final ? '최종본으로 새 덱 만들기' : '새 덱'}</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{from ? `「${from.name}」의 내용과 첨부 파일을 함께 복제합니다.` : final ? `「${final.name}」의 슬라이드로 시작합니다. 템플릿과 테마는 지금 것으로 그립니다.` : count !== null ? `고른 슬라이드 ${count}장으로 시작합니다. 원래 덱은 그대로입니다.` : '빈 덱을 만듭니다. 제목과 테마는 나중에 바꿀 수 있습니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<form class="grid gap-4" onsubmit={submit} oncompositionstart={() => composing = true} oncompositionend={() => composing = false}>
			<div class="grid gap-1.5">
				<Label for="deck-title">제목</Label>
				<Input id="deck-title" bind:ref={fields.title} aria-invalid={error?.field === 'title' || undefined}
					bind:value={title} oninput={() => mended('title')} disabled={submitting} required />
			</div>
			{#if styled}
				<div class="grid gap-1.5">
					<Label for="deck-language">언어</Label>
					<NativeSelect id="deck-language" bind:value={() => language ?? '', (next) => language = ports.languages.choices.find(({ id }) => id === next)?.id}
						disabled={submitting}>
						<option value="">미확인</option>
						{#each ports.languages.choices as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
					</NativeSelect>
				</div>
				<div class="grid gap-1.5">
					<Label for="deck-theme">테마</Label>
					<NativeSelect id="deck-theme" bind:value={theme} bind:ref={fields.theme} disabled={submitting}
						aria-invalid={!!refusal || undefined} aria-describedby={refusal || warning ? 'deck-theme-language' : undefined}>
						{#each themeOptions(themes, theme, ports.languages, language) as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
					</NativeSelect>
					{#if refusal}<p id="deck-theme-language" role="alert" class="wrap-break-word text-destructive">{refusal}</p>
					{:else if warning}<p id="deck-theme-language" role="status" class="wrap-break-word text-warning">{warning}</p>{/if}
				</div>
				{@render preview?.(theme, language, !!(refusal || warning))}
			{/if}
			<div>
				<Button type="button" variant="link" class="max-w-full justify-start px-0 text-muted-foreground" aria-expanded={editingAddress}
					onclick={() => editingAddress = !editingAddress}><span class="truncate">주소 편집 · {id || '자동 생성'}</span></Button>
				<div class="mt-2 grid gap-1.5" hidden={!editingAddress}>
				<Label for="deck-id">덱 id</Label>
				<p class="text-2xs text-muted-foreground">제목에 맞춰 주소를 자동으로 만듭니다. 그대로 두셔도 됩니다.</p>
				<Input id="deck-id" bind:ref={fields.id} aria-invalid={error?.field === 'id' || undefined}
					aria-describedby={error?.field === 'id' ? 'deck-error deck-id-rule' : 'deck-id-rule'}
					class="font-mono" autocapitalize="none" spellcheck={false} bind:value={() => id, (value) => written = value} oninput={() => mended('id')}
					disabled={submitting} required />
				<p class="text-2xs text-balance text-muted-foreground" id="deck-id-rule">주소에 쓰는 이름입니다. 영문 소문자와 숫자를 쓰고 단어는 하이픈으로 잇습니다.</p>
				</div>
			</div>
			{#if error}
				<p id="deck-error" role="alert" class="wrap-break-word text-destructive">{error.message}</p>
			{:else if work}
				<div class="grid gap-0.5 text-muted-foreground">
					<p role="status">{opening ? '덱을 만들었습니다. 편집기를 여는 중입니다.' : '내용 전체를 검사하고 저장하는 중입니다. 창을 닫아도 이어집니다.'}</p>
					{#if !opening}<p class="text-2xs tabular-nums" data-testid="deck-creation-time">
						{seconds}초 지남{last === null ? '' : ` · 지난번에는 ${Math.max(1, Math.round(last / 1000))}초 걸렸습니다.`}
					</p>{/if}
				</div>
			{:else if !writable}
				<p role="alert">읽기 전용이라 덱을 만들 수 없습니다.</p>
			{/if}
			<Dialog.Footer>
				<!-- 창을 열자마자 뜨고 곧 사라진다. 창의 높이가 바뀌면 누르던 단추가 옮겨 가므로 단추 줄의 빈 자리에 둔다. -->
				{#if reading && !error && !work && writable}
					<p role="status" class="text-muted-foreground max-sm:sr-only sm:me-auto sm:self-center">원본 확인 중</p>
				{/if}
				<Button variant="outline" onclick={() => close(false)}>{submitting ? '닫기' : '취소'}</Button>
				<Button type="submit" class="transition-none" disabled={!ready}>{submitting ? '만드는 중' : from ? '복제' : '만들기'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
