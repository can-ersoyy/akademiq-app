"""Runs the cells of a notebook. Loaded once into the Python of the browser, but it also runs in ordinary Python for the tests."""
import ast, base64, builtins, inspect, io, json, linecache, os, re, sys, time, timeit, traceback, types

LIMIT = 100_000
SEND = lambda message: None  # set by the worker
NS = {'__name__': '__main__', '__builtins__': builtins}
sys.modules['__main__'].__dict__.update(NS); NS = sys.modules['__main__'].__dict__
state = {'to': None, 'n': 0, 'sent': 0, 'calls': 0}
live = {}  # functions with sliders


def emit(kind, data, **more):
    SEND(json.dumps({'kind': kind, 'data': data, 'to': state['to'], **more}))


class Stream(io.TextIOBase):
    def __init__(self, name): self.name = name
    def writable(self): return True
    def isatty(self): return False
    def write(self, s):
        s = str(s)
        if state['sent'] < LIMIT:
            state['sent'] += len(s)
            emit('stream', s if state['sent'] < LIMIT else s[:2000] + '\n… The rest of the output is left out.', name=self.name)
        return len(s)


# What is shown

def b64(x): return x if isinstance(x, str) else base64.b64encode(x).decode()

def latex_of(obj):
    """Lists of formulas, as sympy's solve() returns them."""
    s = sys.modules.get('sympy')
    if not s or not isinstance(obj, (list, tuple, dict, set)) or not obj: return None
    parts = [*obj.keys(), *obj.values()] if isinstance(obj, dict) else list(obj)
    deep = lambda p: isinstance(p, (s.Basic, s.MatrixBase)) or (isinstance(p, (list, tuple)) and p and all(map(deep, p)))
    return '$\\displaystyle ' + s.latex(obj) + '$' if all(map(deep, parts)) else None

def bundle(obj):
    if inspect.isclass(obj): return {'text/plain': repr(obj)}
    out = {}
    many = getattr(obj, '_repr_mimebundle_', None)
    if callable(many):
        try:
            got = many()
            out = dict(got[0] if isinstance(got, tuple) else got or {})
        except Exception: out = {}
    if not out:
        for name, mime in (('_repr_html_', 'text/html'), ('_repr_latex_', 'text/latex'), ('_repr_svg_', 'image/svg+xml'), ('_repr_png_', 'image/png'), ('_repr_markdown_', 'text/markdown')):
            f = getattr(obj, name, None)
            if callable(f):
                try: got = f()
                except Exception: got = None
                if got: out[mime] = got[0] if isinstance(got, tuple) else got; break
    if not out:
        tex = latex_of(obj)
        if tex: out['text/latex'] = tex
    if 'text/plain' not in out:
        import pprint
        out['text/plain'] = pprint.pformat(obj, compact=True) if isinstance(obj, (list, dict, tuple, set)) else repr(obj)
    return {k: (b64(v) if k.startswith('image/') and k != 'image/svg+xml' else str(v)[:3_000_000 if k == 'text/html' else LIMIT]) for k, v in out.items()}

def display(*objs, **_):
    for o in objs:
        if 'matplotlib.figure' in sys.modules and isinstance(o, sys.modules['matplotlib.figure'].Figure): picture(o); continue
        emit('data', bundle(o))

def picture(fig):
    f = io.BytesIO(); dpi = min(200, max(144, fig.dpi * 1.5))
    fig.savefig(f, format='png', dpi=dpi, bbox_inches='tight', facecolor=fig.get_facecolor())
    data = f.getvalue()
    emit('data', {'image/png': b64(data)}, width=round(int.from_bytes(data[16:20], 'big') / 1.5))
    if 'matplotlib.pyplot' in sys.modules: sys.modules['matplotlib.pyplot'].close(fig)

def figures(*_, **__):
    p = sys.modules.get('matplotlib.pyplot')
    if p:
        for n in list(p.get_fignums()):
            fig = p.figure(n)
            if fig.axes or fig.texts or fig.images: picture(fig)
            else: p.close(fig)


# Small stand-ins for the parts of Jupyter that need Jupyter

def module(name, **has):
    m = types.ModuleType(name); m.__dict__.update(has); m.__spec__ = importlib_spec(name); sys.modules[name] = m
    return m
