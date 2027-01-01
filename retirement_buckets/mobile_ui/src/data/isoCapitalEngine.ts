import {
  COUNTRIES,
  LIFESTYLE_TIERS,
  USD_TO_CNY,
  type CitySpec,
  type CountryId,
  type CountrySpec,
  type CurrencyMode,
  type DisasterCutKey,
  type LifestyleTierId,
} from './worldConfig'
import {
  buildMonthlyBudgetPlan,
  DEFAULT_CATEGORY_SCALES,
  type HousingMode,
  type MonthlyBudgetPlan,
} from './budgetBreakdown'
import { computeUsRetirementTax, type UsFilingStatus, type UsTaxBreakdown } from './usTaxModel'
import presetsRaw from './verifiedPresets.json'

export type AtlasTierKey = LifestyleTierId | 'locked'
export type AtlasRegionKey = 'all' | 'china' | 'asia' | 'americas' | 'europe_au_me'
export type ExtraInvestmentMode = 'tier_default' | 'zero' | 'flat_25' | 'flat_50'
export type DisasterRuleMode = 'tier_default' | DisasterCutKey

export interface AtlasTierMeta {
  key: AtlasTierKey
  label: string
  shortLabel: string
  emoji: string
  multLabel: string
  color: string
  softBg: string
  border: string
  textColor: string
  badgeBg: string
  vibeTag: string
}

export const ATLAS_TIER_ORDER: AtlasTierKey[] = ['x7', 'x35', 'x2', 'x1', 'locked']

export const ATLAS_TIER_META: Record<AtlasTierKey, AtlasTierMeta> = {
  x7: {
    key: 'x7',
    label: '大富豪',
    shortLabel: '大富豪',
    emoji: '🛥️',
    multLabel: '7×+',
    color: '#F5B731',
    softBg: 'rgba(245, 183, 49, 0.16)',
    border: 'rgba(245, 183, 49, 0.45)',
    textColor: '#FDE68A',
    badgeBg: 'rgba(180, 83, 9, 0.78)',
    vibeTag: '云端庄园 · 顶配自由',
  },
  x35: {
    key: 'x35',
    label: '小阀',
    shortLabel: '小阀',
    emoji: '🏖️',
    multLabel: '3.5×',
    color: '#2DD4BF',
    softBg: 'rgba(45, 212, 191, 0.15)',
    border: 'rgba(45, 212, 191, 0.45)',
    textColor: '#99F6E4',
    badgeBg: 'rgba(15, 118, 110, 0.82)',
    vibeTag: '品质旅居 · 大平层/别墅',
  },
  x2: {
    key: 'x2',
    label: '小康',
    shortLabel: '小康',
    emoji: '☕',
    multLabel: '2×',
    color: '#38BDF8',
    softBg: 'rgba(56, 189, 248, 0.15)',
    border: 'rgba(56, 189, 248, 0.45)',
    textColor: '#BAE6FD',
    badgeBg: 'rgba(3, 105, 161, 0.82)',
    vibeTag: '宽裕自由 · 体面两居',
  },
  x1: {
    key: 'x1',
    label: '平民',
    shortLabel: '平民',
    emoji: '🛵',
    multLabel: '1×',
    color: '#A3E635',
    softBg: 'rgba(163, 230, 53, 0.14)',
    border: 'rgba(163, 230, 53, 0.42)',
    textColor: '#D9F99D',
    badgeBg: 'rgba(63, 98, 18, 0.82)',
    vibeTag: '当地中位 · 轻松躺平',
  },
  locked: {
    key: 'locked',
    label: '待解锁',
    shortLabel: '待解锁',
    emoji: '🔒',
    multLabel: '<1×',
    color: '#64748B',
    softBg: 'rgba(100, 116, 139, 0.16)',
    border: 'rgba(148, 163, 184, 0.30)',
    textColor: '#CBD5E1',
    badgeBg: 'rgba(30, 41, 59, 0.85)',
    vibeTag: '尚差一步解锁 1× 躺平',
  },
}

export const ATLAS_REGIONS: Array<{ key: AtlasRegionKey; label: string }> = [
  { key: 'all', label: '全球' },
  { key: 'china', label: '中国' },
  { key: 'asia', label: '日泰新马' },
  { key: 'americas', label: '北美' },
  { key: 'europe_au_me', label: '欧澳迪拜' },
]

export interface CityGeoMeta {
  lon: number
  lat: number
  region: Exclude<AtlasRegionKey, 'all'>
  shortName: string
}

