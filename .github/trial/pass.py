# pass.py <pattern> <GB>: hands on the entries of a tar that match and are that large, as they are, sparse maps and all
import sys,re
i,o=sys.stdin.buffer,sys.stdout.buffer; pat=re.compile(sys.argv[1]); name=None; before=[]
num=lambda b: int.from_bytes(b[1:],'big') if b[0]&0x80 else int(b.rstrip(b'\0 ') or b'0',8)
def through(n,keep):
    while n:
        b=i.read(min(n,1<<20)); n-=len(b)
        if not b: raise SystemExit('cut off')
        if keep is not None: keep(b)
while True:
    h=i.read(512)
    if len(h)<512 or h==bytes(512): break
    kind=h[156:157]; size=num(h[124:136]); pad=(size+511)//512*512
    if kind in b'Lxg':
        b=i.read(pad); before+=[h,b]
        if kind==b'L': name=b.rstrip(b'\0').decode()
        if kind==b'x':
            m=re.search(rb'path=([^\n]*)\n',b); name=m.group(1).decode() if m else name
        continue
    n=name or h[:100].split(b'\0')[0].decode()
    real=num(h[483:495]) if kind==b'S' else size
    keep=o.write if pat.search(n) and real==int(sys.argv[2])<<30 else None
    if keep:
        for b in [*before,h]: keep(b)
        print(n,size,real,file=sys.stderr)
    if kind==b'S' and h[482]:
        while True:
            b=i.read(512)
            if keep: keep(b)
            if not b[504]: break
    through(pad,keep); name=None; before=[]
o.write(bytes(1024)); o.flush(); through(0,None)
while i.read(1<<20): pass
