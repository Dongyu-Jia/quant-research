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
export type CompoundingPaceMode = 'conservative_2000' | 'historical_avg'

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

interface PresetCohortLite {
  y: number
  h: number
  b: number
  s: number
}

interface PresetSchemeLite {
  min_multiple: number
  effective_weights: Record<string, number>
  b2_weights: Record<string, number>
  surplus_model: {
    surplus_weights: Record<string, number>
    base_2000_real_cagr: number
    surplus_2000_real_cagr: number
    surplus_avg_real_cagr: number
    cohorts?: PresetCohortLite[]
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
  /** Remaining annual living expense that the portfolio must fund after subtracting after-tax side income */
  portfolioNetNeedUsd: number
  /** Annual surplus after-tax side income above this tier's living expenses (reinvested into rocket bucket!) */
  annualIncomeSurplusUsd: number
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

export interface UpgradeMilestone {
  targetTier: LifestyleTierId
  targetLabel: string
  targetShortLabel: string
  targetEmoji: string
  targetColor: string
  targetExtraPct: number
  targetRequiredUsd: number
  /** Cumulative years from today until real net worth hits targetRequiredUsd (incl. target tier's default extra investment) */
  yearsFromNow: number | null
  /** True when starting from locked (<1x), i.e., compounding without living withdrawals until unlocking 1x */
  isUnlockStep?: boolean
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
  /** Upgrade +1 tier timeline (including matching next tier's full extra investment + home upgrade) */
  upgrade1: UpgradeMilestone | null
  /** Upgrade +2 tiers timeline (after living at tier+1, then compounding to match tier+2's full extra investment) */
  upgrade2: UpgradeMilestone | null
  /** 10-year real net worth multiple while living at current tier (especially informative when already x7) */
  wealth10YrMult: number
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
  annualExtraIncomeUsd?: number
}): CityTierMatrix[] {
  const {
    housingMode,
    disasterMode,
    extraMode,
    usFilingStatus,
    annualExtraIncomeUsd = 0,
  } = params
  const safeExtraInc = Math.max(0, Math.min(MAX_EXTRA_INCOME_USD, annualExtraIncomeUsd))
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
        const portfolioNetNeedUsd = Math.max(0, netAnnualUsd - safeExtraInc)
        const annualIncomeSurplusUsd = Math.max(0, safeExtraInc - netAnnualUsd)

        const usTax = computeUsRetirementTax({
          countryId: country.id,
          cityId: city.id,
          netAnnualUsd: portfolioNetNeedUsd,
          minMultiple: scheme.min_multiple,
          effectiveWeights: scheme.effective_weights,
          b2Weights: scheme.b2_weights,
          extraRatio: tierExtraRatio,
          surplusWeights: scheme.surplus_model.surplus_weights,
          filingStatus: usFilingStatus,
        })
        const grossAnnualUsd = usTax.isApplicable ? usTax.grossAnnualUsd : portfolioNetNeedUsd
        const livingCapUsd = portfolioNetNeedUsd <= 0 ? 0 : scheme.min_multiple * grossAnnualUsd
        const extraCapUsd =
          tierExtraRatio <= 0.001 || livingCapUsd <= 0
            ? 0
            : Math.round((livingCapUsd * tierExtraRatio) / 1000) * 1000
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
          portfolioNetNeedUsd,
          annualIncomeSurplusUsd,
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

  // Sort globally from most affordable (lowest base x2 annual spend, stable across income sliders!)
  matrices.sort((a, b) => a.tiers.x2.netAnnualUsd - b.tiers.x2.netAnnualUsd)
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
  if (c7 <= 1_000) return 7.0 + Math.min(3.0, safeVal / 1_500_000)
  if (safeVal < c1) {
    return Math.max(0.05, safeVal / Math.max(c1, 1))
  }
  const interp = (lo: number, hi: number, mLo: number, mHi: number) => {
    if (hi <= lo) return mHi
    if (lo <= 1_000) {
      const t = Math.max(0, Math.min(1, (safeVal - lo) / Math.max(hi - lo, 1)))
      return mLo + t * (mHi - mLo)
    }
    const t = Math.max(0, Math.min(1, (Math.log(safeVal) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))))
    return mLo + t * (mHi - mLo)
  }
  if (safeVal < c2) return interp(c1, c2, 1.0, 2.0)
  if (safeVal < c35) return interp(c2, c35, 2.0, 3.5)
  if (safeVal < c7) return interp(c35, c7, 3.5, 7.0)
  return 7.0 * (safeVal / Math.max(c7, 1))
}

const TIER_LADDER_ASC: LifestyleTierId[] = ['x1', 'x2', 'x35', 'x7']
const MAX_UPGRADE_HORIZON_YRS = 60