/** Exact geographic coordinates for all live cities in COUNTRIES */
export const CITY_GEO: Record<string, CityGeoMeta> = {
  // Thailand
  chiangmai: { lon: 98.98, lat: 18.79, region: 'asia', shortName: '清迈' },
  phuket: { lon: 98.39, lat: 7.88, region: 'asia', shortName: '普吉' },
  bangkok: { lon: 100.5, lat: 13.76, region: 'asia', shortName: '曼谷' },
  // Indonesia
  bali: { lon: 115.19, lat: -8.41, region: 'asia', shortName: '巴厘' },
  // China
  shanghai: { lon: 121.47, lat: 31.23, region: 'china', shortName: '上海' },
  beijing: { lon: 116.4, lat: 39.9, region: 'china', shortName: '北京' },
  shenzhen: { lon: 114.06, lat: 22.54, region: 'china', shortName: '深圳' },
  hk: { lon: 114.17, lat: 22.32, region: 'china', shortName: '香港' },
  taipei: { lon: 121.56, lat: 25.03, region: 'china', shortName: '台北' },
  hangzhou: { lon: 120.15, lat: 30.27, region: 'china', shortName: '杭州' },
  chengdu: { lon: 104.07, lat: 30.57, region: 'china', shortName: '成都' },
  kunming: { lon: 102.71, lat: 25.04, region: 'china', shortName: '昆明' },
  xiamen: { lon: 118.09, lat: 24.48, region: 'china', shortName: '厦门' },
  sanya: { lon: 109.51, lat: 18.25, region: 'china', shortName: '三亚' },
  dali: { lon: 100.23, lat: 25.6, region: 'china', shortName: '大理' },
  zhengzhou: { lon: 113.62, lat: 34.75, region: 'china', shortName: '郑州' },
  nanchang: { lon: 115.86, lat: 28.68, region: 'china', shortName: '南昌' },
  // Malaysia
  kl: { lon: 101.69, lat: 3.14, region: 'asia', shortName: '吉隆坡' },
  penang: { lon: 100.33, lat: 5.41, region: 'asia', shortName: '槟城' },
  // Japan
  tokyo: { lon: 139.69, lat: 35.69, region: 'asia', shortName: '东京' },
  osaka: { lon: 135.5, lat: 34.69, region: 'asia', shortName: '大阪' },
  kyoto: { lon: 135.77, lat: 35.01, region: 'asia', shortName: '京都' },
  okinawa: { lon: 127.68, lat: 26.21, region: 'asia', shortName: '冲绳' },
  // Singapore
  singapore: { lon: 103.82, lat: 1.35, region: 'asia', shortName: '新加坡' },
  // USA
  sf: { lon: -122.42, lat: 37.77, region: 'americas', shortName: '旧金山' },
  la: { lon: -118.24, lat: 34.05, region: 'americas', shortName: '洛杉矶' },
  seattle: { lon: -122.33, lat: 47.61, region: 'americas', shortName: '西雅图' },
  nyc: { lon: -74.01, lat: 40.71, region: 'americas', shortName: '纽约' },
  austin: { lon: -97.74, lat: 30.27, region: 'americas', shortName: '奥斯汀' },
  houston: { lon: -95.37, lat: 29.76, region: 'americas', shortName: '休斯顿' },
  honolulu: { lon: -157.86, lat: 21.31, region: 'americas', shortName: '檀香山' },
  // Canada
  vancouver: { lon: -123.12, lat: 49.28, region: 'americas', shortName: '温哥华' },
  toronto: { lon: -79.38, lat: 43.65, region: 'americas', shortName: '多伦多' },
  // Australia
  sydney: { lon: 151.21, lat: -33.87, region: 'europe_au_me', shortName: '悉尼' },
  melbourne: { lon: 144.96, lat: -37.81, region: 'europe_au_me', shortName: '墨尔本' },
  // Europe
  lisbon: { lon: -9.14, lat: 38.72, region: 'europe_au_me', shortName: '里斯本' },
  barcelona: { lon: 2.17, lat: 41.39, region: 'europe_au_me', shortName: '巴塞' },
  athens: { lon: 23.73, lat: 37.98, region: 'europe_au_me', shortName: '雅典' },
  london: { lon: -0.13, lat: 51.51, region: 'europe_au_me', shortName: '伦敦' },
  zurich: { lon: 8.54, lat: 47.37, region: 'europe_au_me', shortName: '苏黎世' },
  // UAE
  dubai: { lon: 55.27, lat: 25.2, region: 'europe_au_me', shortName: '迪拜' },
}

