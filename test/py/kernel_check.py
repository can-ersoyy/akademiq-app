"""Checks the notebook kernel in ordinary Python: python3 test/py/kernel_check.py (needs numpy, pandas, matplotlib, scikit-learn, sympy, jedi)."""
import asyncio, json, os, sys, tempfile
src = os.path.join(os.path.dirname(__file__), '../../src/lib/kernel.py')
K = {'__name__': 'kernel'}
exec(compile(open(src).read(), '<exec>', 'exec'), K)
out = []
K['SEND'] = lambda m: out.append(json.loads(m))
def run(code):
    out.clear(); ok = asyncio.run(K['run'](code)); return ok, list(out)
def kinds(o): return [x['kind'] if x['kind'] != 'data' else '+'.join(sorted(k for k in x['data'] if k != 'text/plain') or ['text']) for x in o]
def check(name, code, want, ok=True):
    got, o = run(code); k = kinds(o)
    print('ok  ' if (k == want and got == ok) else 'FAIL', name, k if k != want else '', got if got != ok else '')
    if k != want or got != ok: print(json.dumps(o)[:1500]); global bad; bad = True
    return o
bad = False
check('print and value', 'print("a")\n1+1', ['stream', 'stream', 'text'])
check('quiet', '1+1;', [])
check('state stays', 'x = 5', []); check('state stays 2', 'x', ['text'])
o = check('error', 'def f():\n    return 1/0\nf()', ['error'], False); assert 'return 1/0' in o[0]['data']['trace'] and 'kernel' not in o[0]['data']['trace'], o
check('syntax error', 'a b', ['error'], False)
check('await', 'import asyncio\nawait asyncio.sleep(0)\n3', ['text'])
check('magic', '%matplotlib inline\nimport numpy as np\nimport matplotlib.pyplot as plt\nplt.plot([1,2])', ['image/png'])
check('show', 'plt.plot([1,2]); plt.show(); print("x")', ['image/png', 'stream', 'stream'])
check('two figures', 'plt.figure(); plt.plot([1]); plt.figure(); plt.plot([2]);', ['image/png', 'image/png'])
check('fig last', 'fig, ax = plt.subplots(); ax.plot([1])\nfig', ['image/png'])
check('pandas', 'import pandas as pd\nd = pd.DataFrame({"a":[1]})\ndisplay(d, d)\nd', ['text/html'] * 3)
check('pandas plot', 'd.plot()', ['image/png'])
check('sympy', "from sympy import *\nfrom IPython.display import display\ninit_printing(use_latex='mathjax')\ny=symbols('y')\ndisplay(solve(y**2-2,y))\ny**2", ['text/latex', 'text/latex'])
check('timeit', '%%timeit -n 1 -r 3\nsum(range(10))', ['stream', 'stream'])
o = check('interact', "from ipywidgets import interact, FloatSlider\nimport ipywidgets as widgets\n%matplotlib widget\nplt.figure(figsize=[10, 6])\ndef f(degree=1, seed=1):\n    plt.cla(); plt.plot([degree, seed]); plt.show()\ninteract(f, degree=(1, 30, 1), seed=(1, 10, 1));", ['interact', 'clear', 'image/png'])
assert o[2]['to'] == o[0]['key'] and o[0]['data'][0]['max'] == 30 and o[0]['data'][0]['value'] == 1
wide = o[2]['width']; out.clear(); K['call'](o[0]['key'], {'degree': 7}); assert kinds(out) == ['clear', 'image/png'] and abs(out[1]['width'] - wide) < 60, (kinds(out), wide)
o = check('interact lambda', "interact(lambda K: K, K=FloatSlider(min=0.1, max=30.0, step=0.1, value=10, description='R'));", ['interact', 'clear', 'text']); assert o[2]['data']['text/plain'] == '10.0' or o[2]['data']['text/plain'] == '10'
check('interact print', "interact(lambda n: print(n), n=(0, 4));", ['interact', 'clear', 'stream', 'stream']); k = list(K['live'])[-1]; out.clear(); K['call'](k, {'n': 4}); assert kinds(out) == ['clear', 'stream', 'stream'] and out[1]['data'] == '4', out
with tempfile.TemporaryDirectory() as t:
    K['ROOT']['at'] = t
    for d, v in (('w6/lecture/eqtl', 1), ('ext/extdata/eqtl', 2), ('ext/other', 3)): os.makedirs(f'{t}/{d}'); open(f'{t}/{d}/g.txt', 'w').write(f'a\n{v}\n')
    K['go_to'](t + '/nb'); o = check('file elsewhere', 'pd.read_csv("../x/extdata/eqtl/" + "g.txt").a[0]', ['text']); assert '2' in o[0]['data']['text/plain'], o
    check('numpy file', 'np.loadtxt("eqtl/g.txt", skiprows=1)', ['text']); check('no such file', 'open("nope.txt")', ['error'], False)
    open('nn_utils.py', 'w').write('import numpy\nA=1'); check('helper', 'import nn_utils\nnn_utils.A', ['text']); os.chdir('/')
j = lambda c: json.loads(K['imports'](c))
assert j('import torch, seabornx\n!pip install -q beartype torch') == {'missing': ['seabornx'], 'packages': ['beartype'], 'no': 'PyTorch'}, j('import torch, seabornx\n!pip install -q beartype torch')
run('import pandas as pd, numpy as np\ntable = pd.DataFrame({"a": [1]})')
def names(code, before='', line=None):
    lines = code.split('\n'); line = line or len(lines); r = json.loads(K['suggest'](code, before, line, len(lines[line - 1]))); return [i['text'] for i in r['items']], r['typed']
n, t = names('table.gro'); assert n[0] == 'groupby' and t == 3, (n, t)
n, _ = names('np.linalg.'); assert 'norm' in n and not any(x.startswith('_') for x in n), n
n, _ = names('later.up', 'later = "text"\n%matplotlib inline'); assert n == ['upper'], n
n, _ = names('x = 1\ntab'); assert 'table' in n, n
r = json.loads(K['signature']('np.linspace(0, ', '', 1, 15)); assert r['name'] == 'linspace' and r['at'] == 1 and r['about'], r
assert K['signature']('x', '', 1, 1) == 'null'
assert json.loads(K['mistake']('a = 1\nif a\n  b'))['line'] == 2 and K['mistake']('%matplotlib inline\nx = 1') == 'null' and K['mistake']('%%timeit\nx') == 'null'
print('ok   help while writing')
if len(sys.argv) > 1:
    for p in sys.argv[1:]:
        nb = json.load(open(p)); print(p); K['go_to'](os.path.dirname(os.path.abspath(p)))
        for c in nb['cells']:
            if c['cell_type'] == 'code':
                ok, o = run(''.join(c['source'])); print('  ', ok, kinds(o)[:6], '' if ok else o[-1]['data']['name'] + ': ' + o[-1]['data']['text'][:150])
sys.exit(bad)