function getRealGrowthRates(
  disasterKey: DisasterCutKey,
  paceMode: CompoundingPaceMode,
  extraTaxDrag: number
): { baseRealCagr: number; extraRealCagr: number } {
  const sm = getScheme(disasterKey).surplus_model
  let baseCagr = sm.base_2000_real_cagr
  let rawExtraCagr = sm.surplus_2000_real_cagr

  if (paceMode === 'historical_avg') {
    const cohorts = sm.cohorts || []
    if (cohorts.length > 0) {
      baseCagr =
        cohorts.reduce((acc, c) => acc + (Math.pow(Math.max(c.b, 1e-4), 1 / Math.max(c.h, 1)) - 1), 0) /
        cohorts.length
    }
    // Use moderate historical midpoint (blending 2000 crash & full cohort average, capped conservatively at 11.5% real)
    rawExtraCagr = Math.min(0.115, (sm.surplus_2000_real_cagr + sm.surplus_avg_real_cagr) * 0.5)
  }

  const extraRealCagr = Math.max(0.01, (1 + rawExtraCagr) * Math.max(0.5, 1 - extraTaxDrag) - 1)
  return { baseRealCagr: Math.max(0, baseCagr), extraRealCagr }
}

/**
 * Simulate exact real (inflation-adjusted) wealth compounding while living at the current tier,
 * calculating how many years it takes to level up +1 tier and +2 tiers.
 * Crucially, EVERY upgrade requires total real net worth to reach the NEXT tier's FULL threshold,
 * including the next tier's default extra investment (+25%/+50%/+100%), US tax gross-up, and home upgrade.
 */
function simulateCityUpgrades(params: {
  capitalUsd: number
  tiers: Record<LifestyleTierId, TierRequirementSnapshot>
  unlockedTier: AtlasTierKey
  paceMode: CompoundingPaceMode
}): {
  upgrade1: UpgradeMilestone | null
  upgrade2: UpgradeMilestone | null
  wealth10YrMult: number
} {
  const { capitalUsd, tiers, unlockedTier, paceMode } = params
  const safeCap = Math.max(10_000, capitalUsd)

  const makeMilestone = (
    targetTier: LifestyleTierId,
    yearsFromNow: number | null,
    isUnlockStep = false
  ): UpgradeMilestone => {
    const snap = tiers[targetTier]
    const meta = ATLAS_TIER_META[targetTier]
    return {
      targetTier,
      targetLabel: meta.label,
      targetShortLabel: meta.shortLabel,
      targetEmoji: meta.emoji,
      targetColor: meta.color,
      targetExtraPct: Math.round(snap.extraRatio * 100),
      targetRequiredUsd: snap.totalRequiredUsd,
      yearsFromNow,
      isUnlockStep,
    }
  }

  // Compute 10-year real wealth multiplier at current unlocked tier (including annual income surplus reinvested!)
  const calc10YrMult = (): number => {
    if (unlockedTier === 'locked') {
      const snap = tiers.x1
      const { extraRealCagr } = getRealGrowthRates(snap.disasterKey, paceMode, snap.usTax.extraAnnualTaxDrag)
      const savePerYr = Math.max(0, snap.netAnnualUsd - snap.portfolioNetNeedUsd)
      let w = safeCap
      for (let y = 0; y < 10; y++) w = w * (1 + extraRealCagr) + savePerYr
      return w / safeCap
    }
    const snap = tiers[unlockedTier]
    const { baseRealCagr, extraRealCagr } = getRealGrowthRates(
      snap.disasterKey,
      paceMode,
      snap.usTax.extraAnnualTaxDrag
    )
    const home = snap.homePriceUsd
    let base = snap.livingCapUsd
    let extra = Math.max(0, safeCap - home - base)
    for (let y = 0; y < 10; y++) {
      base = base * (1 + baseRealCagr)
      extra = extra * (1 + extraRealCagr) + snap.annualIncomeSurplusUsd
    }
    return (home + base + extra) / safeCap
  }

  const wealth10YrMult = calc10YrMult()

  if (unlockedTier === 'x7') {
    return { upgrade1: null, upgrade2: null, wealth10YrMult }
  }

  let curIdx = unlockedTier === 'locked' ? -1 : TIER_LADDER_ASC.indexOf(unlockedTier)
  let elapsed = 0
  let curWealth = safeCap
  const milestones: UpgradeMilestone[] = []

  // If currently below 1x, simulate compounding (+ annual side income saved while still working) until unlocking 1x
  if (curIdx === -1) {
    const snapX1 = tiers.x1
    const { extraRealCagr } = getRealGrowthRates(snapX1.disasterKey, paceMode, snapX1.usTax.extraAnnualTaxDrag)
    const target = snapX1.totalRequiredUsd
    const annualSideInc = Math.max(0, snapX1.netAnnualUsd - snapX1.portfolioNetNeedUsd)
    let w = curWealth
    let unlockYrs: number | null = null
    for (let y = 1; y <= MAX_UPGRADE_HORIZON_YRS; y++) {
      const nextW = w * (1 + extraRealCagr) + annualSideInc
      if (nextW >= target) {
        const frac = (target - w) / Math.max(nextW - w, 1e-6)
        unlockYrs = y - 1 + Math.max(0, Math.min(1, frac))
        break
      }
      w = nextW
    }
    if (unlockYrs === null) {
      return {
        upgrade1: makeMilestone('x1', null, true),
        upgrade2: null,
        wealth10YrMult,
      }
    }
    elapsed += Math.max(0.1, unlockYrs)
    curWealth = target
    curIdx = 0
    milestones.push(makeMilestone('x1', elapsed, true))
  }

  // Step through up to 2 upgrades while living at curIdx (with any surplus after-tax income reinvested into E)
  while (curIdx < TIER_LADDER_ASC.length - 1 && milestones.length < 2) {
    const curTierKey = TIER_LADDER_ASC[curIdx]
    const nextTierKey = TIER_LADDER_ASC[curIdx + 1]
    const curSnap = tiers[curTierKey]
    const nextSnap = tiers[nextTierKey]
    const { baseRealCagr, extraRealCagr } = getRealGrowthRates(
      curSnap.disasterKey,
      paceMode,
      curSnap.usTax.extraAnnualTaxDrag
    )

    const home = curSnap.homePriceUsd
    let base = curSnap.livingCapUsd
    let extra = Math.max(0, curWealth - home - base)
    const annualSurplus = curSnap.annualIncomeSurplusUsd
    const target = nextSnap.totalRequiredUsd

    let stepYrs: number | null = null
    const maxStepYrs = Math.max(1, Math.ceil(MAX_UPGRADE_HORIZON_YRS - elapsed))

    for (let y = 1; y <= maxStepYrs; y++) {
      const prevW = home + base + extra
      const nextBase = base * (1 + baseRealCagr)
      const nextExtra = extra * (1 + extraRealCagr) + annualSurplus
      const nextW = home + nextBase + nextExtra
      if (nextW >= target) {
        const frac = (target - prevW) / Math.max(nextW - prevW, 1e-6)
        stepYrs = y - 1 + Math.max(0, Math.min(1, frac))
        break
      }
      base = nextBase
      extra = nextExtra
    }

    if (stepYrs === null || elapsed + stepYrs > MAX_UPGRADE_HORIZON_YRS) {
      milestones.push(makeMilestone(nextTierKey, null, false))
      break
    }

    elapsed += Math.max(0.1, stepYrs)
    curWealth = target
    curIdx += 1
    milestones.push(makeMilestone(nextTierKey, elapsed, false))
  }

  return {
    upgrade1: milestones[0] || null,
    upgrade2: milestones[1] || null,
    wealth10YrMult,
  }
}