interface PresetSchemeLite {
  min_multiple: number
  effective_weights: Record<string, number>
  b2_weights: Record<string, number>
  surplus_model: {
    surplus_weights: Record<string, number>
  }
}

const PRESETS_TYPED = presetsRaw as unknown as {
  by_cut: Record<DisasterCutKey, { robust: PresetSchemeLite }>
}

export interface TierRequirementSnapshot {
  tierId: LifestyleTierId
  disasterKey: DisasterCutKey
  minMultiple: number
  extraRatio: number
  plan: MonthlyBudgetPlan
  usTax: UsTaxBreakdown
  netAnnualUsd: number
  grossAnnualUsd: number
  livingCapUsd: number
  extraCapUsd: number
  homePriceUsd: number
  totalRequiredUsd: number
}

export interface CityTierMatrix {
  country: CountrySpec
  city: CitySpec
  geo: CityGeoMeta
  tiers: Record<LifestyleTierId, TierRequirementSnapshot>
}

export interface CityAtlasEvaluation {
  country: CountrySpec
  city: CitySpec
  geo: CityGeoMeta
  tiers: Record<LifestyleTierId, TierRequirementSnapshot>
  unlockedTier: AtlasTierKey
  displayTier: LifestyleTierId
  tierMeta: AtlasTierMeta
  /** Smooth continuous equivalent local lifestyle multiple (e.g. 0.78, 2.65, 8.4) */
  equivMultiple: number
  /** Progress 0..1 toward next tier (or 1 when already x7) */
  progressToNext: number
  nextTierKey: LifestyleTierId | null
  gapToNextUsd: number
  /** Extra cushion above current unlocked tier threshold (0 when locked) */
  surplusAboveTierUsd: number
  /** Effective monthly after-tax living cashflow your capital yields in this city */
  affordableMonthlyNetUsd: number
  /** Exact monthly baseline of the active displayTier */
  tierBaselineMonthlyUsd: number
  activeSnapshot: TierRequirementSnapshot
  flavorTagline: string
  flavorSpeech: string
  artwork: string
}

export interface AtlasSummary {
  totalCities: number
  counts: Record<AtlasTierKey, number>
  unlockedCount: number
  minMultiple: number
  grossMonthlyAllUsd: number
  /** Cities closest to the boundary of each tier */
  bestValueCity: CityAtlasEvaluation | null
  highestUnlockedCity: CityAtlasEvaluation | null
  closestUnlockCity: CityAtlasEvaluation | null
}

function getScheme(disasterKey: DisasterCutKey): PresetSchemeLite {
  return (PRESETS_TYPED.by_cut[disasterKey] || PRESETS_TYPED.by_cut['60']).robust
}

function getRegionFallback(countryId: CountryId): Exclude<AtlasRegionKey, 'all'> {
  if (countryId === 'china') return 'china'
  if (countryId === 'usa' || countryId === 'canada') return 'americas'
  if (countryId === 'europe' || countryId === 'australia' || countryId === 'uae') return 'europe_au_me'
  return 'asia'
}

export function resolveTierExtraRatio(
  extraMode: ExtraInvestmentMode,
  tierDefaultExtra: number
): number {
  if (extraMode === 'tier_default') return tierDefaultExtra
  if (extraMode === 'flat_25') return 0.25
  if (extraMode === 'flat_50') return 0.5
  return 0
}

export function resolveTierDisasterKey(
  disasterMode: DisasterRuleMode,
  tierDefaultDisaster: DisasterCutKey
): DisasterCutKey {
  return disasterMode === 'tier_default' ? tierDefaultDisaster : disasterMode
}

/**
 * Precompute the 4-tier required capital matrix for every live city under a given
 * (housingMode, disasterMode, extraMode, usFilingStatus) combination.
 * Defaults to per-tier Passport settings (x1: +8%/0折, x2: +25%/6折, x35: +50%/6折, x7: +100%/100%浪)
 * so every city threshold matches Retirement Passport 1:1.
 */
