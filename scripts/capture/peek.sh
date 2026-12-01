#!/bin/sh
# peek.sh <gif> [out.png]: 8 evenly spaced frames tiled 4x2, for eyeballing a GIF
g="$1"; o="${2:-/tmp/perch-capture/peek.png}"
n=$(ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=nb_read_frames -of csv=p=0 "$g")
step=$(( n / 8 )); [ $step -lt 1 ] && step=1
ffmpeg -y -v error -i "$g" -vf "select='not(mod(n\,$step))',scale=300:-1,tile=4x2" -frames:v 1 "$o"
echo "$g frames=$n"