export function formatUpgradeYears(years: number | null): string {
  if (years === null || !Number.isFinite(years)) return `>${MAX_UPGRADE_HORIZON_YRS}年`
  if (years < 1) return `${Math.max(0.2, years).toFixed(1)}年`
  if (years < 10) return `${years.toFixed(1)}年`
  return `${Math.round(years)}年`
}

export interface CustomUpgradeMilestone {
  targetTier: LifestyleTierId
  targetLabel: string
  targetShortLabel: string
  targetEmoji: string
  targetColor: string
  targetExtraPct: number
  targetRequiredUsd: number
  alreadyReached: boolean
  /** Cumulative years when upgrading step-by-step through intermediate tiers */
  stepUpYears: number | null
  /** Cumulative years if staying at chosenTier living cost all the way until jumping directly to targetTier */
  directJumpYears: number | null
}

export interface CustomCityUpgradePlan {
  cityEval: CityAtlasEvaluation
  chosenTier: LifestyleTierId
  chosenSnap: TierRequirementSnapshot
  /** Home purchase (if buying) + living bucket required to live at chosenTier */
  coreRequiredUsd: number
  /** Automatic remainder allocated to the extra investment rocket bucket */
  autoExtraUsd: number
  /** autoExtraUsd / chosenSnap.livingCapUsd */
  autoExtraRatio: number
  /** Shortfall if capitalUsd < coreRequiredUsd (0 when funded) */
  shortfallUsd: number
  /** Years for current capitalUsd to compound (without living draw) to cover coreRequiredUsd if shortfall > 0 */
  unlockCoreYears: number | null
  effectiveBaseCagr: number
  effectiveExtraCagr: number
  /** All tiers strictly above chosenTier, ordered ascending */
  milestones: CustomUpgradeMilestone[]
  /** Next 1st unreached upgrade tier above chosenTier (if any) */
  nextUpgrade1: CustomUpgradeMilestone | null
  /** Next 2nd unreached upgrade tier above chosenTier (if any) */
  nextUpgrade2: CustomUpgradeMilestone | null
  wealth10YrMult: number
}