export function buildCityTierMatrices(params: {
  housingMode: HousingMode
  disasterMode: DisasterRuleMode
  extraMode: ExtraInvestmentMode
  usFilingStatus: UsFilingStatus
}): CityTierMatrix[] {
  const { housingMode, disasterMode, extraMode, usFilingStatus } = params
  const matrices: CityTierMatrix[] = []

  for (const country of COUNTRIES) {
    for (const city of country.cities) {
      const geo: CityGeoMeta = CITY_GEO[city.id] || {
        lon: 116.4,
        lat: 35.0,
        region: getRegionFallback(country.id),
        shortName: city.name,
      }

      const tiers = {} as Record<LifestyleTierId, TierRequirementSnapshot>
      for (const tierSpec of LIFESTYLE_TIERS) {
        const tierDisasterKey = resolveTierDisasterKey(disasterMode, tierSpec.defaultDisasterKey)
        const tierExtraRatio = resolveTierExtraRatio(extraMode, tierSpec.defaultExtraRatio)
        const scheme = getScheme(tierDisasterKey)

        const plan = buildMonthlyBudgetPlan({
          countryId: country.id,
          cityId: city.id,
          tierId: tierSpec.id,
          customBudgetRatio: 1.0,
          housingMode,
          homePriceScale: 1.0,
          categoryScales: DEFAULT_CATEGORY_SCALES,
        })
        const netAnnualUsd = Math.max(4_800, Math.round(plan.annualUsd))
        const usTax = computeUsRetirementTax({
          countryId: country.id,
          cityId: city.id,
          netAnnualUsd,
          minMultiple: scheme.min_multiple,
          effectiveWeights: scheme.effective_weights,
          b2Weights: scheme.b2_weights,
          extraRatio: tierExtraRatio,
          surplusWeights: scheme.surplus_model.surplus_weights,
          filingStatus: usFilingStatus,
        })
        const grossAnnualUsd = usTax.isApplicable ? usTax.grossAnnualUsd : netAnnualUsd
        const livingCapUsd = scheme.min_multiple * grossAnnualUsd
        const extraCapUsd =
          tierExtraRatio <= 0.001 ? 0 : Math.round((livingCapUsd * tierExtraRatio) / 1000) * 1000
        const homePriceUsd = housingMode === 'buy' ? plan.homePriceUsd : 0
        const totalRequiredUsd = livingCapUsd + extraCapUsd + homePriceUsd

        tiers[tierSpec.id] = {
          tierId: tierSpec.id,
          disasterKey: tierDisasterKey,
          minMultiple: scheme.min_multiple,
          extraRatio: tierExtraRatio,
          plan,
          usTax,
          netAnnualUsd,
          grossAnnualUsd,
          livingCapUsd,
          extraCapUsd,
          homePriceUsd,
          totalRequiredUsd,
        }
      }

      matrices.push({ country, city, geo, tiers })
    }
  }

  // Sort globally from most affordable (lowest x2 threshold) to most expensive
  matrices.sort((a, b) => a.tiers.x2.totalRequiredUsd - b.tiers.x2.totalRequiredUsd)
  return matrices
}

function interpolateLogMultiple(
  val: number,
  c1: number,
  c2: number,
  c35: number,
  c7: number
): number {
  const safeVal = Math.max(val, 1)
  if (safeVal < c1) {
    return Math.max(0.05, safeVal / Math.max(c1, 1))
  }
  const interp = (lo: number, hi: number, mLo: number, mHi: number) => {
    if (hi <= lo) return mHi
    const t = Math.max(0, Math.min(1, (Math.log(safeVal) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))))
    return mLo + t * (mHi - mLo)
  }
  if (safeVal < c2) return interp(c1, c2, 1.0, 2.0)
  if (safeVal < c35) return interp(c2, c35, 2.0, 3.5)
  if (safeVal < c7) return interp(c35, c7, 3.5, 7.0)
  return 7.0 * (safeVal / Math.max(c7, 1))
}

/**
 * Evaluate a user's exact retirement capital across all precomputed city matrices.
 */
