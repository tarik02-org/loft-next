# look.py <folder>: one line for each entry
import os,sys,hashlib
r=sys.argv[1]; ino={}
for d,ds,fs in os.walk(r):
    ds.sort()
    for n in sorted(ds+fs)+(['.'] if d==r else []):
        p=os.path.join(d,n); s=os.lstat(p); k=oct(s.st_mode); rel=os.path.relpath(p,r)
        b=''
        if os.path.islink(p): b=os.readlink(p)
        elif os.path.isfile(p):
            try: b=hashlib.sha256(open(p,'rb').read()).hexdigest()[:12]
            except OSError as e: b=e.strerror
        same=ino.setdefault(s.st_ino,rel) if s.st_nlink>1 and not os.path.isdir(p) else ''
        sparse='sparse' if s.st_size>1<<20 and s.st_blocks*512<s.st_size//2 else ''
        try: x=sorted((a,os.getxattr(p,a,follow_symlinks=False).hex()) for a in os.listxattr(p,follow_symlinks=False) if not a.startswith('trusted.'))
        except OSError: x='?'
        print(repr(rel)[:80],k,s.st_uid,s.st_gid,s.st_size if not os.path.isdir(p) else '',int(s.st_mtime),b,same,sparse,x)