def importlib_spec(name):
    from importlib.machinery import ModuleSpec
    return ModuleSpec(name, None, is_package=True)

def shown(mime):
    class Shown:
        def __init__(self, data=None, *_, filename=None, url=None, **__):
            if filename: data = open(filename, 'rb' if mime == 'image/png' else 'r').read()
            self.data = data if data is not None else url
        def _repr_mimebundle_(self, *_, **__): return {mime: self.data, 'text/plain': ''}
    return Shown

def clear_output(*_, **__): emit('clear', None)

class Widget:
    kind = 'text'
    def __init__(self, value=None, **kw):
        self.min, self.max, self.step = kw.get('min'), kw.get('max'), kw.get('step')
        self.options, self.description, self.base = kw.get('options'), kw.get('description', ''), kw.get('base', 10)
        self.value = value
        if self.options is not None:
            pairs = list(self.options.items()) if isinstance(self.options, dict) else [(o if isinstance(o, tuple) and len(o) == 2 else (str(o), o)) for o in self.options]
            self.pairs = pairs
            if value is None and pairs: self.value = pairs[0][1]
    def observe(self, *_, **__): pass
    def _repr_mimebundle_(self, *_, **__): return {'text/plain': 'This control only works in Jupyter. Sliders made with interact() work here.'}

def control(kind, lo=None, hi=None, step=None):
    class Control(Widget):
        def __init__(self, value=None, **kw):
            super().__init__(value, **kw); self.kind = kind
            if kind in ('int', 'float', 'log'):
                self.min = lo if self.min is None else self.min; self.max = hi if self.max is None else self.max; self.step = step if self.step is None else self.step
                if self.value is None: self.value = self.min if kind != 'log' else self.base ** self.min
            if kind == 'bool' and self.value is None: self.value = False
            if kind == 'text' and self.value is None: self.value = ''
    return Control

class fixed:
    def __init__(self, value): self.value = value

Int, Float, Log, Choice, Bool, Text = control('int', 0, 100, 1), control('float', 0.0, 10.0, 0.1), control('log', 0, 4, 0.1), control('choice'), control('bool'), control('text')

