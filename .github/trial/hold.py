# hold.py <shell ...> -- pack <folder> <file> [seconds to wait for each part] | unpack <folder> <file> <program>
import sys,subprocess,time,os
i=len(sys.argv)-1-sys.argv[::-1].index('--'); sh=sys.argv[1:i]; what,folder,file=sys.argv[i+1:i+4]; more=sys.argv[i+4:]
P=8<<20; here=os.path.dirname(os.path.abspath(__file__)); text=open(f'{here}/{what}.sh').read()
p=subprocess.Popen([*sh,'sh','-c',text,'sh',folder,*(more[:1] if what=='unpack' else [])],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
t=time.time(); parts=0
if what=='pack':
    with open(file,'wb') as f:
        while True:
            try: p.stdin.write(b'\n'); p.stdin.flush()
            except BrokenPipeError: pass
            b=p.stdout.read(P); f.write(b); parts+=1
            if more: time.sleep(float(more[0]))
            if len(b)<P: break
else:
    with open(file,'rb') as f:
        while b:=f.read(P):
            p.stdin.write(b'%d\n'%len(b)+b); p.stdin.flush(); parts+=1
            if p.stdout.readline()!=b'ok\n': print('broke off'); break
        else: p.stdin.write(b'0\n'); p.stdin.flush()
    p.stdin.close()
code=p.wait(); print(what,parts,'parts, code',code,round(time.time()-t,1),'s'); sys.exit(code)
