<!-- 고칠 점. 구간마다 여러 개를 적어 두고 위의 단추로 한꺼번에 보낸다 -->
<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { stopName } from './change-list.client.ts';
	import { placeKey } from './notes.client.ts';
	import type { ReviewView } from './review-view.svelte.ts';

	let { view }: { view: ReviewView } = $props();
	const id = $props.id();
	const mine = $derived(view.row ? view.notesOf(view.row.id) : []);
	/** 합치는 동안 적은 글은 합친 뒤에 갈 곳이 없다. */
	const landing = $derived(view.review.doing === 'land');
</script>

{#snippet written(place: string, text: string, erase: () => void, gone = false)}
	<li class="mt-1.5 flex items-start justify-between gap-2 rounded-md bg-muted py-1.5 pr-1.5 pl-2.5 text-xs" data-note>
		<div class="min-w-0">
			<p class="wrap-anywhere whitespace-pre-line">{#if place}<span class="mr-1.5 text-muted-foreground">{place}</span>{/if}{text}</p>
			{#if gone}<p class="mt-0.5 text-2xs font-medium text-warning break-keep">실험에 가리킬 슬라이드가 없어 보내지 못했습니다. 부탁할 글로 전하거나 삭제하세요.</p>{/if}
		</div>
		<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:size-11" aria-label="고칠 점 삭제" title="삭제" disabled={!!view.review.doing} onclick={erase}><X /></Button>
	</li>
{/snippet}

{#if view.row}
	<section aria-labelledby={id} data-notes>
		<h3 {id} class="text-xs font-semibold">고칠 점</h3>
		{#if mine.length}<ul>{#each mine as note (note.id)}{@render written(note.stop ? stopName(note.stop) : '', note.text, () => view.remove(note), note.gone)}{/each}</ul>{/if}
		<form class="mt-1.5 flex items-end gap-2" onsubmit={(event) => { event.preventDefault(); view.leave(); }}>
			<Textarea bind:value={() => view.draft, (text) => view.write(text)} rows={2} class="min-h-14 resize-y" aria-labelledby={id} placeholder="이 슬라이드에서 고칠 점을 적습니다." disabled={landing}
				onkeydown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); view.leave(); } }} />
			<Button type="submit" variant="outline" size="lg" class="[@media(hover:none)]:h-11" disabled={!view.draft.trim() || view.full || landing}>남기기</Button>
		</form>
		{#if view.full}<p class="mt-1.5 text-2xs text-muted-foreground break-keep">고칠 점은 한 번에 {view.notes.length}개까지 보냅니다. 먼저 보낸 뒤 이어서 적으세요.</p>{/if}
	</section>
{/if}
{#if view.strays.notes.length || view.strays.drafts.length}
	<section aria-labelledby={id + '-strays'} data-strays>
		<h3 id={id + '-strays'} class="text-xs font-semibold">지금 목록에 없는 슬라이드에 적은 고칠 점</h3>
		<ul>
			{#each view.strays.notes as note (note.id)}{@render written(note.title, note.text, () => view.remove(note), note.gone)}{/each}
			{#each view.strays.drafts as draft (placeKey(draft.deck, draft.segment))}{@render written(draft.title + ' · 남기지 않은 글', draft.text, () => view.erase(draft))}{/each}
		</ul>
	</section>
{/if}
