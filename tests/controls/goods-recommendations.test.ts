import test from 'node:test'
import assert from 'node:assert/strict'
import { goodsPhotosForRecognition, goodsRecommendationLabel, goodsRecommendationMessage, goodsRecommendationTitle, mergeGoodsRecommendations, prioritizeGoods, type GoodsRecommendation } from '../../src/utils/goodsRecommendations.ts'

test('多张照片推荐同品取最高分，按置信度排序，保留字符串编码', () => {
  const groups = [[{ code: '001', name: '香蕉', score: .5 }, { code: '002', name: '苹果', score: .8 }],
    [{ code: '001', name: '香蕉', score: .95 }, { code: '003', name: '菜', score: NaN }]]
  assert.deepEqual(mergeGoodsRecommendations(groups).map(g => [g.code, g.score]), [['001', .95], ['002', .8]])
  assert.equal(groups[0]![0]!.score, .5)
})

test('实物优先于更高分透视，同品合并且不跨模型累加分数', () => {
  const items = mergeGoodsRecommendations([
    [{ code: '001', name: '苹果', score: .61, source: 'real', validity: 'unverified' }],
    [{ code: '002', name: '香蕉', score: .99, source: 'xray', validity: 'uncertain' },
     { code: '001', name: '苹果', score: .98, source: 'xray', validity: 'uncertain' }],
  ])
  assert.deepEqual(items.map(g => [g.code, g.score, g.source]), [['001', .61, 'real'], ['002', .99, 'xray']])
  assert.equal(items[0]!.evidence?.xray?.score, .98)
  assert.equal(goodsRecommendationLabel(items[1]!), '透视待核')
  assert.match(goodsRecommendationMessage(items), /不同候选.*不代表混装/)
})

test('可信优先、双路印证只对accepted成立，重复图片不加票', () => {
  const real: GoodsRecommendation[] = [
    { code: '01', name: '苹果', score: .99, validity: 'unverified' },
    { code: '02', name: '葡萄', score: .88, validity: 'accepted' },
    { code: '03', name: '桃', score: .95, validity: 'accepted' },
  ]
  const xray: GoodsRecommendation[] = [{ code: '02', name: '葡萄', score: .75, source: 'xray', validity: 'accepted' }]
  const items = mergeGoodsRecommendations([real, real, xray])
  assert.deepEqual(items.map(g => g.code), ['02', '03', '01'])
  assert.equal(goodsRecommendationLabel(items[0]!), '双路印证')
  assert.deepEqual(mergeGoodsRecommendations([items]), items)
})

test('明确无货物证据、非数值分数、未知编码不进入推荐', () => {
  assert.equal(mergeGoodsRecommendations([[
    { code: '', name: '未知', score: .9 }, { code: '1', name: '苹果', score: 2 },
    { code: '2', name: '香蕉', score: .99, source: 'xray', validity: 'no_product' },
    { code: '3', name: '葡萄', score: NaN },
  ]]).length, 0)
})

test('前置限于当前分类/搜索结果，非推荐次序和入参不变', () => {
  const products = [{ product_code: '1' }, { product_code: '2' }, { product_code: '3' }, { product_code: '4' }]
  const recommendations: GoodsRecommendation[] = [
    { code: 'outside', name: '筛选外', score: 1 },
    { code: '4', name: '苹果', score: .5 }, { code: '2', name: '香蕉', score: .99 },
  ]
  assert.deepEqual(prioritizeGoods(products, recommendations).map(p => p.product_code), ['4', '2', '1', '3'])
  assert.deepEqual(products.map(p => p.product_code), ['1', '2', '3', '4'])
  assert.deepEqual(prioritizeGoods(products, []), products)
})

test('双路冲突仅提示，不删实物、不替换候选', () => {
  const items = mergeGoodsRecommendations([[
    { code: '1', name: '苹果', score: .9, validity: 'accepted' },
    { code: '2', name: '香蕉', score: .99, source: 'xray', validity: 'accepted' },
  ]])
  assert.equal(items.length, 2)
  assert.equal(items[0]!.code, '1')
  assert.match(goodsRecommendationMessage(items), /存在差异.*已选货物不变/)
  assert.match(goodsRecommendationMessage([]), /手动选择/)
})


