# make.py <folder>: a tree with whatever a tar may lose
import os,sys,socket
r=sys.argv[1]; os.makedirs(r); os.chdir(r)
def w(p,b,m=0o644):
    os.makedirs(os.path.dirname(p) or '.',exist_ok=True); open(p,'wb').write(b); os.chmod(p,m)
w('plain',b'x'); w('modes/suid',b'x',0o4755); w('modes/sgid',b'x',0o2755); os.geteuid() or w('modes/none',b'x',0o000); w('modes/ro',b'x',0o444)
for n,m in [('sticky',0o1777),('shared',0o3775),('locked',0o555),('private',0o700)]:
    os.makedirs('dirs/'+n); w('dirs/'+n+'/in',b'y'); os.chmod('dirs/'+n,m)
os.makedirs('dirs/empty')
w('links/target',b'target'); os.link('links/target','links/hard'); os.symlink('../plain','links/up'); os.symlink('/etc/hostname','links/full'); os.symlink('nowhere','links/broken')
with open('sparse','wb') as f: f.seek(300<<20); f.write(b'end')
w('name with space',b'1'); w('-dash',b'1'); w('new\nline',b'1'); w('ünï-код',b'1'); open(b'bad-\xff','wb').write(b'1'); w('deep/'+'/'.join(['a'*60]*5)+'/long',b'1'); w('b'*200,b'1')
w('zeros',bytes(5<<20)); w('noise',os.urandom(20<<20)); w('empty',b'')
os.mkfifo('fifo'); s=socket.socket(socket.AF_UNIX); s.bind('sock')
if os.geteuid()==0:
    for i,(u,g) in enumerate([(0,0),(1,1),(2,3)]):
        w(f'owners/{i}',b'1');
        try: os.chown(f'owners/{i}',u,g)
        except OSError as e: print('chown',u,g,e)
try: os.setxattr('plain','user.note',b'hello')
except OSError as e: print('xattr',e)
t=946684800
for d,ds,fs in os.walk('.',topdown=False):
    for n in fs+ds:
        t+=1; os.utime(os.path.join(d,n),(t,t),follow_symlinks=False)
os.utime('.',(t,t))
