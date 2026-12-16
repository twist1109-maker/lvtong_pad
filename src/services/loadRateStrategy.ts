export type LoadRateStrategy = 'scheme1_box' | 'scheme2_other'

/** 与后端现有两套公式一致；未知类型先用普通货车策略，不改写表单类型。 */
export function loadRateStrategy(code: string, options: readonly { type_code: string; type_name: string }[]): LoadRateStrategy {
  const name = options.find(item => item.type_code === code)?.type_name || ''
  return name.includes('厢式') ? 'scheme1_box' : 'scheme2_other'
}
