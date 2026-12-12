# Writes random pixels and classify.py's shares, so the JS port can be checked against it.
import json, sys
import numpy as np
sys.path.insert(0, sys.argv[1])
from classify import classify, propose
rng = np.random.default_rng(7)
cases = []
for i in range(40):
    px = rng.integers(0, 256, size=(500, 3), dtype=np.uint8)
    if i % 3 == 0:  # skew some toward one hue so propose() has something to say
        px[:300] = (px[:300] // 4) + np.array([180, 60, 120], dtype=np.uint8)
    shares = classify(px)
    cases.append({'pixels': px.flatten().tolist(), 'shares': shares, 'tags': propose(shares)})
json.dump(cases, open(sys.argv[2], 'w'))
