# $1: the folder. Hands out 8 MB for each line that it reads, and ends with how tar ended.
exec 3<&0 5>&1
if command -v zstd >/dev/null; then z="zstd -T0 -q"; else z=gzip; fi
ended=$({ { tar -cf - -C "$1" .; echo $? >&4; } | $z | while read -r _ <&3; do
  dd bs=1M count=8 iflag=fullblock 2>&1 >&5 | grep -q '^8+0' || break; done; } 4>&1)
exit "$ended"
