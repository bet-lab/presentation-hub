<!-- 규칙 3: 링크·단추 글 옆의 화살표 글자 -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
</script>

<a href="/a">다음 →</a>
<button type="button">계속 ›</button>
<a href="/b">더 보기 »</a>
<button type="button">열기 ↗</button>
<a href="/c">진행 ⟶</a>
<Button>저장 {'→'}</Button>
<span role="link" tabindex="0">문서 ⇒</span>
<a href="/d">Next -></a>
<span class="after:content-['→']">글</span>