def as_control(x, default):
    has = default is not inspect.Parameter.empty
    if isinstance(x, (Widget, fixed)): return x
    if isinstance(x, bool): return Bool(default if has else x)
    if isinstance(x, str): return Text(default if has else x)
    if isinstance(x, tuple) and 2 <= len(x) <= 3 and all(isinstance(v, (int, float)) for v in x):
        whole = all(isinstance(v, int) for v in x); lo, hi = x[:2]
        kw = dict(min=lo, max=hi, step=x[2] if len(x) == 3 else 1 if whole else 0.1)
        value = default if has else (lo + (hi - lo) // 2 if whole else lo + (hi - lo) / 2)
        return (Int if whole else Float)(min(hi, max(lo, value)), **kw)
    if isinstance(x, (int, float)):
        lo, hi = (0, 1) if x == 0 else (-x, 3 * x) if x > 0 else (3 * x, -x)
        return Int(x, min=lo, max=hi) if isinstance(x, int) else Float(x, min=lo, max=hi)
    if isinstance(x, dict) or hasattr(x, '__iter__'): return Choice(default if has else None, options=x)
    return fixed(x)

def interact(f=None, **kw):
    if f is None: return lambda g: interact(g, **kw)
    pars = inspect.signature(f).parameters
    names = [n for n, p in pars.items() if p.kind in (p.POSITIONAL_OR_KEYWORD, p.KEYWORD_ONLY)] + [k for k in kw if k not in pars]
    items = {n: as_control(kw[n] if n in kw else pars[n].default, pars[n].default if n in pars and n in kw else inspect.Parameter.empty) for n in names if n in kw or pars[n].default is not inspect.Parameter.empty}
    state['calls'] += 1; key = f"i{state['calls']}"
    live[key] = (f, items)
    show = []
    for n, c in items.items():
        if isinstance(c, fixed): continue
        one = {'name': n, 'label': c.description or n, 'kind': c.kind, 'value': c.value}
        if c.kind == 'choice': one.update(options=[str(a) for a, _ in c.pairs], value=next((i for i, (_, v) in enumerate(c.pairs) if v is c.value or repr(v) == repr(c.value)), 0))
        if c.kind in ('int', 'float', 'log'): one.update(min=float(c.min), max=float(c.max), step=float(c.step or 1), base=c.base, value=float(c.value))
        show.append(one)
    emit('interact', show, key=key)
    call(key, {})
    return f

def call(key, values):
    f, items = live[key]
    args = {}
    for n, c in items.items():
        if n in values and not isinstance(c, fixed):
            v = values[n]
            c.value = c.pairs[int(v)][1] if c.kind == 'choice' else int(v) if c.kind == 'int' else float(v) if c.kind in ('float', 'log') else v
        args[n] = c.value
    before, state['to'] = state['to'], key
    old, sys.stdout, sys.stderr = (sys.stdout, sys.stderr), Stream('stdout'), Stream('stderr')
    state['sent'] = 0
    p = sys.modules.get('matplotlib.pyplot')
    if p:  # a figure made for all calls keeps its size, but is not shown empty
        for n in p.get_fignums():
            if not p.figure(n).axes: state['size'] = tuple(p.figure(n).get_size_inches())
            p.close(n)
        if state.get('size'): p.figure(figsize=state['size'])
    try:
        emit('clear', None)
        got = f(**args); figures()
        if got is not None: display(got)
    except BaseException as e: failed(e)
    finally: state['to'] = before; sys.stdout, sys.stderr = old

def stand_ins():
    D = module('IPython.display', display=display, clear_output=clear_output, HTML=shown('text/html'), Markdown=shown('text/markdown'), Latex=shown('text/latex'), Image=shown('image/png'), SVG=shown('image/svg+xml'), set_matplotlib_formats=lambda *_, **__: None)
    class Math:
        def __init__(self, data): self.data = data
        def _repr_latex_(self): return '$$' + self.data.strip('$') + '$$'
    D.Math = Math
    module('IPython', display=D, get_ipython=lambda: None, version_info=(9, 0, 0), __version__='9.0.0')
    W = module('ipywidgets', interact=interact, interactive=interact, interact_manual=interact, fixed=fixed, Widget=Widget, IntSlider=Int, FloatSlider=Float, FloatLogSlider=Log, BoundedIntText=Int, BoundedFloatText=Float, IntText=Int, FloatText=Float,
               Dropdown=Choice, Select=Choice, RadioButtons=Choice, ToggleButtons=Choice, SelectionSlider=Choice, Checkbox=Bool, ToggleButton=Bool, Text=Text, Textarea=Text, widgets=None, __version__='8.0.0')
    W.widgets = W
    def other(name):
        if name.startswith('__'): raise AttributeError(name)
        return type(name, (Widget,), {'__init__': lambda self, *a, **k: Widget.__init__(self)})
    W.__getattr__ = other
    os.environ['MPLBACKEND'] = 'module://akademiq_figures'
    B = module('akademiq_figures')
    def fill(name):
        if name in ('FigureCanvas', 'FigureManager'):
            from matplotlib.backends.backend_agg import FigureCanvasAgg
            from matplotlib.backend_bases import FigureManagerBase
            B.FigureCanvas, B.FigureManager = FigureCanvasAgg, FigureManagerBase
            return getattr(B, name)
        raise AttributeError(name)
    B.__getattr__ = fill; B.show = figures
    builtins.display = display


# Files of the course

ROOT = {'at': '/course'}
real_open = io.open

def find_file(path):
    """Notebooks look where the files were on the lecturer's computer. The file of the same name that lies most alike is taken."""
    want = [p for p in str(path).replace('\\', '/').split('/') if p not in ('', '.', '..')]
    if not want: return None
    best = None
    for d, _, names in os.walk(ROOT['at']):
        if want[-1] in names:
            have = os.path.join(d, want[-1]).split('/'); alike = 0
            for a, b in zip(reversed(want), reversed(have)):
                if a != b: break
                alike += 1
            near = len(os.path.commonprefix([d + '/', os.getcwd() + '/']))
            if not best or (alike, near) > best[0]: best = ((alike, near), '/'.join(have))
    return best and best[1]

def open_file(file, mode='r', *a, **k):
    if isinstance(file, (str, os.PathLike)) and not set(mode) & set('wax+') and not os.path.exists(file):
        file = find_file(os.fspath(file)) or file
    return real_open(file, mode, *a, **k)

FOLDERS = ['']
def link_files(tree):
    """Puts the files of the course where the code looks for them, so that checks for them work too."""
    texts = [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and 0 < len(n.value) < 300 and '\n' not in n.value and '://' not in n.value]
    FOLDERS.extend(t for t in texts if t.endswith('/') and t not in FOLDERS)
    for name in texts:
        if not re.search(r'\w\.\w{1,8}$', name): continue
        for folder in FOLDERS:
            path = os.path.abspath(folder + name)
            if os.path.lexists(path) or not path.startswith(ROOT['at'] + '/'): continue
            there = find_file(folder + name)
            try:
                if there: os.makedirs(os.path.dirname(path), exist_ok=True); os.symlink(os.path.abspath(there), path)
            except OSError: pass

def go_to(folder):
    os.makedirs(folder, exist_ok=True); os.chdir(folder)
    if folder not in sys.path: sys.path.insert(0, folder)


# Running

def no_input(*_, **__): raise RuntimeError('input() does not work here. Write the value into the code instead.')

def bench(code, n, r):
    t = timeit.Timer(code, globals=NS)
    if not n:
        n, once = 1, t.timeit(1)
        while once * n < 0.1 and n < 10 ** 6: n *= 10
    all_ = [x / n for x in t.repeat(r, n)]; mean = sum(all_) / len(all_)
    unit, by = next(((u, b) for u, b in (('s', 1), ('ms', 1e3), ('µs', 1e6)) if mean * b >= 1), ('ns', 1e9))
    print(f'{mean * by:.3g} {unit} on average, {min(all_) * by:.3g} {unit} at best ({r} runs, {n} loops each)')

PIP = re.compile(r'^\s*[%!]\s*(?:python3? -m )?(?:pip3?|conda|uv pip) install\s+(.*)$')
def plain(code):
    """Ordinary Python out of a cell with the special lines of Jupyter. Returns it with the packages it asks for."""
    try: ast.parse(code); return code, []
    except SyntaxError: pass
    first = re.match(r'\s*%%(\w+)[ \t]*(.*)\n?', code)
    if first:
        kind, args, rest = first[1], first[2], code[first.end():]
        if kind == 'timeit':
            n, r = (re.search(rf'-{o}\s*(\d+)', args) for o in 'nr')
            return f'__bench({rest!r}, {int(n[1]) if n else 0}, {int(r[1]) if r else 5})', []
        if kind == 'time': return '__t = __import__("time").perf_counter()\n' + rest + '\nprint(f"Took {__import__(\'time\').perf_counter() - __t:.3g} s")', []
        if kind in ('capture', 'script', 'bash', 'sh', 'writefile', 'javascript', 'html', 'R', 'latex'): return f'print("%%{kind} does not work here, so this cell was skipped.")', []
        code = rest
    out, packages = [], []
    for line in code.split('\n'):
        pad = line[:len(line) - len(line.lstrip())]; bare = line.strip(); pip = PIP.match(line)
        if pip: packages += [p for p in re.sub(r'#.*', '', pip[1]).split() if not p.startswith('-')]; line = pad + 'pass'
        elif re.match(r'%timeit\b', bare):
            a = re.match(r'%timeit\s*((?:-\w\s*\d*\s*)*)(.*)', bare); line = f'{pad}__bench({a[2]!r}, 0, 5)'
        elif re.match(r'%time\b', bare): line = pad + bare[5:].strip()
        elif re.match(r'[%!][\w./]', bare): line = pad + 'pass'
        out.append(line)
    return '\n'.join(out), packages

def failed(e):
    tb = e.__traceback__
    while tb and tb.tb_frame.f_code.co_filename in (__file__here, '<exec>'): tb = tb.tb_next
    text = ''.join(traceback.format_exception(type(e), e, tb))
    emit('error', {'name': type(e).__name__, 'text': str(e)[:4000], 'trace': text[-12000:]})
__file__here = failed.__code__.co_filename

NO = {'torch': 'PyTorch', 'torchvision': 'PyTorch', 'pytorch_lightning': 'PyTorch', 'lightning': 'PyTorch', 'torchmetrics': 'PyTorch', 'transformers': 'PyTorch', 'tensorflow': 'TensorFlow', 'keras': 'TensorFlow', 'jax': 'JAX', 'cvxopt': 'cvxopt'}

def imports(code):
    """The modules that a cell needs and that are not here yet."""
    from importlib.util import find_spec
    code, packages = plain(code)
    try: tree = ast.parse(code)
    except SyntaxError: return json.dumps({'missing': [], 'packages': packages, 'no': ''})
    names = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.Import): names |= {a.name.split('.')[0] for a in n.names}
        elif isinstance(n, ast.ImportFrom) and n.module and not n.level: names.add(n.module.split('.')[0])
    def there(n):
        try: return n in sys.modules or find_spec(n) is not None
        except (ValueError, ImportError): return False
    import importlib; importlib.invalidate_caches()
    missing = sorted(n for n in names if not there(n))
    if '.plot' in code and 'pandas' in {*names, *sys.modules} and not there('matplotlib'): missing.append('matplotlib')
    if '.style' in code and 'pandas' in {*names, *sys.modules} and not there('jinja2'): missing.append('jinja2')
    return json.dumps({'missing': [m for m in missing if m not in NO], 'packages': [p for p in packages if re.split(r'[=<>\[]', p)[0] not in NO], 'no': next((NO[m] for m in missing if m in NO), '')})

