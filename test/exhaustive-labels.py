# Optional: labels every RGB color with classify.py (needs numpy and a checkout of mattcrump.com-2).
# python3 test/exhaustive-labels.py 1  →  /tmp/labels.bin, then compare with familyOf() (0 mismatches on 2026-12-12).
import sys, inspect, numpy as np
sys.path.insert(0, __import__('os').environ.get('CLASSIFY_DIR', '../mattcrump.com-2/scripts/colors'))
import classify as C
src=inspect.getsource(C.classify).replace('def classify(','def labels(')
src=src[:src.index('    total = len(v)')]+'    return label\n'
ns={'np':np}; exec(src,ns)
step=int(sys.argv[1])
ax=np.arange(0,256,step,dtype=np.uint8)
r,g,b=np.meshgrid(ax,ax,ax,indexing='ij')
px=np.stack([r.ravel(),g.ravel(),b.ravel()],1)
lab=ns['labels'](px)
names=['','pink','red','orange','yellow','green','blue','purple','black','white']
idx=np.array([names.index(x) for x in lab],dtype=np.uint8)
idx.tofile('/tmp/labels.bin'); print(len(idx), np.__version__)