export function evaluateCitiesForCapital(params: {
  matrices: CityTierMatrix[]
  capitalUsd: number
  disasterMode: DisasterRuleMode
  extraMode: ExtraInvestmentMode
}): { evaluations: CityAtlasEvaluation[]; summary: AtlasSummary } {
  const { matrices, capitalUsd, disasterMode, extraMode } = params
  const refDisaster = resolveTierDisasterKey(disasterMode, '60')
  const refScheme = getScheme(refDisaster)
  const refExtra = resolveTierExtraRatio(extraMode, 0.25)
  const safeCap = Math.max(10_000, capitalUsd)

  const counts: Record<AtlasTierKey, number> = {
    x7: 0,
    x35: 0,
    x2: 0,
    x1: 0,
    locked: 0,
  }

  const evaluations: CityAtlasEvaluation[] = matrices.map((m) => {
    const c1 = m.tiers.x1.totalRequiredUsd
    const c2 = m.tiers.x2.totalRequiredUsd
    const c35 = m.tiers.x35.totalRequiredUsd
    const c7 = m.tiers.x7.totalRequiredUsd

    let unlockedTier: AtlasTierKey = 'locked'
    let nextTierKey: LifestyleTierId | null = 'x1'
    let progressToNext = 0
    let gapToNextUsd = 0
    let surplusAboveTierUsd = 0

    if (safeCap >= c7) {
      unlockedTier = 'x7'
      nextTierKey = null
      progressToNext = 1
      gapToNextUsd = 0
      surplusAboveTierUsd = safeCap - c7
    } else if (safeCap >= c35) {
      unlockedTier = 'x35'
      nextTierKey = 'x7'
      progressToNext = (safeCap - c35) / Math.max(c7 - c35, 1)
      gapToNextUsd = Math.max(0, c7 - safeCap)
      surplusAboveTierUsd = safeCap - c35
    } else if (safeCap >= c2) {
      unlockedTier = 'x2'
      nextTierKey = 'x35'
      progressToNext = (safeCap - c2) / Math.max(c35 - c2, 1)
      gapToNextUsd = Math.max(0, c35 - safeCap)
      surplusAboveTierUsd = safeCap - c2
    } else if (safeCap >= c1) {
      unlockedTier = 'x1'
      nextTierKey = 'x2'
      progressToNext = (safeCap - c1) / Math.max(c2 - c1, 1)
      gapToNextUsd = Math.max(0, c2 - safeCap)
      surplusAboveTierUsd = safeCap - c1
    } else {
      unlockedTier = 'locked'
      nextTierKey = 'x1'
      progressToNext = Math.max(0, Math.min(0.99, safeCap / Math.max(c1, 1)))
      gapToNextUsd = Math.max(0, c1 - safeCap)
      surplusAboveTierUsd = 0
    }

    counts[unlockedTier] += 1

    const displayTier: LifestyleTierId = unlockedTier === 'locked' ? 'x1' : unlockedTier
    const activeSnapshot = m.tiers[displayTier]
    const equivMultiple = interpolateLogMultiple(safeCap, c1, c2, c35, c7)

    // Estimate monthly net living allowance supported by safeCap in this city AFTER reserving this tier's extra investment rocket
    const investableAfterHome = Math.max(0, safeCap - activeSnapshot.homePriceUsd)
    const livingCapPool = investableAfterHome / (1 + Math.max(0, activeSnapshot.extraRatio))
    const grossAnnualAvail = livingCapPool / activeSnapshot.minMultiple
    const taxRateApprox = activeSnapshot.usTax.isApplicable
      ? activeSnapshot.usTax.effectiveRateOnGross
      : 0
    const affordableMonthlyNetUsd = (grossAnnualAvail * (1 - taxRateApprox)) / 12

    const flavor = m.country.tierFlavor[displayTier]
    return {
      country: m.country,
      city: m.city,
      geo: m.geo,
      tiers: m.tiers,
      unlockedTier,
      displayTier,
      tierMeta: ATLAS_TIER_META[unlockedTier],
      equivMultiple,
      progressToNext: Math.max(0, Math.min(1, progressToNext)),
      nextTierKey,
      gapToNextUsd,
      surplusAboveTierUsd,
      affordableMonthlyNetUsd,
      tierBaselineMonthlyUsd: activeSnapshot.plan.monthlyUsd,
      activeSnapshot,
      flavorTagline: flavor.tagline,
      flavorSpeech: flavor.speech,
      artwork: m.city.tierImages[displayTier],
    }
  })

  const unlocked = evaluations.filter((e) => e.unlockedTier !== 'locked')
  const locked = evaluations.filter((e) => e.unlockedTier === 'locked')

  const bestValueCity =
    [...evaluations].sort((a, b) => b.equivMultiple - a.equivMultiple)[0] || null
  const highestUnlockedCity =
    [...unlocked].sort((a, b) => b.tiers.x2.totalRequiredUsd - a.tiers.x2.totalRequiredUsd)[0] || null
  const closestUnlockCity =
    [...locked].sort((a, b) => a.gapToNextUsd - b.gapToNextUsd)[0] || null

  const grossMonthlyAllUsd =
    safeCap / (1 + Math.max(0, refExtra)) / refScheme.min_multiple / 12

  return {
    evaluations,
    summary: {
      totalCities: evaluations.length,
      counts,
      unlockedCount: unlocked.length,
      minMultiple: refScheme.min_multiple,
      grossMonthlyAllUsd,
      bestValueCity,
      highestUnlockedCity,
      closestUnlockCity,
    },
  }
}