test('标签和提示与五级排序一致，不因透视高分越过实物', () => {
  const items = mergeGoodsRecommendations([[
    { code: 'xray-pending', name: '透视待核', score: 1, source: 'xray', validity: 'uncertain' },
    { code: 'real-pending', name: '实物待核', score: .99, source: 'real', validity: 'unverified' },
    { code: 'real-accepted', name: '实物可信', score: .8, source: 'real', validity: 'accepted' },
    { code: 'xray-accepted', name: '透视可信', score: 1, source: 'xray', validity: 'accepted' },
    { code: 'both-accepted', name: '双路可信', score: .6, source: 'real', validity: 'accepted' },
    { code: 'both-accepted', name: '双路可信', score: .7, source: 'xray', validity: 'accepted' },
  ]])
  assert.deepEqual(items.map(item => item.code), [
    'both-accepted', 'real-accepted', 'real-pending', 'xray-accepted', 'xray-pending',
  ])
  assert.deepEqual(items.map(goodsRecommendationLabel), [
    '双路印证', '实物推荐', '实物推荐', '透视辅助', '透视待核',
  ])
  const titles = items.map(goodsRecommendationTitle)
  assert.match(titles[0]!, /实物与透视均通过可信校验.*同等级按实物模型分数降序/)
  assert.match(titles[1]!, /实物已通过可信校验/)
  assert.match(titles[2]!, /排在通过可信校验的实物推荐之后.*未通过完整可信校验/)
  assert.doesNotMatch(titles[2]!, /实物已通过可信校验/)
  assert.match(titles[3]!, /排在全部实物候选之后.*同等级按透视模型分数降序/)
  assert.match(titles[4]!, /排在实物候选及通过可信校验的透视补充之后.*不据此认定混装/)
})

test('同等级按模型分数降序，同分按货物编码稳定排序', () => {
  const items = mergeGoodsRecommendations([[
    { code: '003', name: '桃', score: .8, source: 'real', validity: 'unverified' },
    { code: '002', name: '苹果', score: .8, source: 'real', validity: 'unverified' },
    { code: '001', name: '香蕉', score: .9, source: 'real', validity: 'unverified' },
  ]])
  assert.deepEqual(items.map(item => item.code), ['001', '002', '003'])
  assert.ok(items.every(item => goodsRecommendationLabel(item) === '实物推荐'))
})


test('货物照按来源过滤，照片保留，车身/3D/透视截图即使追加到货物照也不识别', () => {
  const photos = ['/photo/capture.jpg', '/crop/body.jpg', '/crop/cloud.jpg', '/crop/xray.jpg', '/photo/legacy-mobile.jpg', '/photo/capture.jpg', '', '  ']
  const screenshots = new Set(['/crop/body.jpg', '/crop/cloud.jpg', '/crop/xray.jpg'])
  assert.deepEqual(goodsPhotosForRecognition(photos, screenshots), ['/photo/capture.jpg', '/photo/legacy-mobile.jpg'])
  assert.equal(photos.length, 8)
  assert.equal(screenshots.size, 3)
})

test('只有截图时不产生实物识别输入；同图从采集弹窗重新确认也不清除截图来源', () => {
  const screenshot = '/api/images/session_assets/crop.png'
  const screenshots = new Set([screenshot])
  assert.deepEqual(goodsPhotosForRecognition([screenshot, screenshot], screenshots), [])
  assert.deepEqual(goodsPhotosForRecognition([], screenshots), [])
  assert.deepEqual(goodsPhotosForRecognition([screenshot, '/photo/capture.jpg'], screenshots), ['/photo/capture.jpg'])
})

test('共享草稿恢复后的截图来源仍然生效，来源单独变化也重新过滤', () => {
  const photos = ['/api/images/session_assets/crop.png', '/api/images/session_assets/capture.jpg']
  const restored = JSON.parse(JSON.stringify({ goods: photos, cropGoodsImages: [photos[0]] })) as { goods: string[]; cropGoodsImages: string[] }
  const screenshots = new Set(restored.cropGoodsImages)
  assert.deepEqual(goodsPhotosForRecognition(restored.goods, screenshots), [photos[1]])
  screenshots.add(photos[1]!)
  assert.deepEqual(goodsPhotosForRecognition(restored.goods, screenshots), [])
})


test('只更新响应式截图来源、不改货物列表，也会使实物识别输入失效重算', async () => {
  const { computed, reactive } = await import('vue')
  const photos = ['/photo/capture.jpg', '/crop/panel.jpg']
  const screenshots = reactive(new Set<string>())
  const inputs = computed(() => goodsPhotosForRecognition(photos, screenshots))
  assert.deepEqual(inputs.value, photos)
  screenshots.add('/crop/panel.jpg')
  assert.deepEqual(inputs.value, ['/photo/capture.jpg'])
  screenshots.add('/photo/capture.jpg')
  assert.deepEqual(inputs.value, [])
})
