<svelte:head>
	<title>발표 허브</title>
</svelte:head>

<main>
	<h1>발표 허브</h1>
	<!-- /scenes/ 라우트는 이어지는 작업에서 생긴다. 그 전에는 타입이 되는 경로가 없어 resolve() 를 쓰지 못한다. -->
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
	<p><a href="/scenes/">장면 목록</a></p>
</main>
