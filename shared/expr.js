/**
 * 安全的公式计算器：只认数字、变量名、运算符和白名单里的函数，不会执行任何代码。
 * AI 建立的模型里所有公式都用它算：服务端用来校验，页面用来画图，两边是同一份代码。
 *
 * 支持：+ - * / ^（乘方）% 、括号、比较 < <= > >= == != 、逻辑 && || !、
 *       函数 sin cos tan asin acos atan atan2 sqrt abs exp ln log10 log min max floor ceil round pow sign hypot clamp if
 *       常量 pi e。三角函数用角度还是弧度由调用方决定（默认弧度，degSin 等用角度）。
 */

const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sind: (d) => Math.sin((d * Math.PI) / 180), cosd: (d) => Math.cos((d * Math.PI) / 180), tand: (d) => Math.tan((d * Math.PI) / 180),
  asind: (v) => (Math.asin(v) * 180) / Math.PI, acosd: (v) => (Math.acos(v) * 180) / Math.PI, atand: (v) => (Math.atan(v) * 180) / Math.PI,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log10: Math.log10, log: (v, b) => (b === undefined ? Math.log10(v) : Math.log(v) / Math.log(b)),
  min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d,
  pow: Math.pow, sign: Math.sign, hypot: Math.hypot, clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
}
const ARITY = { atan2: [2, 2], log: [1, 2], min: [1, 8], max: [1, 8], round: [1, 2], pow: [2, 2], hypot: [1, 4], clamp: [3, 3], if: [3, 3] }
const CONSTS = { pi: Math.PI, e: Math.E }
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
export const RESERVED = new Set([...Object.keys(FUNCS), ...Object.keys(CONSTS), 'if'])

export class ExprError extends Error {}

function tokenize(src) {
  const s = String(src)
  if (s.length > 400) throw new ExprError('公式太长了')
  const out = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) { i++; continue }
    const num = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i)
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue }
    const id = s.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/)
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue }
    const op = s.slice(i).match(/^(<=|>=|==|!=|&&|\|\||[-+*/^%(),<>!])/)
    if (op) { out.push({ t: 'op', v: op[0] }); i += op[0].length; continue }
    throw new ExprError(`公式里有不认识的符号「${c}」`)
  }
  return out
}

const BIN = { '||': [1, 'l'], '&&': [2, 'l'], '==': [3, 'l'], '!=': [3, 'l'], '<': [4, 'l'], '<=': [4, 'l'], '>': [4, 'l'], '>=': [4, 'l'], '+': [5, 'l'], '-': [5, 'l'], '*': [6, 'l'], '/': [6, 'l'], '%': [6, 'l'], '^': [8, 'r'] }

/** 把公式解析成语法树。names：允许使用的变量名集合。 */
export function parse(src, names) {
  const tk = tokenize(src)
  let p = 0
  const peek = () => tk[p]
  const take = (v) => { const x = tk[p]; if (!x || (v && x.v !== v)) throw new ExprError(v ? `这里应该是「${v}」` : '公式不完整'); p++; return x }
  function primary() {
    const x = peek()
    if (!x) throw new ExprError('公式不完整')
    if (x.t === 'num') { p++; return { k: 'num', v: x.v } }
    if (x.t === 'op' && (x.v === '-' || x.v === '+' || x.v === '!')) { p++; return { k: 'un', op: x.v, a: expr(7) } }
    if (x.t === 'op' && x.v === '(') { p++; const e = expr(0); take(')'); return e }
    if (x.t === 'id') {
      p++
      if (peek()?.v === '(') {
        p++
        const name = x.v
        if (!own(FUNCS, name) && name !== 'if') throw new ExprError(`不认识的函数「${name}」`)
        const args = []
        if (peek()?.v !== ')') { args.push(expr(0)); while (peek()?.v === ',') { p++; args.push(expr(0)) } }
        take(')')
        const [lo, hi] = ARITY[name] ?? [1, 1]
        if (args.length < lo || args.length > hi) throw new ExprError(`函数「${name}」的参数个数不对`)
        return { k: 'call', f: name, args }
      }
      if (own(CONSTS, x.v)) return { k: 'num', v: CONSTS[x.v] }
      if (names && !names.has(x.v)) throw new ExprError(`公式里用到了不存在的量「${x.v}」`)
      return { k: 'var', v: x.v }
    }
    throw new ExprError(`这里不能出现「${x.v}」`)
  }
  function expr(minPrec) {
    let a = primary()
    for (;;) {
      const x = peek()
      if (!x || x.t !== 'op' || !(x.v in BIN)) break
      const [prec, assoc] = BIN[x.v]
      if (prec < minPrec) break
      p++
      const b = expr(assoc === 'l' ? prec + 1 : prec)
      a = { k: 'bin', op: x.v, a, b }
    }
    return a
  }
  const tree = expr(0)
  if (p < tk.length) throw new ExprError(`公式在「${tk[p].v}」附近多了东西`)
  return tree
}