async def run(code):
    """Runs a cell. Returns True if it went through."""
    state.update(to=None, sent=0, n=state['n'] + 1, size=None)
    name = f"<cell {state['n']}>"
    old, sys.stdout, sys.stderr = (sys.stdout, sys.stderr), Stream('stdout'), Stream('stderr')
    ok = True
    try:
        quiet = code.rstrip().endswith(';')
        code, _ = plain(code)
        linecache.cache[name] = (len(code), None, code.splitlines(True), name)
        tree = ast.parse(code, name); last = None
        link_files(tree)
        if tree.body and isinstance(tree.body[-1], ast.Expr): last = ast.Expression(tree.body.pop().value)
        for part, mode in ((tree, 'exec'), (last, 'eval')):
            if part is None: continue
            got = eval(compile(part, name, mode, ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True), NS)
            if inspect.iscoroutine(got): got = await got
        value = got if last else None
        plots = 'matplotlib' in sys.modules and bool(sys.modules.get('matplotlib.pyplot')) and sys.modules['matplotlib.pyplot'].get_fignums()
        if value is not None and not quiet:
            NS['_'] = value
            if not (plots and re.match(r'(<|\[|array\(\[)*(Axes|matplotlib|BarContainer|Text\()', repr(value)[:200])): display(value)
        figures()
    except BaseException as e: ok = False; failed(e)
    finally: sys.stdout, sys.stderr = old
    return ok


