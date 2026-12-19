"""PROTOTYPE (throwaway): search a 10 x 10 layout (1-cell empty margin) that holds many variants of every
dual-grid corner case, and write it to layout.txt."""
import numpy as np
rng = np.random.default_rng(11)
G = 10
STRAIGHT, CORNER, DIAG = (3, 5, 10, 12), (1, 2, 4, 8, 7, 11, 13, 14), (6, 9)


def counts(m):
    k = m[:-1, :-1] * 1 + m[:-1, 1:] * 2 + m[1:, :-1] * 4 + m[1:, 1:] * 8
    return np.bincount(k.ravel(), minlength=16)


def score(m):
    c = counts(m)
    s = min(c[list(STRAIGHT)].min() / 6, c[list(CORNER)].min() / 4, c[list(DIAG)].min() / 2)
    return s - .002 * c[15]


m = np.zeros((G, G), int)
m[1:-1, 1:-1] = rng.random((G - 2, G - 2)) < .55
best = score(m)
for i in range(200000):
    y, x = rng.integers(1, G - 1, 2)
    m[y, x] ^= 1
    s = score(m)
    if s >= best:
        best = s
    else:
        m[y, x] ^= 1
print(best, counts(m))
open('layout.txt', 'w').write('\n'.join(''.join('X' if v else '.' for v in r) for r in m) + '\n')
print(open('layout.txt').read())
