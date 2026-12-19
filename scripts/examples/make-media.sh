#!/bin/sh
# 예제 덱의 매체 셋(영상 하나, 그림 둘)을 만들어 <매체 폴더>/objects/<해시 앞 두 자>/<sha256> 에 두고,
# 메타 파일을 <매체 폴더>/meta/<해시 앞 두 자>/<sha256>.json 에 쓴다.
#
#   sh scripts/examples/make-media.sh examples/content/media
#
# 영상: 생명 게임(B3/S23). 160×90 칸을 씨앗 20261215 로 30% 채워 1초에 8세대씩 2초 동안 돌리고, 칸마다 4배로 키운다.
#       640×360, 24fps, H.264 main, yuv420p, -g 12, +faststart, 소리 없음. 산 칸 0x0072b2, 빈 칸 0xf4f4f5.
# 그림: 규칙 30 의 1차원 세포 자동자. 가운데 한 칸에서 시작해 241칸 폭으로 121줄을 펼치고, 칸마다 4배로 키운 PNG(964×484).
#       산 칸 0x0072b2, 빈 칸 0xf4f4f5.
# 큰 그림: 규칙 90 의 1차원 세포 자동자. 가운데 한 칸에서 시작해 320칸 폭으로 160줄을 펼치고(끝 줄이 양옆 끝에 닿는다), 칸마다 4배로 키운 PNG(1280×640).
#       산 칸 0x0072b2, 빈 칸 0xf4f4f5. 기본 장면 full-image 의 미리보기 그림이다.
# 만든 파일은 커밋한다. CI 는 ffmpeg 없이 그 파일을 쓴다.
set -eu

if [ "$#" -ne 1 ]; then
	echo "쓰는 법: sh $0 <매체 폴더>" >&2
	exit 2
fi
media=$1
command -v ffmpeg >/dev/null 2>&1 || { echo "ffmpeg 가 없다" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT INT TERM

# 같은 ffmpeg·x264 판이면 기계와 상관없이 같은 바이트가 나오게 한다(메타데이터를 빼고 x264 는 한 줄로 돈다).
exact='-fflags +bitexact -flags:v +bitexact -map_metadata -1'

# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i 'life=s=160x90:r=8:rule=B3/S23:ratio=0.3:seed=20261215:life_color=#0072b2:death_color=#f4f4f5:mold=0' \
	-t 2 \
	-vf 'fps=24,scale=iw*4:ih*4:flags=neighbor,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' \
	-c:v libx264 -threads 1 -profile:v main -pix_fmt yuv420p -g 12 -r 24 \
	-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
	-movflags +faststart -an $exact \
	"$work/life.mp4"

# 자동자는 흰 칸(산 칸)과 검은 칸으로 나온다. 밝기로 갈라 두 색으로 칠한다
# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i 'cellauto=p=O:s=241x121:rule=30:start_full=1:scroll=0:r=1' \
	-vf 'format=rgb24,lutrgb=r=if(gt(val\,127)\,0\,244):g=if(gt(val\,127)\,114\,244):b=if(gt(val\,127)\,178\,245),scale=iw*4:ih*4:flags=neighbor' \
	-frames:v 1 -c:v png $exact \
	"$work/rule30.png"

# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i 'cellauto=p=O:s=320x160:rule=90:start_full=1:scroll=0:r=1' \
	-vf 'format=rgb24,lutrgb=r=if(gt(val\,127)\,0\,244):g=if(gt(val\,127)\,114\,244):b=if(gt(val\,127)\,178\,245),scale=iw*4:ih*4:flags=neighbor' \
	-frames:v 1 -c:v png $exact \
	"$work/rule90.png"

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# 파일 하나를 해시 이름으로 두고 메타 파일을 쓴다. 같은 이름의 파일이 있으면 내용이 같을 때만 그대로 둔다.
place() {
	file=$1 type=$2 source=$3
	sha=$(sha256_of "$file")
	size=$(wc -c <"$file" | tr -d ' ')
	head=$(printf '%s' "$sha" | cut -c 1-2)
	dest="$media/objects/$head/$sha"
	mkdir -p "$media/objects/$head" "$media/meta/$head"
	if [ -e "$dest" ]; then
		cmp -s "$file" "$dest" || { echo "다른 내용의 파일이 이미 있다: $dest" >&2; exit 1; }
	else
		cp "$file" "$dest"
	fi
	printf '{\n\t"sha256": "%s",\n\t"size": %s,\n\t"type": "%s",\n\t"source": "%s"\n}\n' \
		"$sha" "$size" "$type" "$source" >"$media/meta/$head/$sha.json"
	printf 'media:%s %s\n' "$sha" "$type"
}

place "$work/life.mp4" video/mp4 '직접 만든 것. scripts/examples/make-media.sh 가 ffmpeg 로 만든 생명 게임 영상'
place "$work/rule30.png" image/png '직접 만든 것. scripts/examples/make-media.sh 가 ffmpeg 로 만든 규칙 30 자동자 그림'
place "$work/rule90.png" image/png '직접 만든 것. scripts/examples/make-media.sh 가 ffmpeg 로 만든 규칙 90 자동자 그림'
