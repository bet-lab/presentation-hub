<!-- :global 로 문서의 body 를 고른다. 빌드가 scene-css-global 로 거절한다 -->
<p class="note">문서를 바꾸는 글</p>

<style>
	:global(body) {
		margin: 0;
	}

	.note {
		margin: 0;
	}
</style>