/** Format capital succinctly for axis ticks, badges & presets */
export function formatAxisCapital(usd: number, currency: CurrencyMode): string {
  if (currency === 'CNY') {
    const wan = (usd * USD_TO_CNY) / 10_000
    if (wan >= 10_000) {
      const yi = wan / 10_000
      return `¥${yi >= 10 ? yi.toFixed(0) : yi.toFixed(1).replace(/\.0$/, '')}亿`
    }
    if (wan >= 100) return `¥${Math.round(wan)}万`
    return `¥${Math.round(wan)}万`
  }
  if (usd >= 1_000_000) {
    const m = usd / 1_000_000
    return `$${m >= 10 ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, '')}M`
  }
  return `$${Math.round(usd / 1_000)}k`
}

export function formatExactHeroCapital(usd: number, currency: CurrencyMode): {
  primaryNumber: string
  primaryUnit: string
  secondaryText: string
} {
  if (currency === 'CNY') {
    const wan = (usd * USD_TO_CNY) / 10_000
    if (wan >= 10_000) {
      return {
        primaryNumber: (wan / 10_000).toFixed(2),
        primaryUnit: '亿元',
        secondaryText: `≈ $${(usd / 1_000_000).toFixed(2)}M 美元`,
      }
    }
    return {
      primaryNumber: Math.round(wan).toLocaleString('zh-CN'),
      primaryUnit: '万',
      secondaryText:
        usd >= 1_000_000
          ? `≈ $${(usd / 1_000_000).toFixed(2)}M 美元`
          : `≈ $${Math.round(usd / 1_000).toLocaleString('en-US')}k 美元`,
    }
  }
  const cnyWan = Math.round((usd * USD_TO_CNY) / 10_000)
  const secondaryCny =
    cnyWan >= 10_000
      ? `≈ ¥${(cnyWan / 10_000).toFixed(2)}亿 人民币`
      : `≈ ¥${cnyWan.toLocaleString('zh-CN')}万 人民币`

  if (usd >= 1_000_000) {
    return {
      primaryNumber: (usd / 1_000_000).toFixed(2),
      primaryUnit: 'M',
      secondaryText: secondaryCny,
    }
  }
  return {
    primaryNumber: Math.round(usd / 1_000).toLocaleString('en-US'),
    primaryUnit: 'k',
    secondaryText: secondaryCny,
  }
}

export const HERO_PRESETS_CNY_WAN = [300, 500, 1000, 2000, 5000]
export const HERO_PRESETS_USD_K = [500, 1000, 2000, 5000, 10000]

/** Logarithmic slider mapping: slider 0..1000 <-> ¥100万..¥1.5亿 ($140k..$20.8M) */
const LOG_MIN_USD = 1_000_000 / USD_TO_CNY // ¥100万 (~$138.5k)
const LOG_MAX_USD = 150_000_000 / USD_TO_CNY // ¥1.5亿 (~$20.78M)

export function capitalUsdToSlider(usd: number): number {
  const clamped = Math.max(LOG_MIN_USD, Math.min(LOG_MAX_USD, usd))
  const t = (Math.log(clamped) - Math.log(LOG_MIN_USD)) / (Math.log(LOG_MAX_USD) - Math.log(LOG_MIN_USD))
  return Math.round(t * 1000)
}

export function sliderToCapitalUsd(sliderVal: number, currency: CurrencyMode): number {
  const t = Math.max(0, Math.min(1, sliderVal / 1000))
  const rawUsd = Math.exp(Math.log(LOG_MIN_USD) + t * (Math.log(LOG_MAX_USD) - Math.log(LOG_MIN_USD)))
  if (currency === 'CNY') {
    const wan = (rawUsd * USD_TO_CNY) / 10_000
    let stepWan = 10
    if (wan >= 5000) stepWan = 100
    else if (wan >= 1500) stepWan = 50
    else if (wan >= 500) stepWan = 20
    const snappedWan = Math.max(100, Math.round(wan / stepWan) * stepWan)
    return (snappedWan * 10_000) / USD_TO_CNY
  }
  const k = rawUsd / 1_000
  let stepK = 10
  if (k >= 5000) stepK = 100
  else if (k >= 1000) stepK = 50
  else if (k >= 500) stepK = 25
  const snappedK = Math.max(150, Math.round(k / stepK) * stepK)
  return snappedK * 1_000
}
