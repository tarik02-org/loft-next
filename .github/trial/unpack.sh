# $1: the folder, $2: what unpacks. Reads "<bytes>\n<bytes...>" and says "ok" for each, and how tar ended after the last.
exec 3>&1
mkdir -p "$1" && cd "$1" || exit
set -- "$2"
while read -r n && [ "$n" != 0 ]; do dd bs=65536 count="$n" iflag=fullblock,count_bytes 2>/dev/null || break; echo ok >&3; done |
  { $1 -dc || echo bad >&3; } | tar -xpPf - || exit 2
