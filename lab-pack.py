"""Pack only the frozen 1H F model and first-touch records for six hours.
python3 lab-pack.py <v2.5 results zip> <v2.8 results zip>  (NumPy)
"""
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
import numpy as np


def records(op, hi, lo):
    # A one-sided record only matters until the next opposing record.
    # Joint records retain the opening quote to resolve gap precedence.
    top = bottom = 0
    seq = []
    for o, h, l in zip(op, hi, lo):
        if h > top and l < bottom:
            seq.append([float(o), float(h), float(l)])
        elif h > top or l < bottom:
            val = float(h if h > top else l)
            if seq and isinstance(seq[-1], float) and seq[-1] * val > 0:
                seq[-1] = val
            else:
                seq.append(val)
        top, bottom = max(top, h), min(bottom, l)
    return seq


if __name__ == '__main__':
    with zipfile.ZipFile(sys.argv[1]) as z:
        paths = z.read('results-v25/frozen-paths.npz')
    with zipfile.ZipFile(sys.argv[2]) as z:
        models = z.read('results-v28/models-1h.json')
    data = np.load(io.BytesIO(paths), allow_pickle=False)
    o, h, l = [data['normalized_' + k] for k in ('open', 'high', 'low')]
    n = len(o) // 2
    assert o.shape == (1272, 360)
    for x, y in ((o, o), (h, l), (l, h)):
        np.testing.assert_array_equal(x[n:], -y[:n])
    payload = dict(version='2.8-F', fit=json.loads(models)['fits']['F'],
                   hashes=[hashlib.sha256(b).hexdigest() for b in (paths, models)],
                   paths=[records(*row) for row in zip(o[:n], h[:n], l[:n])])
    Path(__file__).with_name('lab-v28.json').write_text(
        json.dumps(payload, allow_nan=False, separators=(',', ':')) + '\n')
