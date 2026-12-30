<!-- 마지막으로 확인한 목록에 없는 파일은 다시 만들지 않는다. 메모리에 남은 변경만 복사하거나 버린다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { writeClipboard } from '$hub-ui/parts/clipboard.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { librarySession } from './library.svelte.ts';
	import type { Catalog, StatementPatch } from './browser.client.ts';
	import type { ItemPatchJson } from './catalog.client.ts';

	let { session, data }: { session: ReturnType<typeof librarySession>; data: Catalog } = $props();
	const items = $derived(new Set(data.items.map((item) => item.id)));
	const statements = $derived(new Set(data.statements.map((item) => item.id)));
	let notice = $state({ key: '', text: '' });

	// 좁은 화면에서 맨 아래 편집 칸이 없어졌을 때만 상단의 초안으로 돌아간다.
	$effect.pre(() => {
		const catalog = data;
		const field = document.activeElement;
		if (!(field instanceof HTMLTextAreaElement) || !field.closest('[data-library]')) return;
		void tick().then(() => {
			if (data === catalog && !field.isConnected && document.activeElement === document.body) {
				document.querySelector<HTMLElement>('[data-removed-draft]')?.focus();
			}
		});
	});

	/** 메모만 고쳤다면 그 글과 줄바꿈을 그대로 복사한다. 지운 칸도 변경으로 남긴다. */
	function judgment(draft: ItemPatchJson) {
		const { favorite, marks } = draft;
		const lines = [];
		if (favorite !== undefined) lines.push(favorite ? '즐겨찾기' : '즐겨찾기 해제');
		if (marks?.like !== undefined) lines.push(marks.like === null ? '평가 해제' : marks.like ? '좋아요' : '싫어요');
		if (marks?.reasons) lines.push(marks.reasons.join(' · ') || '이유 삭제');
		if (marks?.note !== undefined) lines.push(marks.note || '메모 삭제');
		return lines.join('\n');
	}

	function sentence(draft: StatementPatch) {
		if ('text' in draft) return draft.text || '취향 메모 삭제';
		return draft.state === 'confirmed' ? '확인' : '거절';
	}

	async function copy(key: string, text: string) {
		try {
			await writeClipboard(text);
			notice = { key, text: '내용을 복사했습니다.' };
		} catch {
			notice = { key, text: '위의 글을 직접 선택해 복사해 주세요.' };
		}
	}

	async function discard(remove: () => void) {
		remove();
		await tick();
		document.getElementById('library-search')?.focus();
	}
</script>

{#snippet recovered(key: string, title: string, text: string, saving: boolean, remove: () => void)}
	<section aria-label={title + '에 저장하지 않은 내용'} tabindex="-1" data-removed-draft class="scroll-mt-12 space-y-2 border border-border bg-muted p-3">
		<p role="alert"><strong class="block">{title}</strong>목록에서 삭제되어 아래 내용을 저장할 수 없습니다.</p>
		<p class="max-h-40 overflow-y-auto whitespace-pre-wrap select-all">{text}</p>
		<div class="flex flex-wrap items-center gap-2">
			<Button variant="outline" onclick={() => copy(key, text)}>내용 복사</Button>
			<Button variant="ghost" disabled={saving} onclick={() => discard(remove)}>내용 삭제</Button>
			{#if notice.key === key}<span role="status">{notice.text}</span>{/if}
		</div>
	</section>
{/snippet}

{#each session.items as [id, editor] (id)}
	{#if !items.has(id) && editor.draft}
		{@render recovered('item/' + id, editor.base?.value.title ?? id, judgment(editor.draft), editor.saving, () => session.items.delete(id))}
	{/if}
{/each}
{#each session.statements as [id, editor] (id)}
	{#if !statements.has(id) && editor.draft}
		{@render recovered('statement/' + id, editor.base?.value.text ?? id, sentence(editor.draft), editor.saving, () => session.statements.delete(id))}
	{/if}
{/each}