/**
 * Given a user's total capital, a chosen city, and a chosen living tier (which may be lower OR higher than
 * the auto-unlocked tier), automatically assigns all remaining capital above (living bucket + home price)
 * to the Extra Investment Rocket bucket, and computes exact years to level up +1 / +2 tiers in this city
 * (where every upgrade must match the target tier's full threshold including its default extra investment).
 */
export function computeCustomCityUpgradePlan(params: {
  cityEval: CityAtlasEvaluation
  capitalUsd: number
  chosenTier: LifestyleTierId
  paceMode: CompoundingPaceMode
}): CustomCityUpgradePlan {
  const { cityEval, capitalUsd, chosenTier, paceMode } = params
  const safeCap = Math.max(10_000, capitalUsd)
  const chosenSnap = cityEval.tiers[chosenTier]
  const coreRequiredUsd = chosenSnap.homePriceUsd + chosenSnap.livingCapUsd
  const shortfallUsd = Math.max(0, coreRequiredUsd - safeCap)
  const autoExtraUsd = Math.max(0, safeCap - coreRequiredUsd)
  const autoExtraRatio =
    chosenSnap.livingCapUsd > 1_000 ? autoExtraUsd / chosenSnap.livingCapUsd : 0

  const { baseRealCagr, extraRealCagr } = getRealGrowthRates(
    chosenSnap.disasterKey,
    paceMode,
    chosenSnap.usTax.extraAnnualTaxDrag
  )

  // Helper: simulate years from (home, base, extra) under (gBase, gExtra, annualSurplus) to reach targetUsd
  const solveSingleStageYears = (
    home: number,
    initBase: number,
    initExtra: number,
    gBase: number,
    gExtra: number,
    annualSurplus: number,
    targetUsd: number,
    maxYrs: number
  ): number | null => {
    if (home + initBase + initExtra >= targetUsd) return 0
    let b = initBase
    let e = initExtra
    const capYrs = Math.max(1, Math.ceil(maxYrs))
    for (let y = 1; y <= capYrs; y++) {
      const prevW = home + b + e
      const nb = b * (1 + gBase)
      const ne = e * (1 + gExtra) + annualSurplus
      const nextW = home + nb + ne
      if (nextW >= targetUsd) {
        const frac = (targetUsd - prevW) / Math.max(nextW - prevW, 1e-6)
        return y - 1 + Math.max(0, Math.min(1, frac))
      }
      b = nb
      e = ne
    }
    return null
  }

  // If capital is short of chosenTier's living bucket core, estimate compounding years (including side income saved)
  let unlockCoreYears: number | null = null
  if (shortfallUsd > 0) {
    const annualSideInc = Math.max(0, chosenSnap.netAnnualUsd - chosenSnap.portfolioNetNeedUsd)
    unlockCoreYears = solveSingleStageYears(
      0,
      0,
      safeCap,
      0,
      extraRealCagr,
      annualSideInc,
      coreRequiredUsd,
      MAX_UPGRADE_HORIZON_YRS
    )
  }

  // 10-year real wealth multiple staying at chosenTier (including annual income surplus reinvested!)
  const calc10Yr = () => {
    if (shortfallUsd > 0) {
      const annualSideInc = Math.max(0, chosenSnap.netAnnualUsd - chosenSnap.portfolioNetNeedUsd)
      let w = safeCap
      for (let y = 0; y < 10; y++) w = w * (1 + extraRealCagr) + annualSideInc
      return w / safeCap
    }
    let b = chosenSnap.livingCapUsd
    let e = autoExtraUsd
    for (let y = 0; y < 10; y++) {
      b = b * (1 + baseRealCagr)
      e = e * (1 + extraRealCagr) + chosenSnap.annualIncomeSurplusUsd
    }
    return (chosenSnap.homePriceUsd + b + e) / safeCap
  }
  const wealth10YrMult = calc10Yr()

  const startIdx = TIER_LADDER_ASC.indexOf(chosenTier)
  const milestones: CustomUpgradeMilestone[] = []

  // Step-by-step state (starts from chosenTier once unlocked)
  let stepElapsed = shortfallUsd > 0 ? (unlockCoreYears ?? MAX_UPGRADE_HORIZON_YRS + 1) : 0
  let stepBlocked = shortfallUsd > 0 && unlockCoreYears === null
  let stepCurTierIdx = startIdx
  let stepCurWealth = shortfallUsd > 0 ? coreRequiredUsd : safeCap

  for (let tIdx = startIdx + 1; tIdx < TIER_LADDER_ASC.length; tIdx++) {
    const targetTier = TIER_LADDER_ASC[tIdx]
    const targetSnap = cityEval.tiers[targetTier]
    const targetMeta = ATLAS_TIER_META[targetTier]
    const targetReq = targetSnap.totalRequiredUsd
    const alreadyReached = safeCap >= targetReq

    // 1. Direct-jump years: keep living at chosenTier (do NOT upgrade early) until hitting targetReq
    let directJumpYears: number | null = null
    if (alreadyReached) {
      directJumpYears = 0
    } else if (shortfallUsd > 0) {
      // Passive compound from safeCap until hitting targetReq directly? Or unlock chosenTier first then live at chosenTier:
      if (unlockCoreYears !== null) {
        const afterCore = solveSingleStageYears(
          chosenSnap.homePriceUsd,
          chosenSnap.livingCapUsd,
          0,
          baseRealCagr,
          extraRealCagr,
          chosenSnap.annualIncomeSurplusUsd,
          targetReq,
          MAX_UPGRADE_HORIZON_YRS - unlockCoreYears
        )
        directJumpYears =
          afterCore !== null && unlockCoreYears + afterCore <= MAX_UPGRADE_HORIZON_YRS
            ? unlockCoreYears + afterCore
            : null
      }
    } else {
      directJumpYears = solveSingleStageYears(
        chosenSnap.homePriceUsd,
        chosenSnap.livingCapUsd,
        autoExtraUsd,
        baseRealCagr,
        extraRealCagr,
        chosenSnap.annualIncomeSurplusUsd,
        targetReq,
        MAX_UPGRADE_HORIZON_YRS
      )
    }

    // 2. Step-up years: start from chosenTier (living at chosenTier until reaching the first unreached tier!),
    // then re-bucket into each reached tier as we climb further.
    let stepUpYears: number | null = null
    if (alreadyReached) {
      stepUpYears = 0
    } else if (!stepBlocked) {
      const stageSnap = cityEval.tiers[TIER_LADDER_ASC[stepCurTierIdx]]
      const stageRates = getRealGrowthRates(
        stageSnap.disasterKey,
        paceMode,
        stageSnap.usTax.extraAnnualTaxDrag
      )
      const stageHome = stageSnap.homePriceUsd
      const stageBase = stageSnap.livingCapUsd
      const stageExtra = Math.max(0, stepCurWealth - stageHome - stageBase)

      const dt = solveSingleStageYears(
        stageHome,
        stageBase,
        stageExtra,
        stageRates.baseRealCagr,
        stageRates.extraRealCagr,
        stageSnap.annualIncomeSurplusUsd,
        targetReq,
        MAX_UPGRADE_HORIZON_YRS - stepElapsed
      )
      if (dt === null || stepElapsed + dt > MAX_UPGRADE_HORIZON_YRS) {
        stepBlocked = true
        stepUpYears = null
      } else {
        stepElapsed += Math.max(0.1, dt)
        stepCurTierIdx = tIdx
        stepCurWealth = targetReq
        stepUpYears = stepElapsed
      }
    }

    milestones.push({
      targetTier,
      targetLabel: targetMeta.label,
      targetShortLabel: targetMeta.shortLabel,
      targetEmoji: targetMeta.emoji,
      targetColor: targetMeta.color,
      targetExtraPct: Math.round(targetSnap.extraRatio * 100),
      targetRequiredUsd: targetReq,
      alreadyReached,
      stepUpYears,
      directJumpYears,
    })
  }

  const unreached = milestones.filter((m) => !m.alreadyReached)
  return {
    cityEval,
    chosenTier,
    chosenSnap,
    coreRequiredUsd,
    autoExtraUsd,
    autoExtraRatio,
    shortfallUsd,
    unlockCoreYears,
    effectiveBaseCagr: baseRealCagr,
    effectiveExtraCagr: extraRealCagr,
    milestones,
    nextUpgrade1: unreached[0] || null,
    nextUpgrade2: unreached[1] || null,
    wealth10YrMult,
  }
}