function run(n, env) {
  switch (n.k) {
    case 'num': return n.v
    case 'var': { if (!own(env, n.v)) return NaN; const v = env[n.v]; return typeof v === 'number' ? v : NaN }
    case 'un': { const a = run(n.a, env); return n.op === '-' ? -a : n.op === '!' ? (a ? 0 : 1) : a }
    case 'call': {
      if (n.f === 'if') return run(n.args[0], env) ? run(n.args[1], env) : run(n.args[2], env)
      return FUNCS[n.f](...n.args.map((x) => run(x, env)))
    }
    case 'bin': {
      if (n.op === '&&') return run(n.a, env) && run(n.b, env) ? 1 : 0
      if (n.op === '||') return run(n.a, env) || run(n.b, env) ? 1 : 0
      const a = run(n.a, env), b = run(n.b, env)
      switch (n.op) {
        case '+': return a + b
        case '-': return a - b
        case '*': return a * b
        case '/': return a / b
        case '%': return a % b
        case '^': return a ** b
        case '<': return a < b ? 1 : 0
        case '<=': return a <= b ? 1 : 0
        case '>': return a > b ? 1 : 0
        case '>=': return a >= b ? 1 : 0
        case '==': return Math.abs(a - b) < 1e-9 ? 1 : 0
        case '!=': return Math.abs(a - b) >= 1e-9 ? 1 : 0
      }
    }
  }
  return NaN
}

/** 编译公式：返回 (env) => 数值。names 为允许的变量名；不传则不检查。 */
export function compile(src, names) {
  const tree = parse(src, names)
  return (env) => run(tree, env)
}

/** 公式里用到了哪些变量。 */
export function varsOf(src) {
  const out = new Set()
  const walk = (n) => { if (n.k === 'var') out.add(n.v); if (n.a) walk(n.a); if (n.b) walk(n.b); if (n.args) n.args.forEach(walk) }
  walk(parse(src))
  return out
}

/** 文字里的 {公式} 替换成算出来的数，例如 "射程 {range} m"。 */
export function interpolate(text, env, digits = 3) {
  return String(text).replace(/\{([^{}]+)\}/g, (_, src) => {
    try {
      const v = compile(src)(env)
      return Number.isFinite(v) ? String(Math.round(v * 10 ** digits) / 10 ** digits) : '—'
    } catch { return '—' }
  })
}

/**
 * 按依赖顺序算出所有派生量。params：{ id: 值 }；derived：[{ id, expr }]，可以引用参数和前面的派生量。
 * extra：额外的变量（比如曲线的 x、动画的 t）。
 */
export function evaluate(spec, params, extra = {}) {
  const env = { ...params, ...extra }
  for (const d of spec.derived ?? []) env[d.id] = compile(d.expr)(env)
  return env
}
