#!/usr/bin/env bash
# 시험이 바꾸거나 새로 만든 기준 이미지(Playwright 의 *-snapshots/ 아래 PNG)를 리포 안의 경로 그대로 $1 폴더에 모은다.
# 모은 수를 GITHUB_OUTPUT 의 count 로 낸다(없으면 0). snapshots.yml 이 쓴다.
# 시험이 지운 기준 이미지는 모으지 않고 목록만 낸다. 지우는 것은 커밋하는 쪽이 정한다.
set -euo pipefail
out=${1:?모을 폴더를 준다}
work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT
spec=':(glob)**/*-snapshots/**/*.png'

# 바뀌었거나 새로 생겼고 지금 있는 파일만 모은다(--modified 는 지운 파일도 낸다)
git ls-files --modified --others --exclude-standard -z -- "$spec" > "$work/listed"
: > "$work/present"
while IFS= read -r -d '' file; do
	if [ -f "$file" ]; then printf '%s\0' "$file" >> "$work/present"; fi
done < "$work/listed"
git ls-files --deleted -z -- "$spec" > "$work/deleted"

count=$(tr -cd '\0' < "$work/present" | wc -c | tr -d ' ')
if [ "$count" -gt 0 ]; then
	mkdir -p "$out"
	tar --null -T "$work/present" -cf "$work/images.tar"
	tar -C "$out" -xf "$work/images.tar"
	echo "바뀌거나 새로 생긴 기준 이미지 $count 장:"
	tr '\0' '\n' < "$work/present"
else
	echo '바뀌거나 새로 생긴 기준 이미지가 없다. 산출물을 올리지 않는다'
fi
deleted=$(tr -cd '\0' < "$work/deleted" | wc -c | tr -d ' ')
if [ "$deleted" -gt 0 ]; then
	echo "시험이 지운 기준 이미지 $deleted 장(모으지 않았다):"
	tr '\0' '\n' < "$work/deleted"
fi
echo "count=$count" >> "${GITHUB_OUTPUT:-/dev/null}"