export interface DefaultTierGapStep {
  fromTier: LifestyleTierId
  toTier: LifestyleTierId
  fromLabel: string
  toLabel: string
  fromEmoji: string
  toEmoji: string
  fromColor: string
  toColor: string
  fromExtraPct: number
  toExtraPct: number
  fromReqUsd: number
  toReqUsd: number
  ratioMult: number
  /** Years under active compounding pace (default 2000 conservative) */
  yearsConservative: number | null
  /** Years under historical moderate midpoint pace for transparent range comparison */
  yearsHistoricalAvg: number | null
}

export interface CityTierGapAnalysis {
  steps: DefaultTierGapStep[]
  totalStepUpConservative: number | null
  totalStepUpHistoricalAvg: number | null
  directX1ToX7Conservative: number | null
  directX1ToX7HistoricalAvg: number | null
  insightText: string
}

/**
 * Pure structural analysis for a city: starting RIGHT AT each tier's Passport DEFAULT threshold
 * (平民 +8% / 0折, 小康 +25% / 6折, 小阀 +50% / 6折, 大富豪 +100% / 100%浪),
 * how many years of real compounding separate adjacent lifestyle levels in this city?
 * Uses current housingMode, usFilingStatus, and annualExtraIncomeUsd, always honoring per-tier defaults.
 */
