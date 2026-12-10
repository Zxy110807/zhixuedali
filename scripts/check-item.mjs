/**
 * 检查一个实验/模型是否齐全：目录条目、页面文件、封面、知识图、演示画面。
 * 用法：node scripts/check-item.mjs density [mirror ...]；不带参数时检查全部。
 */
import { existsSync, readFileSync } from 'node:fs'

process.env.ZX_TOLERANT = '1'
const { lessons, validateLesson } = await import('../server/brain/lessons.js')
const { scenesFor, validateScene } = await import('../server/brain/scenes.js')

const catalog = JSON.parse(readFileSync(new URL('../shared/catalog.json', import.meta.url), 'utf8'))
const tiles = readFileSync(new URL('../src/components/TileArt.tsx', import.meta.url), 'utf8')
const file = (id, kind) => ['labs', 'models'].map((d) => new URL(`../src/${d}/`, import.meta.url)).flatMap((u) => {
  const name = id[0].toUpperCase() + id.slice(1)
  return [new URL(`${name}.tsx`, u)].filter((f) => existsSync(f)).map(() => u.pathname.includes('/labs/') ? 'lab' : 'model')
}).find((k) => k === kind)

const ids = process.argv.slice(2).length ? process.argv.slice(2) : catalog.map((c) => c.id)
let bad = 0
for (const id of ids) {
  const errs = []
  const c = catalog.find((x) => x.id === id)
  if (!c) { console.log(`✖ ${id}: 目录里没有这个 id`); bad++; continue }
  if (!(c.stage === '初中' ? ['初一', '初二', '初三'] : ['高一', '高二', '高三']).includes(c.grade)) errs.push(`目录里的年级「${c.grade}」和学段「${c.stage}」对不上`)
  if (!file(id, c.kind)) errs.push(`缺少页面 src/${c.kind === 'lab' ? 'labs' : 'models'}/${id[0].toUpperCase() + id.slice(1)}.tsx（文件名转小写要等于 id）`)
  if (!existsSync(new URL(`../src/components/tiles/${id}.tsx`, import.meta.url)) && !tiles.includes(`
  ${id}: {`)) errs.push(`缺少封面 src/components/tiles/${id}.tsx`)
  const l = lessons[id]
  if (!l) errs.push('缺少知识图 shared/lessons/<id>.json')
  else {
    errs.push(...validateLesson(id, l))
    const list = scenesFor(id)
    if (list.length < 3) errs.push(`演示画面只有 ${list.length} 个，至少要 3 个`)
    for (const s of list) errs.push(...validateScene(id, l, s))
    const covered = new Set(list.flatMap((s) => s.edges ?? []))
    for (const e of l.edges.filter((x) => x.level === 'core')) if (!covered.has(e.id)) errs.push(`核心知识点 ${e.id} 没有演示画面讲到`)
  }
  if (errs.length) { bad++; console.log(`✖ ${id}`); for (const e of errs) console.log(`   - ${e}`) } else console.log(`✔ ${id}`)
}
process.exitCode = bad ? 1 : 0
