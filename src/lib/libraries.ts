import { colours } from './notebook'

/*
 * What Python in this app can import. The worker that runs notebooks, the prompts that ask an AI to write one, and the
 * check of what it wrote all read this list, so that the AI is never told something else than what runs.
 * A test compares it with the packages of Pyodide and with the kernel.
 */
/** Packages in plain Python that Pyodide does not bring along. They are fetched with micropip. */
export const PLAIN: Record<string, string> = { seaborn: 'seaborn', plotnine: 'plotnine', control: 'control', beartype: 'beartype', jaxtyping: 'jaxtyping', palmerpenguins: 'palmerpenguins', tabulate: 'tabulate', mlxtend: 'mlxtend', gapminder: 'gapminder' }
/** The name to import, and what an AI should use it for. Each was imported once in Pyodide 314.0.8. gapminder is missing, because it cannot be imported in its Python. */
export const LIBRARIES: Record<string, string> = {
  numpy: 'arrays, linear algebra, random numbers', scipy: 'optimisation, integration, statistics, signals, sparse matrices', sympy: 'exact maths, shown as formulas', matplotlib: 'all plots', pandas: 'tables',
  sklearn: 'machine learning, with its built-in data sets such as load_iris', statsmodels: 'regression, tests, time series', networkx: 'graphs', PIL: 'pictures', skimage: 'image processing, on pictures made in the code', cv2: 'computer vision',
  mpmath: 'high precision', cvxpy: 'convex optimisation', highspy: 'linear and integer programs', xgboost: 'boosted trees', lightgbm: 'boosted trees', xarray: 'labelled arrays', polars: 'fast tables', duckdb: 'SQL', shapely: 'geometry', pywt: 'wavelets', uncertainties: 'error propagation', astropy: 'astronomy', Bio: 'sequences in biology',
  seaborn: 'statistical plots', plotnine: 'plots like ggplot2', control: 'control engineering', mlxtend: 'plots of decision regions, association rules', palmerpenguins: 'a small data set', tabulate: 'tables as text',
}
/** Parts of Jupyter that the kernel stands in for, and packages that come along with others. */
const ALSO = ['IPython', 'ipywidgets', 'mpl_toolkits', 'joblib', 'patsy', 'beartype', 'jaxtyping']
/** The parts of Python itself that are of use in a browser. Threads, processes and the network are not. */
export const STANDARD = 'abc array ast base64 binascii bisect builtins calendar cmath collections colorsys contextlib copy csv dataclasses datetime decimal difflib dis enum fractions functools gc graphlib hashlib heapq hmac html inspect io itertools json keyword math numbers operator os pathlib pickle pprint random re secrets statistics string struct sys tempfile textwrap time timeit tokenize traceback types typing unicodedata uuid warnings weakref xml zlib asyncio __future__'.split(' ')
/** Often asked for, and known not to run here. */
export const NOT_HERE = ['torch', 'torchvision', 'pytorch_lightning', 'lightning', 'torchmetrics', 'transformers', 'tensorflow', 'keras', 'jax', 'cvxopt']

const FINE = new Set([...Object.keys(LIBRARIES), ...ALSO, ...STANDARD])
/** The modules that a piece of code imports, by the first part of their names. Texts and comments do not count. */
export function importsOf(code: string): string[] {
  const bare = colours(code).map(p => (p.kind === 'str' ? "''" : p.kind === 'note' ? '' : p.text)).join('').replace(/\\\n/g, ' '), out = new Set<string>()
  for (const m of bare.matchAll(/(?:^|[;:])[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b|import[ \t]+([\w., \t]+))/gm))
    for (const name of m[1] ? [m[1]] : m[2].split(',')) { const top = name.trim().split(/[.\s]/)[0]; if (top) out.add(top) }
  return [...out]
}
/** The modules in these cells that do not run in a notebook here. */
export const unsupported = (codes: string[]): string[] => [...new Set(codes.flatMap(importsOf))].filter(n => !FINE.has(n))

/** What an AI has to know about the Python that runs its notebook. */
export const librariesPrompt = () => `The notebook runs in the browser of the student, in Python 3.14 (Pyodide) with NumPy 2, pandas 3 and Matplotlib 3.10. These libraries are there, by the name to import. Use only these, and prefer the first ones:
${Object.entries(LIBRARIES).map(([name, use]) => `- ${name}: ${use}`).join('\n')}
- ipywidgets: only "from ipywidgets import interact", with sliders such as interact(f, a=(0.1, 5.0, 0.1), n=(1, 50))
- IPython.display: display, Markdown, Math
- of the standard library: ${STANDARD.filter(n => /^(?:collections|dataclasses|functools|heapq|itertools|math|random|re|statistics|time|typing)$/.test(n)).join(', ')} and others that need no system, threads or network

Everything else is missing and makes the notebook fail. Never import ${NOT_HERE.join(', ')}, plotly, requests, urllib, subprocess, threading, multiprocessing or tkinter. If the topic usually needs one of them, for example a neural network, write the method itself with numpy.
- Never install anything: no pip, conda, lines that begin with ! or %.
- No internet, no downloads and no files: no fetch_ functions of sklearn, no seaborn.load_dataset, no read_csv of a path or address. Make the data in the code, with a fixed seed: rng = np.random.default_rng(0).
- No input(), no n_jobs, no animations, no classes of ipywidgets other than interact.
- Use only functions that still exist in these versions: np.trapezoid, never np.trapz; pd.concat, never DataFrame.append.
- One processor and little memory: every cell finishes within a few seconds.`

/** Where the browser is not enough: Google Colab has PyTorch and the like, and can install more. */
export const colabPrompt = () => `The student opens this notebook in Google Colab. PyTorch, torchvision, TensorFlow, Keras, JAX, transformers, numpy, scipy, sympy, pandas, matplotlib and scikit-learn are already there. Choose what a course on this topic would use, and PyTorch for neural networks unless the material says otherwise.
- If something else is needed, install it in the first code cell with a line such as %pip install -q cvxopt. Never install what is already there.
- Everything has to run on a free computer without a graphics card, and use one if there is one: device = "cuda" if torch.cuda.is_available() else "cpu". Small models, few epochs: every cell finishes within about two minutes.
- Make the data in the code with a fixed seed, or use a small public data set that the library itself downloads, such as torchvision.datasets.MNIST. Never read files of the student, never mount Google Drive, never ask for a key, a token or an account.
- No input(). For sliders only "from ipywidgets import interact".
- Use only functions that exist in the current versions of the libraries.`