export function computeCityTierGapAnalysis(params: {
  countryId: CountryId
  cityId: string
  housingMode: HousingMode
  usFilingStatus: UsFilingStatus
  annualExtraIncomeUsd: number
  currency?: CurrencyMode
}): CityTierGapAnalysis {
  const {
    countryId,
    cityId,
    housingMode,
    usFilingStatus,
    annualExtraIncomeUsd,
    currency = 'CNY',
  } = params
  const safeExtraInc = Math.max(0, Math.min(MAX_EXTRA_INCOME_USD, annualExtraIncomeUsd))
  const MAX_GAP_YRS = 100

  // Build this city's exact Passport-default 4-tier snapshots (always per-tier default extra + disaster)
  const snaps = {} as Record<LifestyleTierId, TierRequirementSnapshot>
  for (const tierSpec of LIFESTYLE_TIERS) {
    const dKey = tierSpec.defaultDisasterKey
    const exRatio = tierSpec.defaultExtraRatio
    const scheme = getScheme(dKey)
    const plan = buildMonthlyBudgetPlan({
      countryId,
      cityId,
      tierId: tierSpec.id,
      customBudgetRatio: 1.0,
      housingMode,
      homePriceScale: 1.0,
      categoryScales: DEFAULT_CATEGORY_SCALES,
    })
    const netAnnualUsd = Math.max(4_800, Math.round(plan.annualUsd))
    const portfolioNetNeedUsd = Math.max(0, netAnnualUsd - safeExtraInc)
    const annualIncomeSurplusUsd = Math.max(0, safeExtraInc - netAnnualUsd)
    const usTax = computeUsRetirementTax({
      countryId,
      cityId,
      netAnnualUsd: portfolioNetNeedUsd,
      minMultiple: scheme.min_multiple,
      effectiveWeights: scheme.effective_weights,
      b2Weights: scheme.b2_weights,
      extraRatio: exRatio,
      surplusWeights: scheme.surplus_model.surplus_weights,
      filingStatus: usFilingStatus,
    })
    const grossAnnualUsd = usTax.isApplicable ? usTax.grossAnnualUsd : portfolioNetNeedUsd
    const livingCapUsd = portfolioNetNeedUsd <= 0 ? 0 : scheme.min_multiple * grossAnnualUsd
    const extraCapUsd =
      livingCapUsd <= 0 ? 0 : Math.round((livingCapUsd * exRatio) / 1000) * 1000
    const homePriceUsd = housingMode === 'buy' ? plan.homePriceUsd : 0
    const totalRequiredUsd = livingCapUsd + extraCapUsd + homePriceUsd

    snaps[tierSpec.id] = {
      tierId: tierSpec.id,
      disasterKey: dKey,
      minMultiple: scheme.min_multiple,
      extraRatio: exRatio,
      plan,
      usTax,
      netAnnualUsd,
      portfolioNetNeedUsd,
      annualIncomeSurplusUsd,
      grossAnnualUsd,
      livingCapUsd,
      extraCapUsd,
      homePriceUsd,
      totalRequiredUsd,
    }
  }

  const solveGap = (
    fromSnap: TierRequirementSnapshot,
    targetReqUsd: number,
    pace: CompoundingPaceMode
  ): number | null => {
    const startW = fromSnap.totalRequiredUsd
    if (startW >= targetReqUsd) return 0
    const { baseRealCagr, extraRealCagr } = getRealGrowthRates(
      fromSnap.disasterKey,
      pace,
      fromSnap.usTax.extraAnnualTaxDrag
    )
    const home = fromSnap.homePriceUsd
    let b = fromSnap.livingCapUsd
    let e = fromSnap.extraCapUsd
    const surplus = fromSnap.annualIncomeSurplusUsd
    for (let y = 1; y <= MAX_GAP_YRS; y++) {
      const prevW = home + b + e
      const nb = b * (1 + baseRealCagr)
      const ne = e * (1 + extraRealCagr) + surplus
      const nextW = home + nb + ne
      if (nextW >= targetReqUsd) {
        const frac = (targetReqUsd - prevW) / Math.max(nextW - prevW, 1e-6)
        return y - 1 + Math.max(0, Math.min(1, frac))
      }
      b = nb
      e = ne
    }
    return null
  }

  const pairs: Array<[LifestyleTierId, LifestyleTierId]> = [
    ['x1', 'x2'],
    ['x2', 'x35'],
    ['x35', 'x7'],
  ]

  const steps: DefaultTierGapStep[] = pairs.map(([fromTier, toTier]) => {
    const fSnap = snaps[fromTier]
    const tSnap = snaps[toTier]
    const fMeta = ATLAS_TIER_META[fromTier]
    const tMeta = ATLAS_TIER_META[toTier]
    const yearsConservative = solveGap(fSnap, tSnap.totalRequiredUsd, 'conservative_2000')
    const yearsHistoricalAvg = solveGap(fSnap, tSnap.totalRequiredUsd, 'historical_avg')
    return {
      fromTier,
      toTier,
      fromLabel: fMeta.shortLabel,
      toLabel: tMeta.shortLabel,
      fromEmoji: fMeta.emoji,
      toEmoji: tMeta.emoji,
      fromColor: fMeta.color,
      toColor: tMeta.color,
      fromExtraPct: Math.round(fSnap.extraRatio * 100),
      toExtraPct: Math.round(tSnap.extraRatio * 100),
      fromReqUsd: fSnap.totalRequiredUsd,
      toReqUsd: tSnap.totalRequiredUsd,
      ratioMult: fSnap.totalRequiredUsd > 1_000 ? tSnap.totalRequiredUsd / fSnap.totalRequiredUsd : 0,
      yearsConservative,
      yearsHistoricalAvg,
    }
  })

  const sumOrNull = (vals: Array<number | null>): number | null => {
    if (vals.some((v) => v === null)) return null
    return vals.reduce<number>((a, b) => a + (b || 0), 0)
  }

  const totalStepUpConservative = sumOrNull(steps.map((s) => s.yearsConservative))
  const totalStepUpHistoricalAvg = sumOrNull(steps.map((s) => s.yearsHistoricalAvg))
  const directX1ToX7Conservative = solveGap(snaps.x1, snaps.x7.totalRequiredUsd, 'conservative_2000')
  const directX1ToX7HistoricalAvg = solveGap(snaps.x1, snaps.x7.totalRequiredUsd, 'historical_avg')

  const solveGapWithCustomCap = (
    livingSnap: TierRequirementSnapshot,
    startCapUsd: number,
    targetReqUsd: number,
    pace: CompoundingPaceMode
  ): number | null => {
    if (startCapUsd >= targetReqUsd) return 0
    const { baseRealCagr, extraRealCagr } = getRealGrowthRates(
      livingSnap.disasterKey,
      pace,
      livingSnap.usTax.extraAnnualTaxDrag
    )
    const home = livingSnap.homePriceUsd
    let b = livingSnap.livingCapUsd
    let e = Math.max(0, startCapUsd - home - b)
    const surplus = livingSnap.annualIncomeSurplusUsd
    for (let y = 1; y <= MAX_GAP_YRS; y++) {
      const prevW = home + b + e
      const nb = b * (1 + baseRealCagr)
      const ne = e * (1 + extraRealCagr) + surplus
      const nextW = home + nb + ne
      if (nextW >= targetReqUsd) {
        const frac = (targetReqUsd - prevW) / Math.max(nextW - prevW, 1e-6)
        return y - 1 + Math.max(0, Math.min(1, frac))
      }
      b = nb
      e = ne
    }
    return null
  }

  // Generate honest, mathematically airtight insight comparing SAME fixed capital (x35 threshold -> x7) under x35 vs x1 living
  const s3 = steps[2]
  const x35StartCap = snaps.x35.totalRequiredUsd
  const x7Target = snaps.x7.totalRequiredUsd
  const frugalX35ToX7 = solveGapWithCustomCap(snaps.x1, x35StartCap, x7Target, 'conservative_2000')
  const frugalRocketPct = Math.round(
    (Math.max(0, x35StartCap - snaps.x1.homePriceUsd - snaps.x1.livingCapUsd) /
      Math.max(x35StartCap, 1)) *
      100
  )

  let insightText = ''
  if (safeExtraInc > 0) {
    insightText = `计入税后年入 ${formatAnnualIncomeShort(safeExtraInc, currency)} 后，低档生活桶被大幅压缩且年结余滚入火箭仓，跨档所需年限明显缩短。`
  } else if (housingMode === 'buy') {
    insightText = '全款买房模式把大量资金沉淀在 0% 实际复利的房产中，各档之间跨级耗时显著长于租房模式。'
  } else if (
    s3.yearsConservative !== null &&
    frugalX35ToX7 !== null &&
    s3.yearsConservative - frugalX35ToX7 >= 1.5
  ) {
    const savedYrs = (s3.yearsConservative - frugalX35ToX7).toFixed(1)
    insightText = `同等本金下，花得越省升级越快：拿本城小阀本金（${formatAxisCapital(x35StartCap, currency)}）冲大富豪，过小阀需 ${s3.yearsConservative.toFixed(1)} 年，若降档过平民（${frugalRocketPct}% 本金纯投资）仅需 ${frugalX35ToX7.toFixed(1)} 年，立省 ${savedYrs} 年！上方三段各按对应档位默认门槛起步（平民火箭仓仅占 7%，小阀占 33%），起点本金与投资占比不同。`
  } else if (snaps.x35.usTax.isApplicable && snaps.x35.usTax.extraAnnualTaxDrag > 0.009) {
    insightText = `受 ${snaps.x35.usTax.stateLabel} 投资税拖累额外仓复利，各档跨级耗时略慢于 0% 州税地区；同等本金下主动压低生活档位、提高纯投资占比可显著缩短升级年限。`
  } else {
    insightText = '同等本金下，主动压低生活档位、把更多仓位投入额外复利火箭仓，升级到大富豪永远更快。'
  }

  return {
    steps,
    totalStepUpConservative,
    totalStepUpHistoricalAvg,
    directX1ToX7Conservative,
    directX1ToX7HistoricalAvg,
    insightText,
  }
}