# Help while writing

def script(code, before):
    """Jedi with the real variables. Cells that were not run yet are read as text. Returns it with the number of lines in front."""
    import jedi
    head = before + '\n' if before else ''
    return jedi.Interpreter(head + code, [NS]), head.count('\n')

def suggest(code, before, line, column):
    s, up = script(code, before)
    found = s.complete(line + up, column)
    typed = len(found[0].name) - len(found[0].complete) if found and found[0].complete is not None else 0
    hidden = re.search(r'(^|\W)_\w*$', code.split('\n')[line - 1][:column])
    out = [{'text': c.name_with_symbols, 'kind': c.type} for c in found if hidden or not c.name.startswith('_')]
    return json.dumps({'items': out[:60], 'typed': typed})

def signature(code, before, line, column):
    s, up = script(code, before)
    all_ = s.get_signatures(line + up, column)
    if not all_: return 'null'
    f = all_[0]
    about = f.docstring(raw=True).strip().split('\n\n')[0]
    return json.dumps({'name': f.name, 'params': [p.to_string() for p in f.params][:40], 'at': f.index, 'about': ' '.join(about.split())[:260]})

def mistake(code, *_):
    """The first place that is not Python."""
    if re.match(r'\s*%%', code): return 'null'
    try: ast.parse(plain(code)[0]); return 'null'
    except SyntaxError as e: return json.dumps({'line': e.lineno or 1, 'text': e.msg})
    except ValueError: return 'null'


stand_ins()
NS['__bench'] = bench
builtins.open = io.open = open_file
builtins.input = no_input
