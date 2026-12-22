<script lang="ts">
	import { scrollFocus } from './scroll-focus.client.ts';
	import type { WriteChangeJson } from './write-review.wire.ts';

	let { changes }: { changes: WriteChangeJson[] } = $props();

	const labels = { added: '추가', modified: '수정', deleted: '삭제', mode: '실행 권한 변경' };
</script>

{#snippet permission(mode: NonNullable<WriteChangeJson['modes']>['before'])}
	{#if mode !== null}
		<p class="mt-1 text-2xs">
			실행 권한 <span class="font-medium">{mode === '100755' ? '있음' : '없음'}</span>
		</p>
	{/if}
{/snippet}

{#snippet preview(text: string | null, absent: boolean, label: string)}
	{#if text === null}
		<span class="text-muted-foreground">{absent ? '파일 없음' : '내용을 미리 볼 수 없음'}</span>
	{:else if text === ''}
		<span class="text-muted-foreground">빈 파일</span>
	{:else}
		<div use:scrollFocus role="region" aria-label={label} class="max-h-40 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
			<pre class="font-mono whitespace-pre-wrap wrap-anywhere">{text}</pre>
		</div>
	{/if}
{/snippet}

<ul class="mt-3.5 divide-y overflow-clip rounded-md border" aria-label="변경 파일">
	{#each changes as change (change.path)}
		{@const modes = change.modes}
		{@const modeChanged = modes && modes.before !== modes.after ? modes : null}
		<li>
			<details open>
				<summary class="cursor-pointer bg-muted px-3 py-2 text-2xs wrap-anywhere hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
					<bdi class="me-2 font-mono">{change.path}</bdi>
					<span class="text-muted-foreground">{change.kind === 'modified' && modeChanged ? '수정 · 실행 권한 변경' : labels[change.kind]}</span>
				</summary>
				<dl class="grid min-[32rem]:grid-cols-2">
					<div class="min-w-0 border-b px-3 py-2 min-[32rem]:border-e min-[32rem]:border-b-0">
						<dt class="text-3xs text-muted-foreground">마지막 커밋</dt>
						<dd class="mt-0.5 text-2xs">
							{@render preview(change.before, change.kind === 'added', '마지막 커밋 내용')}
							{#if modeChanged}{@render permission(modeChanged.before)}{/if}
						</dd>
					</div>
					<div class="min-w-0 px-3 py-2">
						<dt class="text-3xs text-muted-foreground">현재 파일</dt>
						<dd class="mt-0.5 text-2xs">
							{@render preview(change.after, change.kind === 'deleted', '현재 파일 내용')}
							{#if modeChanged}{@render permission(modeChanged.after)}{/if}
						</dd>
					</div>
				</dl>
			</details>
		</li>
	{/each}
</ul>