/**
 * Evaluate a user's exact retirement capital across all precomputed city matrices.
 */
export function evaluateCitiesForCapital(params: {
  matrices: CityTierMatrix[]
  capitalUsd: number
  disasterMode: DisasterRuleMode
  extraMode: ExtraInvestmentMode
  paceMode?: CompoundingPaceMode
  annualExtraIncomeUsd?: number
}): { evaluations: CityAtlasEvaluation[]; summary: AtlasSummary } {
  const {
    matrices,
    capitalUsd,
    disasterMode,
    extraMode,
    paceMode = 'conservative_2000',
    annualExtraIncomeUsd = 0,
  } = params
  const safeExtraInc = Math.max(0, Math.min(MAX_EXTRA_INCOME_USD, annualExtraIncomeUsd))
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

    // Estimate monthly net living allowance supported by safeCap + after-tax side income in this city
    const investableAfterHome = Math.max(0, safeCap - activeSnapshot.homePriceUsd)
    const livingCapPool = investableAfterHome / (1 + Math.max(0, activeSnapshot.extraRatio))
    const grossAnnualAvail = livingCapPool / activeSnapshot.minMultiple
    const taxRateApprox = activeSnapshot.usTax.isApplicable
      ? activeSnapshot.usTax.effectiveRateOnGross
      : 0
    const affordableMonthlyNetUsd =
      (grossAnnualAvail * (1 - taxRateApprox) + safeExtraInc) / 12

    const { upgrade1, upgrade2, wealth10YrMult } = simulateCityUpgrades({
      capitalUsd: safeCap,
      tiers: m.tiers,
      unlockedTier,
      paceMode,
    })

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
      upgrade1,
      upgrade2,
      wealth10YrMult,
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
    (safeCap / (1 + Math.max(0, refExtra)) / refScheme.min_multiple + safeExtraInc) / 12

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

/** Non-linear after-tax side income slider: $0 -> $500,000/yr (shifted-log curve so 0–$45k/yr uses 50% of track!) */
export const MAX_EXTRA_INCOME_USD = 500_000
const INCOME_CURVE_A = 5_000
const INCOME_CURVE_K = Math.log(MAX_EXTRA_INCOME_USD / INCOME_CURVE_A + 1)

export function extraIncomeUsdToSlider(usd: number): number {
  const clamped = Math.max(0, Math.min(MAX_EXTRA_INCOME_USD, usd))
  if (clamped <= 0) return 0
  const t = Math.log(clamped / INCOME_CURVE_A + 1) / INCOME_CURVE_K
  return Math.round(Math.max(0, Math.min(1, t)) * 1000)
}

export function sliderToExtraIncomeUsd(sliderVal: number, currency: CurrencyMode): number {
  if (sliderVal <= 4) return 0
  const t = Math.max(0, Math.min(1, sliderVal / 1000))
  const rawUsd = INCOME_CURVE_A * (Math.exp(INCOME_CURVE_K * t) - 1)
  if (rawUsd >= MAX_EXTRA_INCOME_USD * 0.992) return MAX_EXTRA_INCOME_USD
  if (currency === 'CNY') {
    const wan = (rawUsd * USD_TO_CNY) / 10_000
    let stepWan = 1
    if (wan >= 150) stepWan = 10
    else if (wan >= 50) stepWan = 5
    else if (wan >= 20) stepWan = 2
    const snappedWan = Math.round(wan / stepWan) * stepWan
    return Math.min(MAX_EXTRA_INCOME_USD, (snappedWan * 10_000) / USD_TO_CNY)
  }
  const k = rawUsd / 1_000
  let stepK = 1
  if (k >= 200) stepK = 20
  else if (k >= 100) stepK = 10
  else if (k >= 40) stepK = 5
  else if (k >= 15) stepK = 2
  return Math.min(MAX_EXTRA_INCOME_USD, Math.round(k / stepK) * stepK * 1_000)
}

export function formatAnnualIncomeShort(usd: number, currency: CurrencyMode): string {
  if (usd <= 10) return currency === 'CNY' ? '¥0/年' : '$0/yr'
  if (currency === 'CNY') {
    const wan = (usd * USD_TO_CNY) / 10_000
    return wan >= 10 ? `¥${Math.round(wan)}万/年` : `¥${wan.toFixed(1).replace(/\.0$/, '')}万/年`
  }
  const k = usd / 1_000
  return `$${Math.round(k)}k/yr`
}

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
