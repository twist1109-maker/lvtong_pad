export type GoodsSource = 'real' | 'xray'
export type GoodsValidity = 'accepted' | 'uncertain' | 'unverified' | 'no_product'

export interface GoodsEvidence {
  score: number
  validity?: GoodsValidity
}

export interface GoodsRecommendation extends GoodsEvidence {
  code: string
  name: string
  pinyin?: string
  source?: GoodsSource
  evidence?: Partial<Record<GoodsSource, GoodsEvidence>>
}

/** 实物模型仅接收货物采集照片；系统框选截图保留展示/提交，但不参与实物识别。 */
export function goodsPhotosForRecognition(photos: readonly string[], screenshots: ReadonlySet<string>): string[] {
  return [...new Set(photos.filter(src => src.trim() && !screenshots.has(src)))]
}

const validityRank = (item: GoodsEvidence) => item.validity === 'accepted' ? 0 : 1
export const GOODS_RECOMMENDATION_ORDER = '排序：实物优先 → 透视补充；同路先按证据等级，再按模型分数降序。分数不等于准确率。'

// 标签、提示和排序共用同一等级，保持展示说明与实际排序一致。
const RECOMMENDATION_LEVELS = [
  { label: '双路印证', title: '实物与透视均通过可信校验，排在实物单路推荐之前；同等级按实物模型分数降序。仍需人工核对。' },
  { label: '实物推荐', title: '实物已通过可信校验，排在实物待核候选和透视独有候选之前；同等级按实物模型分数降序。' },
  { label: '实物推荐', title: '实物候选仍优先于透视独有候选；排在通过可信校验的实物推荐之后，同等级按实物模型分数降序。未通过完整可信校验，请人工核对。' },
  { label: '透视辅助', title: '透视已通过可信校验，但只作补充，排在全部实物候选之后、透视待核候选之前；同等级按透视模型分数降序。' },
  { label: '透视待核', title: '透视证据尚未通过完整可信校验，排在实物候选及通过可信校验的透视补充之后；同等级按透视模型分数降序。不据此认定混装。' },
] as const

function recommendationPriority(item: GoodsRecommendation): number {
  if (item.source === 'xray') return item.validity === 'accepted' ? 3 : 4
  if (item.validity !== 'accepted') return 2
  return item.evidence?.real?.validity === 'accepted' && item.evidence?.xray?.validity === 'accepted' ? 0 : 1
}

/** 分路去重，实物优先、透视辅助；不同模型分数不加权、不跨路比较。 */
export function mergeGoodsRecommendations(groups: GoodsRecommendation[][]): GoodsRecommendation[] {
  const products = new Map<string, { item: GoodsRecommendation; evidence: Partial<Record<GoodsSource, GoodsEvidence>> }>()
  for (const item of groups.flat()) {
    if (!item.code || !item.name) continue
    for (const source of ['real', 'xray'] as const) {
      const evidence = item.evidence?.[source] ?? ((item.source || 'real') === source ? item : undefined)
      if (!evidence || !Number.isFinite(evidence.score) || evidence.score < 0 || evidence.score > 1
        || evidence.validity === 'no_product') continue
      const entry = products.get(item.code) || { item, evidence: {} }
      const old = entry.evidence[source]
      if (!old || validityRank(evidence) < validityRank(old)
        || (validityRank(evidence) === validityRank(old) && evidence.score > old.score)) {
        entry.evidence[source] = { score: evidence.score, validity: evidence.validity || 'unverified' }
      }
      products.set(item.code, entry)
    }
  }
  const result: GoodsRecommendation[] = []
  for (const [code, { item, evidence }] of products) {
    const source: GoodsSource = evidence.real ? 'real' : 'xray'
    const primary = evidence[source]!
    result.push({ code, name: item.name, pinyin: item.pinyin, source, ...primary, evidence })
  }
  return result.sort((a, b) => recommendationPriority(a) - recommendationPriority(b)
    || b.score - a.score || a.code.localeCompare(b.code))
}

/** 只前置当前筛选结果中的推荐，保留其余产品原顺序，不注入目录外产品。 */
export function prioritizeGoods<T extends { product_code: string }>(products: T[], recommendations: GoodsRecommendation[]): T[] {
  const ranks = new Map(recommendations.map((item, index) => [item.code, index]))
  return [...products].sort((a, b) => (ranks.get(a.product_code) ?? Infinity) - (ranks.get(b.product_code) ?? Infinity))
}

export function goodsRecommendationLabel(item: GoodsRecommendation): string {
  return RECOMMENDATION_LEVELS[recommendationPriority(item)]!.label
}

export function goodsRecommendationTitle(item: GoodsRecommendation): string {
  return RECOMMENDATION_LEVELS[recommendationPriority(item)]!.title
}

export function goodsRecommendationMessage(items: GoodsRecommendation[]): string {
  if (!items.length) return '暂无AI推荐，可搜索并手动选择'
  if (items.every(g => g.source === 'xray')) return '当前仅有透视候选，请补拍实物并人工核对；不会自动勾选或判定混装'
  const real = new Set(items.filter(g => g.evidence?.real?.validity === 'accepted').map(g => g.code))
  const xray = new Set(items.filter(g => g.evidence?.xray?.validity === 'accepted').map(g => g.code))
  if (real.size && xray.size && ![...real].some(code => xray.has(code))) {
    return '实物与透视识别存在差异，请重点核对；实物推荐仍优先，已选货物不变'
  }
  const realCodes = new Set(items.filter(g => g.source !== 'xray').map(g => g.code))
  if (items.some(g => g.source === 'xray' && !realCodes.has(g.code)) && realCodes.size) {
    return '实物推荐在前，透视有不同候选仅作待核线索；不代表混装，已选货物不变'
  }
  if (items.some(g => g.evidence?.xray)) return '实物推荐在前，透视线索辅助待核；AI不会自动勾选或判定混装'
  return '实物推荐已优先排列，请核对后选择；AI不会自动勾选'
}
