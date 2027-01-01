import type { LifestyleTierId } from './worldConfig'

export type HousingMode = 'rent' | 'buy'

export type BudgetCategoryKey =
  | 'housing'
  | 'food'
  | 'transport'
  | 'healthcare'
  | 'leisure'
  | 'eduReserve'

export type CategoryScales = Record<BudgetCategoryKey, number>

export const DEFAULT_CATEGORY_SCALES: CategoryScales = {
  housing: 1,
  food: 1,
  transport: 1,
  healthcare: 1,
  leisure: 1,
  eduReserve: 1,
}

export interface BudgetCategoryItem {
  key: BudgetCategoryKey
  emoji: string
  label: string
  color: string
  share: number // live re-normalized share summing to 1.00 across all 6 items
  scale: number // user multiplier (0.0 .. 2.5, default 1.0)
  baseMonthlyUsd: number
  monthlyUsd: number
  headline: string
  detail: string
}

export interface MonthlyBudgetPlan {
  housingMode: HousingMode
  /** Target home purchase price in USD (0 when renting; scales with housing slider when buying) */
  homePriceUsd: number
  baseHomePriceUsd: number
  /** Annual property tax rate % (e.g. 1.18 = 1.18%/yr) */
  propertyTaxRatePct: number
  defaultPropertyTaxRatePct: number
  propertyTaxNote: string
  /** Breakdown of monthly housing cost when buying */
  monthlyPropertyTaxUsd: number
  monthlyOwnMaintenanceUsd: number
  /** Reference monthly rent so UI can display exact monthly cashflow saved by owning */
  referenceMonthlyRentUsd: number
  baseMonthlyUsd: number
  monthlyUsd: number
  annualUsd: number
  isCustomized: boolean
  fitSummary: string
  items: BudgetCategoryItem[]
}

/**
 * Bottom-up monthly baseline (in USD) + real estate purchase parameters for a single tier in a country.
 * Notice how healthcare & food are NONLINEAR and country-specific:
 * - US & Zurich have rigid high healthcare insurance floors even at 1x, rising slowly (~2.5x) to 7x
 * - China / Europe / Australia / Canada / Japan have affordable public+private healthcare floors
 * - Singapore / Tokyo have ultra-low transit at 1x–2x, then step up at 3.5x (car/COE/flights)
 */
interface TierBaselineUsd {
  rent: number // monthly rent + utilities (USD)
  homePrice: number // realistic all-cash home price for this tier (USD)
  ownMaint: number // monthly HOA / strata / utilities / insurance / upkeep when owning (USD)
  food: number // monthly groceries + dining (USD)
  transport: number // monthly transit / car / rideshare / flights (USD)
  healthcare: number // monthly insurance + OOP + checkups (USD, sticky/nonlinear!)
  leisure: number // monthly hobbies / fitness / travel (USD)
  eduReserve: number // monthly education / family support / emergency reserve (USD)
}

interface CountryEconomicModel {
  defaultPropertyTaxPct: number
  propertyTaxNote: string
  tiers: Record<LifestyleTierId, TierBaselineUsd>
}

/**
 * Individually modeled per-country bottom-up monthly economics (USD, 2025–2026 baseline).
 * Each country's baseline corresponds to its anchor city; city multipliers adjust rent/homePrice/living
 * independently (e.g. Shanghai vs Dali have vastly different home prices & rent, while healthcare stays Chinese!).
 */
const COUNTRY_ECONOMICS: Record<string, CountryEconomicModel> = {
  thailand: {
    defaultPropertyTaxPct: 0.02,
    propertyTaxNote: '泰国自住房产税率极低（约 0.02%），高价豪宅略升',
    tiers: {
      // Anchored to Thailand household baseline (2025–2026 groceries + mixed Thai/cafe dining)
      x1: { rent: 380, homePrice: 95_000, ownMaint: 90, food: 360, transport: 80, healthcare: 90, leisure: 140, eduReserve: 120 },
      x2: { rent: 740, homePrice: 205_000, ownMaint: 155, food: 640, transport: 185, healthcare: 165, leisure: 380, eduReserve: 290 },
      x35: { rent: 1_450, homePrice: 440_000, ownMaint: 300, food: 1_080, transport: 410, healthcare: 320, leisure: 900, eduReserve: 680 },
      x7: { rent: 3_100, homePrice: 1_250_000, ownMaint: 700, food: 1_950, transport: 1_050, healthcare: 660, leisure: 2_300, eduReserve: 1_650 },
    },
  },
  indonesia: {
    defaultPropertyTaxPct: 0.1,
    propertyTaxNote: '印尼土地建筑税 PBB 约 0.1%（外籍多为长期租赁/产权架构）',
    tiers: {
      // Bali 2025–2026 expat/villa reality: local warung + cafe/imported groceries
      x1: { rent: 520, homePrice: 125_000, ownMaint: 120, food: 380, transport: 80, healthcare: 105, leisure: 165, eduReserve: 130 },
      x2: { rent: 950, homePrice: 265_000, ownMaint: 210, food: 680, transport: 195, healthcare: 190, leisure: 440, eduReserve: 310 },
      x35: { rent: 1_750, homePrice: 580_000, ownMaint: 380, food: 1_150, transport: 440, healthcare: 360, leisure: 1_020, eduReserve: 720 },
      x7: { rent: 3_600, homePrice: 1_700_000, ownMaint: 880, food: 2_050, transport: 1_100, healthcare: 740, leisure: 2_500, eduReserve: 1_750 },
    },
  },
  china: {
    defaultPropertyTaxPct: 0.0,
    propertyTaxNote: '中国大陆普通自住房目前免征房产税（上海/重庆极高总价多套另计）',
    tiers: {
      // Anchored to Chengdu (1x food ¥2,816/mo, 2x ¥5,200/mo; China医保+百万医疗 ~¥325/mo at 1x)
      x1: { rent: 420, homePrice: 160_000, ownMaint: 85, food: 390, transport: 85, healthcare: 45, leisure: 170, eduReserve: 165 },
      x2: { rent: 820, homePrice: 340_000, ownMaint: 150, food: 720, transport: 220, healthcare: 90, leisure: 480, eduReserve: 450 },
      x35: { rent: 1_600, homePrice: 730_000, ownMaint: 300, food: 1_250, transport: 510, healthcare: 195, leisure: 1_120, eduReserve: 1_050 },
      x7: { rent: 3_350, homePrice: 1_950_000, ownMaint: 680, food: 2_280, transport: 1_280, healthcare: 470, leisure: 2_750, eduReserve: 2_400 },
    },
  },
  malaysia: {
    defaultPropertyTaxPct: 0.15,
    propertyTaxNote: '马来西亚门牌税 + 地税合计极低（约 0.12%–0.18%/年）',
    tiers: {
      x1: { rent: 450, homePrice: 140_000, ownMaint: 105, food: 390, transport: 105, healthcare: 90, leisure: 175, eduReserve: 165 },
      x2: { rent: 880, homePrice: 300_000, ownMaint: 180, food: 690, transport: 240, healthcare: 170, leisure: 470, eduReserve: 410 },
      x35: { rent: 1_700, homePrice: 660_000, ownMaint: 330, food: 1_160, transport: 520, healthcare: 330, leisure: 1_080, eduReserve: 930 },
      x7: { rent: 3_400, homePrice: 1_750_000, ownMaint: 740, food: 2_050, transport: 1_200, healthcare: 700, leisure: 2_550, eduReserve: 2_050 },
    },
  },
  japan: {
    defaultPropertyTaxPct: 0.35,
    propertyTaxNote: '日本固定资产税 + 都市计划税实际有效税率约 0.30%–0.40%/年',
    tiers: {
      // Anchored to Tokyo (152 JPY/USD: couple groceries + casual dining ~$700/mo at 1x, ~$1,280 at 2x)
      x1: { rent: 1_180, homePrice: 340_000, ownMaint: 230, food: 700, transport: 160, healthcare: 170, leisure: 350, eduReserve: 340 },
      x2: { rent: 2_050, homePrice: 650_000, ownMaint: 380, food: 1_280, transport: 340, healthcare: 270, leisure: 940, eduReserve: 880 },
      x35: { rent: 3_650, homePrice: 1_380_000, ownMaint: 680, food: 2_150, transport: 840, healthcare: 480, leisure: 2_120, eduReserve: 1_880 },
      x7: { rent: 7_400, homePrice: 3_500_000, ownMaint: 1_450, food: 3_900, transport: 2_150, healthcare: 920, leisure: 5_150, eduReserve: 4_250 },
    },
  },
  singapore: {
    defaultPropertyTaxPct: 0.25,
    propertyTaxNote: '新加坡自住房产税按年值累进（有效约 0.2%–0.4%，外籍购房 ABSD 另计）',
    tiers: {
      // Hawker centres keep 1x ~$920/mo; 2x (Cold Storage + 19% tax/svc restaurants) ~$1,680/mo
      x1: { rent: 2_650, homePrice: 720_000, ownMaint: 340, food: 920, transport: 190, healthcare: 340, leisure: 600, eduReserve: 720 },
      x2: { rent: 4_250, homePrice: 1_380_000, ownMaint: 540, food: 1_680, transport: 420, healthcare: 560, leisure: 1_480, eduReserve: 1_620 },
      x35: { rent: 7_200, homePrice: 2_650_000, ownMaint: 980, food: 2_800, transport: 1_950, healthcare: 980, leisure: 3_250, eduReserve: 3_250 },
      x7: { rent: 14_500, homePrice: 6_500_000, ownMaint: 2_100, food: 5_000, transport: 4_200, healthcare: 1_850, leisure: 7_800, eduReserve: 7_200 },
    },
  },
  usa: {
    defaultPropertyTaxPct: 1.15,
    propertyTaxNote: '美国各州房产税差异大（加州 ~1.18%、西雅图 ~1.02%、夏威夷 ~0.35%）',
    tiers: {
      // 2025–2026 BLS/USDA + 8–9% tax & 20% tipping reality: NYC foodMult 1.25 -> $1,563 (1x), $2,625 (2x), $4,250 (3.5x)!
      x1: { rent: 2_750, homePrice: 650_000, ownMaint: 500, food: 1_250, transport: 650, healthcare: 1_200, leisure: 660, eduReserve: 760 },
      x2: { rent: 4_400, homePrice: 1_220_000, ownMaint: 800, food: 2_100, transport: 1_060, healthcare: 1_520, leisure: 1_820, eduReserve: 1_820 },
      x35: { rent: 7_400, homePrice: 2_400_000, ownMaint: 1_420, food: 3_400, transport: 2_000, healthcare: 2_050, leisure: 4_150, eduReserve: 3_900 },
      x7: { rent: 14_600, homePrice: 6_100_000, ownMaint: 3_050, food: 6_000, transport: 4_500, healthcare: 3_150, leisure: 10_000, eduReserve: 9_100 },
    },
  },
  canada: {
    defaultPropertyTaxPct: 0.32,
    propertyTaxNote: '温哥华基础地税率北美偏低（约 0.30%–0.35%/年，自住免空置税）',
    tiers: {
      // Canadian post-inflation groceries + 15–18% restaurant tips
      x1: { rent: 2_100, homePrice: 580_000, ownMaint: 410, food: 1_050, transport: 440, healthcare: 200, leisure: 650, eduReserve: 730 },
      x2: { rent: 3_500, homePrice: 1_080_000, ownMaint: 660, food: 1_720, transport: 820, healthcare: 410, leisure: 1_620, eduReserve: 1_650 },
      x35: { rent: 5_950, homePrice: 2_200_000, ownMaint: 1_180, food: 2_750, transport: 1_560, healthcare: 820, leisure: 3_550, eduReserve: 3_400 },
      x7: { rent: 12_000, homePrice: 5_500_000, ownMaint: 2_450, food: 4_800, transport: 3_550, healthcare: 1_650, leisure: 8_500, eduReserve: 7_700 },
    },
  },
  australia: {
    defaultPropertyTaxPct: 0.2,
    propertyTaxNote: '澳洲自住房免征州土地税，仅需缴纳市政费 Council Rates（约 0.18%–0.24%）',
    tiers: {
      // Coles/Woolworths + cafe culture + high Aussie restaurant wages
      x1: { rent: 2_150, homePrice: 610_000, ownMaint: 410, food: 1_080, transport: 450, healthcare: 230, leisure: 680, eduReserve: 740 },
      x2: { rent: 3_550, homePrice: 1_180_000, ownMaint: 680, food: 1_760, transport: 830, healthcare: 440, leisure: 1_680, eduReserve: 1_680 },
      x35: { rent: 6_050, homePrice: 2_380_000, ownMaint: 1_200, food: 2_850, transport: 1_600, healthcare: 850, leisure: 3_700, eduReserve: 3_500 },
      x7: { rent: 12_100, homePrice: 5_850_000, ownMaint: 2_500, food: 5_000, transport: 3_600, healthcare: 1_700, leisure: 8_800, eduReserve: 7_900 },
    },
  },
  europe: {
    defaultPropertyTaxPct: 0.35,
    propertyTaxNote: '西欧市政房产税较温和（里斯本 IMI ~0.32%、巴塞罗那 IBI ~0.40%）',
    tiers: {
      // Anchored to Western/Mediterranean EU (Lisbon/Barcelona); Zurich & London use dedicated foodMult!
      x1: { rent: 1_250, homePrice: 350_000, ownMaint: 215, food: 640, transport: 145, healthcare: 115, leisure: 380, eduReserve: 350 },
      x2: { rent: 2_050, homePrice: 650_000, ownMaint: 365, food: 1_100, transport: 330, healthcare: 220, leisure: 960, eduReserve: 860 },
      x35: { rent: 3_550, homePrice: 1_360_000, ownMaint: 645, food: 1_850, transport: 800, healthcare: 440, leisure: 2_180, eduReserve: 1_820 },
      x7: { rent: 7_100, homePrice: 3_400_000, ownMaint: 1_380, food: 3_300, transport: 2_050, healthcare: 900, leisure: 5_150, eduReserve: 4_050 },
    },
  },
  uae: {
    defaultPropertyTaxPct: 0.0,
    propertyTaxNote: '迪拜 0% 年度房产税与个人所得税（仅支付社区物业服务费 Service Charge）',
    tiers: {
      // Dubai relies heavily on imported groceries (Spinneys/Waitrose) + pricey dining out
      x1: { rent: 1_600, homePrice: 255_000, ownMaint: 350, food: 920, transport: 380, healthcare: 360, leisure: 540, eduReserve: 550 },
      x2: { rent: 2_850, homePrice: 560_000, ownMaint: 620, food: 1_620, transport: 750, healthcare: 620, leisure: 1_400, eduReserve: 1_350 },
      x35: { rent: 5_400, homePrice: 1_350_000, ownMaint: 1_200, food: 2_750, transport: 1_650, healthcare: 1_080, leisure: 3_400, eduReserve: 3_050 },
      x7: { rent: 11_800, homePrice: 3_650_000, ownMaint: 2_600, food: 4_900, transport: 3_900, healthcare: 2_050, leisure: 8_400, eduReserve: 7_200 },
    },
  },
}

/**
 * Per-city real-estate & cost-of-living multipliers relative to its country anchor,
 * plus exact local property tax rate & transit overrides (e.g. NYC subway vs SF car!).
 */
interface CityEconomicModifier {
  rentMult: number
  homePriceMult: number
  livingMult: number // applies to leisure/eduReserve (and fallback for food/transport)
  foodMult?: number // city-specific dining & grocery multiplier (e.g. NYC 1.25, Zurich 2.40, HK 2.95)
  transportMult?: number // city-specific transit override (e.g. NYC subway << US car!)
  healthMult?: number // healthcare is mostly national, overridden only where distinct
  healthOverride?: Record<LifestyleTierId, number> // exact monthly USD override (e.g. Zurich KVG!)
  propertyTaxPct?: number
  propertyTaxNote?: string
}

const CITY_MODIFIERS: Record<string, CityEconomicModifier> = {
  // Thailand
  chiangmai: { rentMult: 0.9, homePriceMult: 0.95, livingMult: 0.92, foodMult: 0.92 },
  phuket: { rentMult: 1.25, homePriceMult: 1.42, livingMult: 1.15, foodMult: 1.25 },
  bangkok: { rentMult: 1.38, homePriceMult: 1.32, livingMult: 1.24, foodMult: 1.2 },
  // Indonesia
  bali: { rentMult: 1.0, homePriceMult: 1.0, livingMult: 1.0, foodMult: 1.0 },
  // China (anchored to Chengdu; covers Tier-1, New Tier-1, provincial capitals, HK & Taipei!)
  shanghai: {
    rentMult: 2.15,
    homePriceMult: 2.75,
    livingMult: 1.35,
    foodMult: 1.48,
    transportMult: 1.18,
    healthMult: 1.2,
    propertyTaxPct: 0.0,
    propertyTaxNote: '上海首套自住免房产税（非首套超标面积约 0.4%）',
  },
  beijing: {
    rentMult: 2.05,
    homePriceMult: 2.65,
    livingMult: 1.32,
    foodMult: 1.4,
    transportMult: 1.15,
    healthMult: 1.15,
    propertyTaxPct: 0.0,
    propertyTaxNote: '北京普通自住房目前免征年度房产税',
  },
  shenzhen: {
    rentMult: 1.92,
    homePriceMult: 2.45,
    livingMult: 1.28,
    foodMult: 1.38,
    transportMult: 1.12,
    healthMult: 1.15,
    propertyTaxPct: 0.0,
    propertyTaxNote: '深圳普通自住房目前免征年度房产税',
  },
  hk: {
    rentMult: 5.5,
    homePriceMult: 4.5,
    livingMult: 2.35,
    foodMult: 2.95,
    transportMult: 1.8,
    healthOverride: { x1: 260, x2: 480, x35: 900, x7: 1_750 },
    propertyTaxPct: 0.22,
    propertyTaxNote: '香港自住房差饷 + 地租合计有效率约 0.20%–0.25%/年（且无资本利得税）',
  },
  taipei: {
    rentMult: 1.95,
    homePriceMult: 2.45,
    livingMult: 1.48,
    foodMult: 1.75,
    transportMult: 1.2,
    healthOverride: { x1: 110, x2: 195, x35: 380, x7: 780 },
    propertyTaxPct: 0.18,
    propertyTaxNote: '台北自用住宅房屋税 + 地价税有效税率极低（约 0.15%–0.22%/年）',
  },
  hangzhou: { rentMult: 1.38, homePriceMult: 1.65, livingMult: 1.14, foodMult: 1.15, healthMult: 1.05 },
  chengdu: { rentMult: 1.0, homePriceMult: 1.0, livingMult: 1.0, foodMult: 1.0, healthMult: 1.0 },
  kunming: { rentMult: 0.72, homePriceMult: 0.75, livingMult: 0.85, foodMult: 0.85, healthMult: 0.95 },
  xiamen: { rentMult: 1.12, homePriceMult: 1.5, livingMult: 1.06, foodMult: 1.08, healthMult: 1.02 },
  sanya: { rentMult: 1.04, homePriceMult: 1.08, livingMult: 1.0, foodMult: 1.05, healthMult: 1.0 },
  dali: { rentMult: 0.74, homePriceMult: 0.74, livingMult: 0.82, foodMult: 0.82, healthMult: 0.95 },
  zhengzhou: { rentMult: 0.68, homePriceMult: 0.72, livingMult: 0.84, foodMult: 0.82, healthMult: 0.95 },
  nanchang: { rentMult: 0.62, homePriceMult: 0.66, livingMult: 0.82, foodMult: 0.8, healthMult: 0.92 },
  // Malaysia
  kl: { rentMult: 1.12, homePriceMult: 1.12, livingMult: 1.08, foodMult: 1.1 },
  penang: { rentMult: 0.86, homePriceMult: 0.84, livingMult: 0.88, foodMult: 0.86, propertyTaxPct: 0.12 },
  // Japan (anchored to Tokyo)
  tokyo: { rentMult: 1.0, homePriceMult: 1.0, livingMult: 1.0, foodMult: 1.0, healthMult: 1.0 },
  osaka: { rentMult: 0.72, homePriceMult: 0.7, livingMult: 0.88, foodMult: 0.88, healthMult: 0.96 },
  kyoto: { rentMult: 0.74, homePriceMult: 0.74, livingMult: 0.86, foodMult: 0.88, healthMult: 0.95 },
  okinawa: { rentMult: 0.65, homePriceMult: 0.62, livingMult: 0.8, foodMult: 0.82, healthMult: 0.92 },
  // Singapore
  singapore: { rentMult: 1.0, homePriceMult: 1.0, livingMult: 1.0, foodMult: 1.0 },
  // USA (anchored to coastal US metro; NYC/SF/Honolulu reflect real groceries + 8.875% tax + 20% tips!)
  sf: {
    rentMult: 1.25,
    homePriceMult: 1.26,
    livingMult: 1.08,
    foodMult: 1.2,
    healthMult: 1.05,
    propertyTaxPct: 1.18,
    propertyTaxNote: '加州 Prop 13 锁定购入价税基（约 1.15%–1.22%，年涨幅上限 2%）',
  },
  la: {
    rentMult: 0.98,
    homePriceMult: 1.08,
    livingMult: 1.04,
    foodMult: 1.08,
    healthMult: 1.02,
    propertyTaxPct: 1.18,
    propertyTaxNote: '洛杉矶适用加州 Prop 13 税制（购入价约 1.18%，年涨幅封顶 2%）',
  },
  seattle: {
    rentMult: 0.88,
    homePriceMult: 0.94,
    livingMult: 1.02,
    foodMult: 1.08,
    healthMult: 1.0,
    propertyTaxPct: 1.02,
    propertyTaxNote: '华盛顿州 King County 约 1.02% 房产税，享 0% 州个人所得税',
  },
  nyc: {
    rentMult: 1.28,
    homePriceMult: 1.2,
    livingMult: 1.1,
    foodMult: 1.25, // Manhattan groceries + 8.875% tax + 20% restaurant tips!
    transportMult: 0.52, // NYC subway + walking replaces car ownership at 1x–2x!
    healthMult: 1.08,
    propertyTaxPct: 1.15,
    propertyTaxNote: '纽约市 Condo/Co-op 有效税率约 1.0%–1.3%（周边郊区可达 2%）',
  },
  austin: {
    rentMult: 0.68,
    homePriceMult: 0.68,
    livingMult: 0.92,
    foodMult: 0.9,
    healthMult: 0.95,
    propertyTaxPct: 1.88,
    propertyTaxNote: '德州享 0% 州个人所得税，但奥斯汀房产税率较高（约 1.8%–2.0%/年）',
  },
  houston: {
    rentMult: 0.56,
    homePriceMult: 0.54,
    livingMult: 0.86,
    foodMult: 0.82, // Bellaire Chinatown & H-Mart/99 Ranch super affordable & authentic dining!
    healthMult: 0.94, // World-class Texas Medical Center right in town
    propertyTaxPct: 2.15,
    propertyTaxNote: '德州享 0% 州个人所得税，休斯顿/糖城房产税约 2.0%–2.3%/年（含社区维护）',
  },
  honolulu: {
    rentMult: 0.92,
    homePriceMult: 0.98,
    livingMult: 1.08,
    foodMult: 1.28, // Island shipping pushes groceries & dining +25–30% over mainland!
    healthMult: 0.96,
    propertyTaxPct: 0.35,
    propertyTaxNote: '夏威夷自住房房产税全美最低之一（仅约 0.35%/年！）',
  },
  // Canada
  vancouver: { rentMult: 1.0, homePriceMult: 1.0, livingMult: 1.0, foodMult: 1.03 },
  toronto: {
    rentMult: 0.94,
    homePriceMult: 0.92,
    livingMult: 0.98,
    foodMult: 0.98,
    healthMult: 1.0,
    propertyTaxPct: 0.68,
    propertyTaxNote: '多伦多市政房产税约 0.65%–0.72%/年，安省 OHIP 全民免费基础医疗',
  },
  // Australia
  sydney: { rentMult: 1.1, homePriceMult: 1.1, livingMult: 1.05, foodMult: 1.08 },
  melbourne: { rentMult: 0.88, homePriceMult: 0.86, livingMult: 0.95, foodMult: 0.96, propertyTaxPct: 0.22 },
  // Europe (Lisbon/Barcelona/Athens + London + Zurich!)
  lisbon: {
    rentMult: 0.95,
    homePriceMult: 0.94,
    livingMult: 0.92,
    foodMult: 0.96,
    healthMult: 0.95,
    propertyTaxPct: 0.32,
    propertyTaxNote: '葡萄牙 IMI 市政房产税约 0.30%–0.45%/年（高价豪宅另含 AIMI）',
  },
  barcelona: {
    rentMult: 1.1,
    homePriceMult: 1.1,
    livingMult: 1.05,
    foodMult: 1.05,
    healthMult: 1.0,
    propertyTaxPct: 0.4,
    propertyTaxNote: '西班牙巴塞罗那 IBI 市政房产税约 0.35%–0.45%/年',
  },
  athens: {
    rentMult: 0.56,
    homePriceMult: 0.62,
    livingMult: 0.76,
    foodMult: 0.8,
    healthMult: 0.88,
    propertyTaxPct: 0.25,
    propertyTaxNote: '希腊年度房产税 ENFIA 温和（约 0.20%–0.30%/年）',
  },
  london: {
    rentMult: 2.15,
    homePriceMult: 2.1,
    livingMult: 1.72,
    foodMult: 1.65, // Competitive UK groceries + pricey central London dining/12.5% service charge
    healthOverride: { x1: 160, x2: 340, x35: 720, x7: 1_550 },
    propertyTaxPct: 0.3,
    propertyTaxNote: '英国无美式按市值高房产税，仅缴市政税 Council Tax（折算约 0.25%–0.35%）',
  },
  zurich: {
    rentMult: 2.15,
    homePriceMult: 3.0,
    livingMult: 2.0,
    foodMult: 2.4, // World #1 priciest dining & groceries (CHF 110–140 casual dinner for 2!)
    healthOverride: { x1: 860, x2: 1_220, x35: 1_880, x7: 2_950 }, // Rigid Swiss mandatory KVG!
    propertyTaxPct: 0.25,
    propertyTaxNote: '苏黎世无高额房产税（综合地税/维护折算约 0.20%–0.35%）',
  },
  // UAE
  dubai: { rentMult: 1.0, homePriceMult: 1.0, livingMult: 1.0, foodMult: 1.0 },
}

export function getCityBaseAnnualUsd(countryId: string, cityId: string): number {
  const plan = buildMonthlyBudgetPlan({
    countryId,
    cityId,
    tierId: 'x1',
    housingMode: 'rent',
  })
  return Math.round(plan.annualUsd / 500) * 500
}

export function getDefaultPropertyTaxPct(countryId: string, cityId: string): number {
  const mod = CITY_MODIFIERS[cityId]
  if (mod && typeof mod.propertyTaxPct === 'number') return mod.propertyTaxPct
  return COUNTRY_ECONOMICS[countryId]?.defaultPropertyTaxPct ?? 0.35
}

interface CityLocalHints {
  housing: Record<LifestyleTierId, string>
  buyHousing: Record<LifestyleTierId, string>
  transport: Record<LifestyleTierId, string>
  healthcare: Record<LifestyleTierId, string>
}

const CITY_LOCAL_HINTS: Record<string, CityLocalHints> = {
  chiangmai: {
    housing: {
      x1: '古城/宁曼路旁精装泳池一居（含物业水电）',
      x2: '杭东/宁曼高品质两居或带院联排别墅',
      x35: '素贴山麓独栋泳池别墅 + 每周定期保洁',
      x7: '兰纳风格私家大庄园 + 全职管家与园艺维护',
    },
    buyHousing: {
      x1: '购置宁曼/古城泳池精装一居永久产权公寓',
      x2: '购置杭东/湄林品质两居或联排花园房',
      x35: '购置素贴山麓带泳池独栋别墅（含日常维护）',
      x7: '购置兰纳私家大庄园（含管家园艺维护）',
    },
    transport: {
      x1: '小摩托/双条车 + 偶尔 Grab 打车',
      x2: 'Grab 随时打车 + 自购日系代步家用车',
      x35: '中高端 SUV 自驾 + 泰国周边随时飞',
      x7: '豪华专车配司机 + 商务舱东南亚随心飞',
    },
    healthcare: {
      x1: '泰国本地私立基础医疗险 + 兰纳医院常规门诊',
      x2: '中端国际医保 + 曼谷医院年度全面体检',
      x35: '亚洲高端私立直付险 + 牙科与抗衰康养',
      x7: '全球高端医疗绿通 + 康民医院 VIP 私人医生',
    },
  },
  phuket: {
    housing: {
      x1: '卡塔/拉威近海带泳池精装一居公寓',
      x2: '邦涛海滩两居海景公寓 + 健身房泳池',
      x35: '苏林/卡马拉山海独栋泳池别墅 + 家政',
      x7: '悬崖一线无边泳池庄园 + 全套管家维护',
    },
    buyHousing: {
      x1: '购置拉威/卡塔泳池度假公寓（永久产权）',
      x2: '购置邦涛海景两居精装公寓',
      x35: '购置卡马拉山海独栋泳池别墅',
      x7: '购置悬崖一线海景无边泳池庄园',
    },
    transport: {
      x1: '踏板摩托环岛 + 机场大巴/网约车',
      x2: '租/养舒适日系 SUV 环岛自驾',
      x35: '豪华 SUV + 跳岛快艇与亚洲短途商务舱',
      x7: '豪车专职司机 + 私人游艇包船出海自由',
    },
    healthcare: {
      x1: '泰国基础商业险 + 普吉国际医院常规保障',
      x2: '中端国际医保 + 年度体检与应急医疗储备',
      x35: '亚太高端私立医院直付险 + 全面牙科理疗',
      x7: '全球顶级直付医保 + 曼谷/新加坡私人医疗绿通',
    },
  },
  bangkok: {
    housing: {
      x1: 'BTS 沿线高层泳池一居（On Nut/Phra Khanong）',
      x2: '通罗/阿索克核心区高层精装两居室',
      x35: '素坤逸/湄南河顶层景观大平层 + 保洁',
      x7: '昭披耶河畔顶豪大宅/酒店式服务公馆全包',
    },
    buyHousing: {
      x1: '购置 BTS 沿线高层永久产权泳池公寓',
      x2: '购置通罗/阿索克核心区两居室',
      x35: '购置素坤逸/湄南河景观大平层',
      x7: '购置湄南河一线顶豪大平层',
    },
    transport: {
      x1: 'BTS 轻轨 + MRT 地铁 + 偶尔打车',
      x2: '轻轨 + Grab 自由打车 + 周末自驾海边',
      x35: '德系豪华家用车 + 机场 VIP 通道',
      x7: '埃尔法专车配司机 + 全球商务舱常客',
    },
    healthcare: {
      x1: '本地优质商业险 + 私立门诊安心看病',
      x2: '中端亚洲直付险 + 三美泰医院年度体检',
      x35: '康民医院国际高端直付险 + 专科防衰',
      x7: '全球无限额顶级医保 + 康民 VIP 全科私医',
    },
  },
  bali: {
    housing: {
      x1: '苍古/乌布稻田旁精装泳池小独栋（含园艺保洁）',
      x2: '乌布/水明漾现代两卧私家泳池别墅 + 保姆',
      x35: '乌鲁瓦图/水明漾山海景观独栋大别墅 + 管家',
      x7: '乌鲁瓦图悬崖一线无边泳池大庄园 + 全套私佣团队',
    },
    buyHousing: {
      x1: '购置乌布/苍古长租权精装小泳池屋',
      x2: '购置水明漾/乌布现代两卧泳池别墅',
      x35: '购置乌鲁瓦图山海景观独栋别墅',
      x7: '购置悬崖一线无边泳池庄园',
    },
    transport: {
      x1: '踏板摩托穿行稻田 + Gojek/Grab 极低价打车',
      x2: '专属包车司机随叫随到 + 随时跳岛快艇',
      x35: '豪华 MPV 配专职司机 + 东南亚/澳新商务舱',
      x7: '顶级专车车队 + 私人游艇出海与全球头等舱',
    },
    healthcare: {
      x1: '印尼国际基础医疗险 + BIMC 国际诊所常规保障',
      x2: '亚太医疗直付险（含新加坡/曼谷紧急转诊）',
      x35: '高端国际私立直付险 + 随时飞新加坡全面体检',
      x7: '全球顶级私医绿通 + 新加坡名院 VIP 医疗护航',
    },
  },
  dali: {
    housing: {
      x1: '古城周边/下关阳光精装一居（含宽带物业）',
      x2: '才村/海西带露台舒适两居或小院整租',
      x35: '苍山半山/洱海景观独栋白族庭院 + 定期保洁',
      x7: '双廊一线亲水揽景私家院落 + 管家维护',
    },
    buyHousing: {
      x1: '全款购置下关/满江阳光精装一至两居',
      x2: '全款购置海东/古城周边品质大两居',
      x35: '全款购置半山苍山洱海景观院落',
      x7: '全款购置一线亲水览景私家宅院',
    },
    transport: {
      x1: '电驴环洱海 + 公交/网约车日常出行',
      x2: '新能源家用 SUV 滇西自由自驾',
      x35: '高端舒适新能源 SUV + 国内多城候鸟直飞',
      x7: '豪华旗舰座驾 + 国内头等舱四季迁徙',
    },
    healthcare: {
      x1: '居民医保 + 百万医疗险（中国看病个人负担极轻）',
      x2: '医保 + 中端商保 + 昆明三甲年度精检',
      x35: '高端医疗特需直付险 + 一线三甲远程绿通',
      x7: '全球顶级私立医疗险 + 京沪三甲专家私诊',
    },
  },
  chengdu: {
    housing: {
      x1: '二三环地铁口温馨电梯一居（含水电物业）',
      x2: '高新/锦江品质小区阳光大两居',
      x35: '金融城/麓湖生态景观大平层 + 钟点家政',
      x7: '麓湖/浣花溪独栋湖景豪宅 + 全职住家阿姨',
    },
    buyHousing: {
      x1: '全款购置二三环地铁旁温馨小两居',
      x2: '全款购置高新/锦江改善三居室',
      x35: '全款购置金融城/麓湖景观大平层',
      x7: '全款购置麓湖/浣花溪独栋湖景豪宅',
    },
    transport: {
      x1: '地铁全网通达 + 共享单车/网约车',
      x2: '新能源家用车养护 + 周末川西高铁自驾',
      x35: '豪华家用 SUV + 国内随时高铁商务座/直飞',
      x7: '行政旗舰豪车配司机 + 国内外商务舱自由',
    },
    healthcare: {
      x1: '居民医保 + 百万医疗险（日常门诊开销极低）',
      x2: '中端商保 + 华西医院特需/年度深度体检',
      x35: '高端医疗直付险（含华西国际部/私立医院）',
      x7: '全球高端私立医疗 + 专家全周期健康管理',
    },
  },
  sanya: {
    housing: {
      x1: '市区/大东海近海精装一居（含物业空调电费）',
      x2: '三亚湾/清水湾高楼层看海两居室',
      x35: '海棠湾/亚龙湾一线海景大平层或独栋小墅',
      x7: '半山半岛/海棠湾顶豪海景庄园 + 管家全包',
    },
    buyHousing: {
      x1: '全款购置市区/清水湾精装度假两居',
      x2: '全款购置三亚湾高楼层看海品质两居',
      x35: '全款购置海棠湾一线海景大平层',
      x7: '全款购置亚龙湾/半山半岛顶豪海景庄园',
    },
    transport: {
      x1: '电驴吹海风 + 公交/网约车代步',
      x2: '舒适新能源车环岛自驾游',
      x35: '豪华敞篷/SUV + 随时直飞内地与东南亚',
      x7: '豪车专车接送 + 游艇会籍与头等舱出行',
    },
    healthcare: {
      x1: '异地医保备案 + 百万医疗险（花销低且省心）',
      x2: '中端商保 + 301 海南医院年度全面体检',
      x35: '高端医疗直付险 + 博鳌乐城特许国际医疗',
      x7: '全球顶级医疗绿通 + 博鳌私人抗衰康养',
    },
  },
  shanghai: {
    housing: {
      x1: '中外环地铁旁精致一居室（含水电网物业）',
      x2: '内中环品质小区阳光两居（含基本家政）',
      x35: '静安/徐汇/前滩核心区景观大平层 + 保洁',
      x7: '陆家嘴江景顶豪/法租界洋房 + 全职管家保洁',
    },
    buyHousing: {
      x1: '全款购置中外环地铁次新一至两居',
      x2: '全款购置内中环品质小区大两居',
      x35: '全款购置徐汇/前滩/静安核心景观大平层',
      x7: '全款购置陆家嘴江景顶豪或法租界老洋房',
    },
    transport: {
      x1: '地铁全城覆盖 + 偶尔网约车代步',
      x2: '绿牌新能源车养护 + 地铁打车无压力',
      x35: '高端豪华电车/SUV + 高铁一等座/商务舱',
      x7: '旗舰豪车配专职司机 + 全球头等/商务舱',
    },
    healthcare: {
      x1: '医保 + 沪惠保 + 百万医疗险（三甲性价比极高）',
      x2: '中端医疗险 + 瑞金/华山特需门诊与年度体检',
      x35: '高端国际医疗直付险（和睦家/三甲国际部）',
      x7: '全球顶级私医绿通 + 全家定制长寿抗衰管理',
    },
  },
  kl: {
    housing: {
      x1: '轻轨沿线高空泳池精装一居（含物业冷气）',
      x2: '满家乐/KLCC 高层景观大两居（华人社区便利）',
      x35: 'KLCC 双子塔景观大平层/独栋洋房 + 钟点家政',
      x7: '白沙罗高原/KLCC 顶层复式豪宅 + 住家管家',
    },
    buyHousing: {
      x1: '全款购置轻轨旁永久产权高空泳池公寓',
      x2: '全款购置满家乐/KLCC 景观大两居',
      x35: '全款购置 KLCC 双子塔景观大平层或洋房',
      x7: '全款购置白沙罗高原/KLCC 顶层复式豪宅',
    },
    transport: {
      x1: 'MRT 地铁 + 极低价 Grab 随时打车',
      x2: '自养日系家用车（油价极低）+ Grab 自由',
      x35: '德系豪华家用 SUV + 东南亚短途商务舱',
      x7: '旗舰 MPV 专职司机 + 全球商务舱常飞',
    },
    healthcare: {
      x1: '马来西亚高性价比医疗险 + 私立门诊安心看',
      x2: '中高端国际险 + 太子阁医院中文年度精检',
      x35: '亚太高端私立医院直付险 + 全面齿科康养',
      x7: '全球顶级无限额直付险 + 新马名医 VIP 团队',
    },
  },
  penang: {
    housing: {
      x1: '丹绒道光/乔治市近海泳池精装两居室',
      x2: '葛尼道（Gurney）高楼层海景大三居',
      x35: '丹绒武雅一线海景大平层或独栋海滨墅',
      x7: '槟城海景顶层豪宅/历史洋楼庄园 + 管家',
    },
    buyHousing: {
      x1: '全款购置丹绒道光泳池海景两居',
      x2: '全款购置葛尼道一线海景大三居',
      x35: '全款购置丹绒武雅一线海景大平层',
      x7: '全款购置槟城顶层海景豪宅或南洋洋楼',
    },
    transport: {
      x1: '步行逛吃老城 + 超便宜 Grab 打车',
      x2: '日系家用车轻松环岛 + 油费极低',
      x35: '豪华家用 SUV + 随时直飞新马泰度假',
      x7: '豪华专车司机 + 私人出海与头等舱环球游',
    },
    healthcare: {
      x1: '大马本地商保 + 槟安/鹰阁医院全中文看诊',
      x2: '中端国际医保 + 年度深度体检与牙科护理',
      x35: '高端直付医疗险 + 新马双城顶级私立医疗',
      x7: '全球顶级私医绿通 + 全周期长寿健康管理',
    },
  },
  tokyo: {
    housing: {
      x1: '山手线外电车沿线 1LDK 公寓（含管理费水电）',
      x2: '目黑/世田谷/中野品质 2LDK 阳光公寓',
      x35: '港区/代官山/惠比寿高层塔楼景观大两居',
      x7: '麻布/六本木顶层全景塔楼豪宅 + 礼宾家政',
    },
    buyHousing: {
      x1: '全款购置山手线外地铁口 1LDK 永久产权公寓',
      x2: '全款购置目黑/世田谷 2LDK 品质公寓',
      x35: '全款购置港区/代官山高层景观塔楼',
      x7: '全款购置麻布/六本木全景顶豪公寓',
    },
    transport: {
      x1: 'JR/地铁全网西瓜卡 + 步行极度便利',
      x2: '轨道交通 + 随时打车 + 新干线国内慢游',
      x35: '打车自由 + 进口家用车/高端租车 + 商务舱',
      x7: '雷克萨斯/迈巴赫专车司机 + 全球头等舱',
    },
    healthcare: {
      x1: '日本国民健康保险（自付30%+高额疗养封顶）',
      x2: '国民健保 + 私立补充险 + 日式精密体检',
      x35: '高端国际直付医保 + 圣路加/庆应 VIP 精密筛查',
      x7: '全球顶级医疗 + 日本权威专家抗衰长寿管理',
    },
  },
  kyoto: {
    housing: {
      x1: '鸭川/地铁沿线雅致 1LDK 公寓（含水电网络）',
      x2: '左京区/御所周边翻新町屋或品质两居',
      x35: '岚山/东山庭院独栋和风宅邸 + 定期园艺保洁',
      x7: '南禅寺/哲学之道稀缺私家枯山水庄园',
    },
    buyHousing: {
      x1: '全款购置鸭川沿线雅致 1LDK 公寓',
      x2: '全款购置左京区翻新町屋或品质两居',
      x35: '全款购置岚山/东山庭院和风一户建',
      x7: '全款购置南禅寺稀缺私家枯山水庄园',
    },
    transport: {
      x1: '自行车慢骑鸭川 + 地铁公交全覆盖',
      x2: '公交电车 + 打车自由 + 关西新干线出游',
      x35: '精致进口家用车 + 日本全境温泉自驾',
      x7: '豪华专车司机 + 关西机场 VIP 全球飞',
    },
    healthcare: {
      x1: '日本国民健康保险 + 社区诊所安心兜底',
      x2: '国民健保 + 商业补充险 + 年度日式精检',
      x35: '高端直付医疗险 + 京都大学医院级别精查',
      x7: '全球顶级私立医疗 + 专属健康管家团队',
    },
  },
  okinawa: {
    housing: {
      x1: '那霸/北谷町近海现代 1LDK 阳台公寓',
      x2: '北谷/恩纳村一线海景大两居室',
      x35: '恩纳村/古宇利海景独栋度假别墅 + 维护',
      x7: '琉球碧海悬崖私家海景庄园 + 私人泳池管家',
    },
    buyHousing: {
      x1: '全款购置那霸/北谷现代近海公寓',
      x2: '全款购置北谷/恩纳村海景大两居',
      x35: '全款购置恩纳村一线海景独栋别墅',
      x7: '全款购置悬崖碧海私家海景庄园',
    },
    transport: {
      x1: '经济省油轻自动车（K-Car）轻松环岛',
      x2: '舒适日系 SUV 环岛自驾 + 跳岛渡轮',
      x35: '豪华 SUV + 东京/台北/香港高频短途飞',
      x7: '旗舰豪车 + 私人游艇出海与商务舱自由',
    },
    healthcare: {
      x1: '日本国民健康保险 + 基础应急医疗储备',
      x2: '国民健保 + 补充医疗险 + 年度全面体检',
      x35: '国际高端医疗直付险 + 随时飞东京精密体检',
      x7: '全球顶级私医绿通 + 东京/海外名院直约',
    },
  },
  singapore: {
    housing: {
      x1: '地铁沿线整租精装公寓一居（或宽敞组屋整套）',
      x2: '市区边缘泳池公寓（Condo）品质两居室',
      x35: '东海岸/乌节路/武吉知马高端大三居 + 女佣',
      x7: '圣淘沙升涛湾水岸别墅/乌节路顶豪 + 管家团队',
    },
    buyHousing: {
      x1: '购置地铁沿线精品 Condo 一居室（物业设施齐）',
      x2: '购置市区边缘高品质泳池 Condo 两居',
      x35: '购置东海岸/武吉知马高端大三居公寓',
      x7: '购置圣淘沙升涛湾水岸豪宅或乌节路顶豪',
    },
    transport: {
      x1: '世界顶级 MRT 地铁公交网 + 偶尔 Grab',
      x2: 'MRT + Grab 随时打车（省下高昂拥车证）',
      x35: '含 COE 拥车证豪华家用车 + 樟宜高频商务飞',
      x7: '高端旗舰座驾配司机 + 樟宜 VIP 全球头等舱',
    },
    healthcare: {
      x1: '本地综合健保（Integrated Shield）+ 私立附加险',
      x2: '中高端私立医院险（伊丽莎白/鹰阁）+ 年度体检',
      x35: '亚洲顶级私立医院 0 自付直付险 + 齿科精护',
      x7: '全球无限额顶级医保 + 新加坡顶尖私医团队',
    },
  },
  sf: {
    housing: {
      x1: '东湾/南湾舒适一居公寓（含水电网物业）',
      x2: '半岛/马林县品质两居或联排 Townhouse',
      x35: '硅谷好区/马林海景独栋 House + 园丁保洁',
      x7: '太平洋高地/阿瑟顿豪宅庄园 + 全职管家团队',
    },
    buyHousing: {
      x1: '全款购置东湾/南湾舒适 Condo 公寓',
      x2: '全款购置半岛/硅谷品质 Townhouse',
      x35: '全款购置硅谷好区/马林海景独栋 House',
      x7: '全款购置阿瑟顿/太平洋高地顶豪庄园',
    },
    transport: {
      x1: '可靠混动家用车（含保险油费保养）',
      x2: '特斯拉/豪华中级 SUV + 偶尔 Uber 接送机',
      x35: '双豪华座驾养护 + 全美与跨洋商务舱',
      x7: '顶级豪车车库 + 私人包机拼机与全球头等舱',
    },
    healthcare: {
      x1: '美国 ACA 银级医保刚性保费 + 自付额储备（不随消费线性降）',
      x2: 'PPO 优质商业医保（覆盖 Stanford/UCSF 网络）',
      x35: '顶级低自付 PPO 全家医保 + 牙科眼科与精检',
      x7: '礼宾私人医生（Concierge MD）+ 全球顶配医保',
    },
  },
  seattle: {
    housing: {
      x1: '贝尔维尤/西雅图轻轨沿线舒适一居公寓（含水电网）',
      x2: '柯克兰/东区湖畔品质两居或联排 Townhouse',
      x35: '贝尔维尤/默瑟岛山湖景观独栋 House + 园艺保洁',
      x7: '麦地那/华盛顿湖一线私家码头豪宅 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置东区/轻轨沿线现代 Condo',
      x2: '全款购置柯克兰/贝尔维尤联排 Townhouse',
      x35: '全款购置贝尔维尤/默瑟岛山湖独栋 House',
      x7: '全款购置麦地那/华盛顿湖一线私家码头豪宅',
    },
    transport: {
      x1: 'Link 轻轨 + 经济省油四驱家用车（雨季稳妥）',
      x2: '特斯拉/豪华四驱 SUV（周末雷尼尔雪山自驾）',
      x35: '双豪华四驱座驾 + 北美及跨洋直飞商务舱',
      x7: '旗舰豪车车库 + 私人帆船游艇与全球头等舱',
    },
    healthcare: {
      x1: '华州 ACA 商业医保刚性保费 + 自付额储备（0州税）',
      x2: '优质 PPO 医保（覆盖华大医学中心/瑞典医院）',
      x35: '顶级低自付 PPO 全家医保 + 牙科眼科深度精检',
      x7: '西雅图顶级礼宾私人医生 + 全球医疗无限绿通',
    },
  },
  nyc: {
    housing: {
      x1: '布鲁克林/皇后区/长岛市地铁口一居电梯公寓',
      x2: '曼哈顿中城/上西区 Doorman 品质一至两居',
      x35: '中央公园/翠贝卡全景高层大平层 + 定期家政',
      x7: '亿万富豪大道/上东区顶层豪宅 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置长岛市/布鲁克林地铁口一居 Condo',
      x2: '全款购置曼哈顿 Doorman 品质公寓',
      x35: '全款购置中央公园/翠贝卡高层景观大平层',
      x7: '全款购置曼哈顿核心区顶层豪宅',
    },
    transport: {
      x1: '纽约地铁月票 + 步行 + 偶尔网约车',
      x2: '地铁 + Uber 自由打车 + 周末租车去哈德逊谷',
      x35: 'Uber Black 常客 + 东海岸周末度假商务舱',
      x7: '全职私人司机豪车 + 汉普顿直升机/全球头等舱',
    },
    healthcare: {
      x1: '纽约 ACA 医保刚性保费 + 门诊自付额应急金',
      x2: '优质 PPO 医保（覆盖康奈尔/纽约长老会医院）',
      x35: '顶级 0 障碍 PPO 医保 + 曼哈顿私立精检牙科',
      x7: '曼哈顿顶级礼宾私人医生 + 全球医疗无限绿通',
    },
  },
  honolulu: {
    housing: {
      x1: '檀香山/阿拉莫阿纳近海舒适一居公寓',
      x2: '威基基/凯鲁瓦海景高层两居（带泳池车位）',
      x35: '卡哈拉/钻石山海景独栋花园洋房 + 园艺保洁',
      x7: '卡哈拉一线私家海滩庄园 + 全套管家维护',
    },
    buyHousing: {
      x1: '全款购置阿拉莫阿纳/檀香山 Fee Simple 一居',
      x2: '全款购置威基基/凯鲁瓦海景高层两居',
      x35: '全款购置钻石山/卡哈拉海景独栋洋房',
      x7: '全款购置卡哈拉一线私家海滩庄园',
    },
    transport: {
      x1: '经济省油家用车环欧胡岛自驾',
      x2: '舒适敞篷/SUV + 随时跳岛飞茂宜/大岛',
      x35: '豪华 SUV + 美西/日本商务舱往返自由',
      x7: '豪车专车 + 私人帆船游艇与跨洋头等舱',
    },
    healthcare: {
      x1: '夏威夷优质医保刚性保费 + 皇后医疗中心保障',
      x2: '全美联网 PPO 医保 + 年度全面深度体检',
      x35: '顶级全美直付 PPO 医保 + 飞加州名院无忧',
      x7: '私人礼宾医疗团队 + 全球顶级健康管理',
    },
  },
  vancouver: {
    housing: {
      x1: '本拿比/列治文天车沿线现代一居公寓',
      x2: '温哥华市中心/基斯兰奴海景品质两居室',
      x35: '温西/西温山海景观独栋 House + 园丁保洁',
      x7: '西温一线无敌海景顶豪庄园 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置本拿比/列治文天车现代一居公寓',
      x2: '全款购置温哥华/基斯兰奴海景两居',
      x35: '全款购置温西/西温山海独栋 House',
      x7: '全款购置西温一线无敌海景庄园',
    },
    transport: {
      x1: 'SkyTrain 天车公交 + 经济混动代步车',
      x2: '四驱新能源/豪华 SUV（冬季滑雪极稳）',
      x35: '高端四驱 SUV + 北美/亚太商务舱往返',
      x7: '顶级豪车座驾 + 惠斯勒直升机/全球头等舱',
    },
    healthcare: {
      x1: 'BC 省全民免费医疗 MSP + 牙科配镜补充险',
      x2: '全民医疗 + 强化商业险 + 私立快速体检',
      x35: '加美双国高端私立直付医保（免排队精查）',
      x7: '北美顶级礼宾私医 + 全球直约专家健康管理',
    },
  },
  sydney: {
    housing: {
      x1: '内西/北区轨道沿线阳光一居现代公寓',
      x2: '北悉尼/邦迪周边高品质海风两居室',
      x35: '莫斯曼/玫瑰湾海港景观洋房 + 定期家政',
      x7: '派珀角/沃克吕兹悉尼港一线私家码头豪宅',
    },
    buyHousing: {
      x1: '全款购置内西/北区轨交现代一居公寓',
      x2: '全款购置北悉尼/邦迪品质海风两居',
      x35: '全款购置莫斯曼/玫瑰湾海港洋房',
      x7: '全款购置悉尼港一线私家码头豪宅',
    },
    transport: {
      x1: 'Opal 卡渡轮轻轨火车 + 日系紧凑家用车',
      x2: '舒适新能源/SUV 沿海公路自驾',
      x35: '豪华 SUV + 澳新与亚洲商务舱随心飞',
      x7: '旗舰豪车专车 + 悉尼港私家游艇与头等舱',
    },
    healthcare: {
      x1: '澳洲 Medicare 全民医保 + 基础私立住院险',
      x2: '金级私立医院险 + 牙科理疗全面覆盖',
      x35: '澳新及国际高端私立直付险 + 深度防衰体检',
      x7: '全球顶级私立医疗 + 专属抗衰长寿私医团队',
    },
  },
  melbourne: {
    housing: {
      x1: '电车沿线文艺社区阳光一居公寓（含物业水电）',
      x2: '南亚拉/圣基尔达品质两居或联排花园房',
      x35: '图拉克/布莱顿林荫洋房或河景大平层 + 保洁',
      x7: '图拉克顶级花园庄园豪宅 + 全职园艺管家',
    },
    buyHousing: {
      x1: '全款购置电车沿线现代一居公寓',
      x2: '全款购置南亚拉/圣基尔达联排花园房',
      x35: '全款购置布莱顿/图拉克林荫花园洋房',
      x7: '全款购置图拉克顶级花园庄园豪宅',
    },
    transport: {
      x1: '免费城中电车 + Myki 卡火车 + 省油代步车',
      x2: '舒适家用 SUV（大洋路/亚拉河谷随时自驾）',
      x35: '豪华 SUV + 澳新及国际商务舱高频出游',
      x7: '旗舰专车司机 + 全球头等舱与酒庄包机',
    },
    healthcare: {
      x1: '澳洲 Medicare 全民医保 + 基础私立补充险',
      x2: '金级私立医保 + 牙科眼科与年度深度精检',
      x35: '国际高端私立直付险 + 墨尔本名院专家直约',
      x7: '全球顶级私医团队 + 全周期长寿健康管理',
    },
  },
  lisbon: {
    housing: {
      x1: '地铁沿线阳光翻新老城一居（含水电网络）',
      x2: '希亚多/自由大道周边带阳台品质两居',
      x35: '卡斯凯什海景独栋花园洋房 + 定期家政',
      x7: '辛特拉/卡斯凯什一线大西洋庄园 + 管家维护',
    },
    buyHousing: {
      x1: '全款购置里斯本翻新阳光老城一居',
      x2: '全款购置希亚多/自由大道露台两居',
      x35: '全款购置卡斯凯什海景花园洋房',
      x7: '全款购置卡斯凯什一线大西洋庄园',
    },
    transport: {
      x1: '40欧全城通票（复古电车/地铁/渡轮）+ 步行',
      x2: '公共交通 + Bolt 自由打车 + 欧系紧凑车',
      x35: '欧系豪华家用车 + 欧洲全境短途商务舱',
      x7: '豪华专车司机 + 欧洲游艇度假与全球头等舱',
    },
    healthcare: {
      x1: '葡萄牙公立医疗 + 高性价比本地私立险',
      x2: 'CUF/Luz 私立医院全保 + 年度全面体检',
      x35: '泛欧高端国际直付医疗险 + 齿科理疗无忧',
      x7: '全球顶级医疗绿通 + 瑞士/欧盟顶尖私医直约',
    },
  },
  barcelona: {
    housing: {
      x1: '地铁沿线阳光翻新一居（含水电暖气物业）',
      x2: '扩展区（Eixample）高挑天花板露台两居',
      x35: '佩德拉尔贝斯/海滨一线顶层露台大平层 + 保洁',
      x7: '地中海山海观景顶豪庄园 + 私人泳池管家',
    },
    buyHousing: {
      x1: '全款购置地铁沿线翻新阳光一居',
      x2: '全款购置扩展区高挑天花板露台两居',
      x35: '全款购置海滨一线顶层露台大平层',
      x7: '全款购置地中海山海顶豪庄园',
    },
    transport: {
      x1: '全城地铁公交联票 + 阳光漫步高迪街区',
      x2: '地铁打车自由 + 高铁畅游西班牙与南法',
      x35: '豪华欧系座驾 + 地中海航线商务舱常客',
      x7: '旗舰专车配司机 + 巴利阿里群岛游艇出海',
    },
    healthcare: {
      x1: '西班牙高评分医疗 + 本地零自付私立险',
      x2: 'Sanitas/Adeslas 高端全保 + 私立名院直看',
      x35: '泛欧国际高端直付险 + 深度体检与齿科护理',
      x7: '全球顶级私医绿通 + 欧洲名医定制健康管理',
    },
  },
  zurich: {
    housing: {
      x1: '苏黎世郊区 S-Bahn 沿线精致一居（含暖气物业）',
      x2: '苏黎世湖畔/城区品质两居阳台公寓',
      x35: '黄金海岸（Gold Coast）湖景大平层或木屋 + 保洁',
      x7: '苏黎世湖一线私家湖岸庄园 + 全职管家维护',
    },
    buyHousing: {
      x1: '全款购置苏黎世郊区 S-Bahn 沿线精致公寓',
      x2: '全款购置苏黎世湖畔品质两居阳台公寓',
      x35: '全款购置黄金海岸湖景大平层或阿尔卑斯木屋',
      x7: '全款购置苏黎世湖一线私家湖岸庄园',
    },
    transport: {
      x1: '瑞士神级 SBB 全境半价卡/GA 轨道通票',
      x2: 'SBB 一等座全境通票 + 偶尔高端租车自驾',
      x35: '瑞士四驱豪华座驾 + 欧洲全境商务舱',
      x7: '旗舰专车司机 + 阿尔卑斯直升机与头等舱',
    },
    healthcare: {
      x1: '瑞士法定基础医保 KVG 刚性保费 + 门诊自付储备',
      x2: '基础医保 + 半私立医院附加险 + 牙科储备',
      x35: '瑞士全私立医院头等病房险 + 精密抗衰体检',
      x7: '瑞士全球顶配私人诊所 + 顶级长寿医疗管理',
    },
  },
  dubai: {
    housing: {
      x1: 'JVC/商务湾现代带泳池健身房精装一居',
      x2: '迪拜码头（Marina）/市中心高层海景两居',
      x35: '朱美拉棕榈岛海景大平层或社区独栋别墅 + 家政',
      x7: '棕榈岛一线私人沙滩豪宅/哈利法塔顶豪 + 管家',
    },
    buyHousing: {
      x1: '全款购置 JVC/商务湾永久产权泳池公寓',
      x2: '全款购置迪拜码头高层海景两居公寓',
      x35: '全款购置棕榈岛海景大平层或独栋别墅',
      x7: '全款购置棕榈岛私人沙滩顶豪庄园',
    },
    transport: {
      x1: '迪拜无人地铁 + 平价网约车 Careem/Uber',
      x2: '免税舒适家用 SUV（超低油价）+ 免费停车',
      x35: '豪华旗舰 SUV + 阿联酋航空高频商务舱',
      x7: '超跑/劳斯莱斯专车 + 游艇会籍与全球头等舱',
    },
    healthcare: {
      x1: '迪拜合规基础商业医保（刚性强制投保）',
      x2: '中高端阿联酋直付医保 + 国际医院年度精检',
      x35: '全球高端私立医院直付险（克利夫兰阿布扎比等）',
      x7: '全球无限额顶级医保 + 迪拜/欧瑞私人名医绿通',
    },
  },
  beijing: {
    housing: {
      x1: '四五环地铁口温馨一居室（含供暖水电物业）',
      x2: '朝阳/海淀品质社区阳光两居（含基本保洁）',
      x35: '国贸/三里屯/望京景观大平层 + 定期家政',
      x7: '二环四合院/朝阳公园顶豪大平层 + 管家',
    },
    buyHousing: {
      x1: '全款购置四五环地铁次新一至两居',
      x2: '全款购置朝阳/海淀品质小区大两居',
      x35: '全款购置核心区改善景观大平层',
      x7: '全款购置顶级大平层或二环修缮四合院',
    },
    transport: {
      x1: '地铁全城四通八达 + 偶尔网约车',
      x2: '新能源家用车养护 + 高铁周边游',
      x35: '豪华家用 SUV + 首都/大兴商务舱随心飞',
      x7: '行政旗舰专车司机 + 全球头等舱',
    },
    healthcare: {
      x1: '医保 + 京惠保 + 百万医疗险（协和等顶级资源）',
      x2: '中端商保 + 三甲特需门诊与年度深度体检',
      x35: '高端国际医疗直付险（和睦家/协和国际部）',
      x7: '全球顶级私医绿通 + 专家全周期健康管理',
    },
  },
  shenzhen: {
    housing: {
      x1: '龙华/宝安地铁口现代精装一居室',
      x2: '南山/福田品质小区阳光大两居',
      x35: '深圳湾/香蜜湖景观大平层 + 钟点家政',
      x7: '深圳湾一线海景顶豪大宅 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置地铁沿线现代一至两居',
      x2: '全款购置南山/福田品质小区两居',
      x35: '全款购置前海/深圳湾景观大平层',
      x7: '全款购置深圳湾/香蜜湖一线顶豪',
    },
    transport: {
      x1: '地铁高效覆盖 + 偶尔网约车',
      x2: '绿牌新能源车养护 + 湾区高铁港澳随时逛',
      x35: '高端新能源 SUV + 广深港跨境专车与商务舱',
      x7: '旗舰豪车配两地牌司机 + 全球头等舱',
    },
    healthcare: {
      x1: '深圳医保 + 百万医疗险（日常看病花销极低）',
      x2: '中端商保 + 港大深圳医院年度深度体检',
      x35: '深港双城高端私立医院直付险 + 齿科精护',
      x7: '全球顶级私医绿通 + 港深名医私人团队',
    },
  },
  hk: {
    housing: {
      x1: '港铁沿线精致一居室（九龙/新界东现代屋苑）',
      x2: '港岛/西九龙海景品质两居（带会所泳池）',
      x35: '半山/浅水湾景观大三居 + 菲佣家政',
      x7: '太平山顶/南区海景独立屋 + 全职管家团队',
    },
    buyHousing: {
      x1: '全款购置港铁沿线精致现代屋苑一居',
      x2: '全款购置港岛/九龙站高品质海景两居',
      x35: '全款购置半山/浅水湾景观大宅',
      x7: '全款购置山顶/深水湾稀缺顶豪大宅',
    },
    transport: {
      x1: '港铁 MTR + 叮叮车天星小轮（极度省钱高效）',
      x2: '港铁 + 的士自由 + 高铁周末北上消费',
      x35: '豪华家用车（含车位）+ 国际机场商务舱',
      x7: '埃尔法/劳斯莱斯专车司机 + 私人游艇会籍',
    },
    healthcare: {
      x1: '香港医管局公立极低廉兜底 + 自愿医保基础计划',
      x2: '中高端私院医疗险（养和/港安医院半私家房）',
      x35: '顶级国际私立直付险 + 养和 VIP 精密体检',
      x7: '全球无限额顶级私医 + 香港顶尖专科私诊',
    },
  },
  taipei: {
    housing: {
      x1: '捷运沿线温馨精装电梯一居（新北/市区外围）',
      x2: '大安/松山/信义周边舒适电梯两居室',
      x35: '信义计划区/大安森林公园景观大平层 + 保洁',
      x7: '阳明山/仁爱路顶豪大宅 + 全职管家维护',
    },
    buyHousing: {
      x1: '全款购置捷运沿线精致电梯小两居',
      x2: '全款购置台北市区电梯品质两居室',
      x35: '全款购置信义/大安景观大平层',
      x7: '全款购置信义/仁爱路顶级豪宅',
    },
    transport: {
      x1: '台北捷运 TPASS 月票 + YouBike + 公交（超省）',
      x2: '捷运打车自由 + 高铁随时环岛慢游',
      x35: '豪华家用车 + 桃园机场日韩欧美商务舱',
      x7: '旗舰专车司机 + 全球头等舱随心飞',
    },
    healthcare: {
      x1: '台湾全民健保（全球医疗性价比天花板，门诊仅数十元）',
      x2: '全民健保 + 实支实付商业险 + 台大/荣总年度精检',
      x35: '高端私立病房补充险 + 日式精密抗衰体检',
      x7: '全球顶级直付险 + 顶尖名医私人健康管理',
    },
  },
  hangzhou: {
    housing: {
      x1: '地铁沿线现代精装一居（城西/滨江/钱江世纪城）',
      x2: '西湖周边/钱江新城品质阳光大两居',
      x35: '钱塘江一线江景大平层或西溪湿地叠墅',
      x7: '西湖/湘湖顶级独栋庄园 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置地铁沿线现代次新一至两居',
      x2: '全款购置城西/滨江/钱江品质大两居',
      x35: '全款购置钱江新城一线江景大平层',
      x7: '全款购置西湖/西溪顶级湖景庄园',
    },
    transport: {
      x1: '地铁覆盖 + 共享单车环西湖 + 网约车',
      x2: '新能源家用车养护 + 江浙沪高铁说走就走',
      x35: '豪华新能源 SUV + 国内外商务舱高频游',
      x7: '行政旗舰专车司机 + 全球头等舱自由',
    },
    healthcare: {
      x1: '杭州医保 + 西湖益联保 + 百万医疗险',
      x2: '中端商保 + 浙一/浙二特需与年度深度体检',
      x35: '高端私立直付医疗险 + 齿科抗衰精护',
      x7: '全球顶级私医绿通 + 专家私人健康团队',
    },
  },
  kunming: {
    housing: {
      x1: '翠湖/滇池周边阳光电梯一居（四季如春省空调费）',
      x2: '滇池南岸/市中心高品质宽敞大两居',
      x35: '滇池海景大平层或半山花园独栋别墅',
      x7: '西山滇池一线顶豪花园庄园 + 管家全包',
    },
    buyHousing: {
      x1: '全款购置昆明市区/呈贡阳光精装两居',
      x2: '全款购置滇池周边品质改善三居室',
      x35: '全款购置滇池一线景观大平层或独栋墅',
      x7: '全款购置西山滇池私家大庄园',
    },
    transport: {
      x1: '地铁公交 + 经济电车/网约车日常出行',
      x2: '新能源家用 SUV（云南全境周末自驾太爽）',
      x35: '豪华四驱 SUV + 东南亚两小时直飞商务舱',
      x7: '旗舰豪车专车 + 国内外头等舱随时飞',
    },
    healthcare: {
      x1: '云南居民医保 + 百万医疗险（三甲医院方便便宜）',
      x2: '中端商保 + 昆医附一院年度深度体检',
      x35: '高端医疗特需直付险 + 京沪远程名医绿通',
      x7: '全球顶级私立医疗 + 私人长寿健康管理',
    },
  },
  xiamen: {
    housing: {
      x1: '岛内外地铁口清新海风一居室',
      x2: '思明/五缘湾品质小区阳光两居室',
      x35: '环岛路/五缘湾一线海景大平层 + 保洁',
      x7: '环岛路/鼓浪屿周边一线海景顶豪庄园',
    },
    buyHousing: {
      x1: '全款购置集美/岛内地铁旁精致小两居',
      x2: '全款购置五缘湾/思明品质大两居',
      x35: '全款购置五缘湾/环岛路海景大平层',
      x7: '全款购置环岛路一线私家海景大宅',
    },
    transport: {
      x1: 'BRT/地铁 + 环岛海风骑行 + 网约车',
      x2: '新能源家用车 + 闽南/台湾海峡便捷出行',
      x35: '豪华新能源 SUV + 国内外商务舱自由',
      x7: '旗舰豪车专车 + 五缘湾游艇会籍与头等舱',
    },
    healthcare: {
      x1: '厦门医保 + 惠厦保 + 百万医疗险',
      x2: '中端商保 + 复旦中山厦门医院年度体检',
      x35: '高端医疗直付险 + 私立医院牙科精护',
      x7: '全球顶级私医绿通 + 专家长寿健康管理',
    },
  },
  zhengzhou: {
    housing: {
      x1: '地铁口温馨精装一至两居（性价比极高）',
      x2: '郑东新区/金水品质小区宽敞大三居',
      x35: '北龙湖湿地公园景观大平层 + 钟点家政',
      x7: '北龙湖顶级低密独栋洋房/庄园 + 住家管家',
    },
    buyHousing: {
      x1: '全款购置主城地铁旁精装两居室',
      x2: '全款购置郑东新区品质改善大三居',
      x35: '全款购置北龙湖核心改善景观大平层',
      x7: '全款购置北龙湖顶级低密大宅',
    },
    transport: {
      x1: '地铁网络 + 电车/网约车低成本出行',
      x2: '新能源家用 SUV + 全国“米”字形高铁通达',
      x35: '豪华家用 SUV + 高铁商务座/国内直飞',
      x7: '行政旗舰专车司机 + 国内外头等舱自由',
    },
    healthcare: {
      x1: '居民医保 + 百万医疗险（郑大一附院等资源强）',
      x2: '中端商保 + 三甲医院特需年度全面体检',
      x35: '高端医疗直付险 + 全国名院专家绿通',
      x7: '全球顶级私立医疗 + 专家全周期健康管理',
    },
  },
  nanchang: {
    housing: {
      x1: '红谷滩/地铁沿线精装阳光一至两居（生活成本超低）',
      x2: '红谷滩/朝阳洲江景品质大三居',
      x35: '赣江一线江景大平层或梅岭花园独栋',
      x7: '赣江核心一线顶豪江景大宅 + 管家全包',
    },
    buyHousing: {
      x1: '全款购置地铁沿线精装电梯两居室',
      x2: '全款购置红谷滩/九龙湖品质大三居',
      x35: '全款购置赣江一线景观大平层',
      x7: '全款购置红谷滩顶豪江景复式/独栋',
    },
    transport: {
      x1: '地铁全城便宜便捷 + 共享单车/网约车',
      x2: '新能源家用车轻松养护 + 高铁直达沪杭深',
      x35: '豪华家用 SUV + 高铁一等座/商务舱出游',
      x7: '行政旗舰专车司机 + 全球商务舱自由',
    },
    healthcare: {
      x1: '居民医保 + 百万医疗险（本地看病负担极轻）',
      x2: '中端商保 + 南大一附院年度全面精检',
      x35: '高端医疗直付险 + 长三角名院远程绿通',
      x7: '全球顶级私立医疗 + 私人健康管理团队',
    },
  },
  osaka: {
    housing: {
      x1: '地铁御堂筋线沿线现代 1LDK 公寓（比东京便宜近3成）',
      x2: '本町/福岛/天王寺品质阳光 2LDK 公寓',
      x35: '梅田/中之岛高层景观塔楼大两居 + 保洁',
      x7: '梅田顶层全景豪宅或芦屋山海花园庄园',
    },
    buyHousing: {
      x1: '全款购置大阪地铁沿线永久产权 1LDK 公寓',
      x2: '全款购置市区品质 2LDK 电梯公寓',
      x35: '全款购置梅田/中之岛高层塔楼景观房',
      x7: '全款购置梅田顶豪或芦屋稀缺独栋庄园',
    },
    transport: {
      x1: '大阪地铁 + JR 关西周游极度便利省钱',
      x2: '轨交 + 随时打车 + 30分钟直达京都神户',
      x35: '精致家用车 + 关西机场亚洲商务舱随心飞',
      x7: '旗舰专车司机 + 全球头等舱与私汤度假',
    },
    healthcare: {
      x1: '日本国民健康保险（自付封顶，日常开销温和）',
      x2: '国民健保 + 商业补充险 + 日式精密体检',
      x35: '高端国际直付医保 + 大阪名院 VIP 筛查',
      x7: '全球顶级医疗 + 日本权威专家抗衰管理',
    },
  },
  la: {
    housing: {
      x1: '洛杉矶/圣盖博谷舒适一居公寓（含水电网车位）',
      x2: '尔湾/帕萨迪纳/西区品质两居或联排房',
      x35: '圣莫尼卡/尔湾好区独栋泳池 House + 园艺',
      x7: '比弗利山庄/马里布海景顶豪庄园 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置南加州舒适 Condo 公寓',
      x2: '全款购置尔湾/帕萨迪纳品质 Townhouse',
      x35: '全款购置南加州好区泳池独栋 House',
      x7: '全款购置比弗利/马里布一线顶豪庄园',
    },
    transport: {
      x1: '省油混动家用车（含加州车险油费保养）',
      x2: '特斯拉/豪华中级 SUV + 周边公路自驾',
      x35: '双豪华座驾 + 全美及跨太平洋直飞商务舱',
      x7: '超跑/旗舰豪车车库 + 私人包机拼机自由',
    },
    healthcare: {
      x1: '加州 ACA 银级医保刚性保费 + 自付额应急金',
      x2: '优质 PPO 医保（覆盖 UCLA / Cedars-Sinai）',
      x35: '顶级低自付 PPO 全家医保 + 牙科眼科精检',
      x7: '比弗利顶级礼宾私医 + 全球无限医疗绿通',
    },
  },
  austin: {
    housing: {
      x1: '奥斯汀现代带泳池健身房精装一居（比加州便宜近半）',
      x2: '优质学区/南奥斯汀宽敞两居或新派联排房',
      x35: '西湖区（Westlake）带大草坪独栋 House + 维护',
      x7: '特拉维斯湖一线私家码头庄园 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置奥斯汀现代精装 Condo / 小独栋',
      x2: '全款购置郊区新派花园独栋 House',
      x35: '全款购置 Westlake 好区泳池大独栋',
      x7: '全款购置湖畔一线私家码头豪宅庄园',
    },
    transport: {
      x1: '可靠日系/混动家用车（德州油价超低）',
      x2: '全尺寸 SUV / 特斯拉轻松跑遍德州',
      x35: '双豪华 SUV + 全美与拉美商务舱随心飞',
      x7: '旗舰豪车车库 + 私人飞机拼机与全球头等舱',
    },
    healthcare: {
      x1: '德州 ACA 商业医保刚性保费 + 自付额储备（0州税）',
      x2: '优质 PPO 商业医保 + 年度全面深度体检',
      x35: '顶级全美直付 PPO 医保（含休斯顿名院网络）',
      x7: '礼宾私人医生 + 全球顶级健康抗衰管理',
    },
  },
  houston: {
    housing: {
      x1: '休斯顿/糖城现代带泳池精装一居（比加州便宜超半）',
      x2: '糖城（Sugar Land）/凯蒂好学区大草坪独栋 House',
      x35: '纪念区（Memorial）/市中心高空大平层或湖景大别墅',
      x7: '河橡区（River Oaks）顶级庄园豪宅 + 全职管家维护',
    },
    buyHousing: {
      x1: '全款购置休斯顿/糖城精装联排或小独栋',
      x2: '全款购置糖城/凯蒂宽敞大院子独栋 House',
      x35: '全款购置 Memorial / 西大学城高档泳池大宅',
      x7: '全款购置 River Oaks 顶豪私家花园庄园',
    },
    transport: {
      x1: '经济可靠日系/混动车（德州油价全美最低之一）',
      x2: '宽敞全尺寸 SUV / 新能源车 + IAH 枢纽直飞便利',
      x35: '双豪华 SUV + 欧美亚商务舱频繁直飞度假',
      x7: '旗舰豪车车库 + 私人飞机拼机与全球头等舱',
    },
    healthcare: {
      x1: '德州 ACA 商业医保刚性保费 + 德州医学中心就近门诊',
      x2: '优质 PPO 商保（直通德州医学中心 / MD Anderson 体系）',
      x35: '顶级低自付全美 PPO + 全球顶尖医学中心 VIP 体检',
      x7: '顶级私人礼宾医生 + 德州医学中心与全球医疗绿通',
    },
  },
  toronto: {
    housing: {
      x1: '地铁沿线现代一居 Condo（北约克/市中心周边）',
      x2: '市中心湖滨/万锦品质两居室或联排房',
      x35: '约克区/多伦多好区独栋花园 House + 保洁除雪',
      x7: '玫瑰谷/跑马径顶级森林庄园豪宅 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置地铁沿线现代一居 Condo',
      x2: '全款购置市中心湖景两居或联排 Townhouse',
      x35: '全款购置好区宽敞独栋花园 House',
      x7: '全款购置跑马径/玫瑰谷顶豪庄园',
    },
    transport: {
      x1: 'TTC 地铁公交 + 经济四驱代步车',
      x2: '四驱新能源/豪华 SUV（冬季雪胎安心出行）',
      x35: '高端四驱 SUV + 美加欧亚商务舱往返',
      x7: '旗舰豪车配司机 + 全球头等舱与私人度假',
    },
    healthcare: {
      x1: '安省 OHIP 全民免费基础医疗 + 牙科配镜补充险',
      x2: '全民医疗 + 强化商保 + 私立快速深度体检',
      x35: '加美双国高端私立直付医保（免排队看专家）',
      x7: '北美顶级礼宾私医 + 全球直约名医团队',
    },
  },
  athens: {
    housing: {
      x1: '雅典市区/近海翻新阳光一居（全欧超高性价比）',
      x2: '格利法达（雅典里维埃拉）海风大两居露台房',
      x35: '雅典南岸一线海景现代独栋别墅 + 泳池维护',
      x7: '爱琴海/沃立歌美尼悬崖海景庄园 + 游艇管家',
    },
    buyHousing: {
      x1: '全款购置雅典市区翻新阳光公寓（门槛友好）',
      x2: '全款购置格利法达海风品质大两居',
      x35: '全款购置南岸一线海景现代别墅',
      x7: '全款购置爱琴海私家悬崖海景庄园',
    },
    transport: {
      x1: '30欧全城地铁电车月票 + 步行逛古迹',
      x2: '经济欧系车 + 爱琴海跳岛快船自由',
      x35: '豪华欧系 SUV + 申根全境商务舱随时飞',
      x7: '专车司机 + 私人游艇跳岛圣托里尼/米科诺斯',
    },
    healthcare: {
      x1: '希腊基础医疗 + 高性价比本地私立保险',
      x2: '欧洲主流私立全保（Hygeia 等名院直看）',
      x35: '泛欧高端国际直付医疗险 + 全面齿科精检',
      x7: '全球顶级私医绿通 + 欧洲名医定制康养',
    },
  },
  london: {
    housing: {
      x1: '伦敦 2–3 区地铁旁精装一居公寓（含 Council Tax 水电）',
      x2: '金丝雀码头/南肯辛顿周边品质两居电梯房',
      x35: '肯辛顿/切尔西/汉普斯特德景观大平层或联排',
      x7: '梅菲尔/海德公园一线顶豪大宅 + 全职管家',
    },
    buyHousing: {
      x1: '全款购置伦敦 2–3 区地铁口精装一居公寓',
      x2: '全款购置泰晤士河畔/金丝雀码头品质两居',
      x35: '全款购置西区核心景观大平层或花园洋房',
      x7: '全款购置梅菲尔/肯辛顿顶级传世大宅',
    },
    transport: {
      x1: '伦敦地铁 Oyster 卡 + 双层红巴士（无需养车）',
      x2: '地铁 + 黑色出租/Uber 自由 + 欧洲之星直达巴黎',
      x35: '豪华家用车 + 希思罗全球商务舱常客',
      x7: '宾利/劳斯莱斯专车司机 + 希思罗 VIP 头等舱',
    },
    healthcare: {
      x1: '英国 NHS 免费基础医疗 + 基础牙科/私人门诊储备',
      x2: 'NHS + Bupa/AXA 私立商业医疗险（免排队手术）',
      x35: '哈雷街高端私立医疗直付险 + 全面防衰精检',
      x7: '伦敦顶级私人医生团队 + 全球无限额医疗绿通',
    },
  },
}

const GENERIC_FOOD: Record<LifestyleTierId, { headline: string; detail: string }> = {
  x1: {
    headline: '烟火家常 · 买菜做饭 + 本地平价馆子',
    detail: '市集/超市自炊为主，每周下几次地道馆子、奶茶咖啡无压力',
  },
  x2: {
    headline: '品质餐桌 · 精品超市 + 随时探店喝手冲',
    detail: '有机生鲜与咖啡馆日常自由，每周 2–3 次心仪餐厅聚餐',
  },
  x35: {
    headline: '精致美食 · 高端食材 + 特色私房与米其林常客',
    detail: '进口海鲜红酒与高端餐厅随心点单，不看菜单右侧价格',
  },
  x7: {
    headline: '顶级私飨 · 定制私厨 + 全球名店与窖藏佳酿',
    detail: '顶级有机食材、私人主厨家宴与星级餐厅包场随心享受',
  },
}

const GENERIC_LEISURE: Record<LifestyleTierId, { headline: string; detail: string }> = {
  x1: {
    headline: '慢节奏悦己 · 公园漫步 + 运动读书 + 周边短途',
    detail: '健身房/流媒体/咖啡阅读，每年安排 1–2 次高性价比短途旅行',
  },
  x2: {
    headline: '惬意旅居 · 兴趣爱好 + 每年 2 次跨国度假',
    detail: '网球潜水瑜伽/音乐会随时安排，春秋避开旺季优雅环游',
  },
  x35: {
    headline: '品质漫游 · 高尔夫滑雪 + 季度国际精品酒店度假',
    detail: '潜水滑雪歌剧艺术展常年打卡，每季度一次高品质跨国慢旅',
  },
  x7: {
    headline: '环球奢旅 · 游艇滑雪俱乐部 + 全球顶奢酒店随心住',
    detail: '四季安缦/私人游艇/顶级赛事与艺术品收藏，全年按季节环游',
  },
}

const GENERIC_EDU_RESERVE: Record<LifestyleTierId, { headline: string; detail: string }> = {
  x1: {
    headline: '自我进修 · 应急缓冲 + 轻度孝亲备用金',
    detail: '外语/技能课程、数码更新与月度自由机动储备',
  },
  x2: {
    headline: '成长与家庭 · 兴趣私教 / 公立+特长教育 / 家庭储备',
    detail: '涵盖个人深度学习、子女兴趣班或父母孝亲金及日常换新储备',
  },
  x35: {
    headline: '优质教育与后盾 · 国际学校 / 私人教练 / 充裕储备金',
    detail: '可从容覆盖子女优质私立/国际教育、私人教练及大额家庭备用金',
  },
  x7: {
    headline: '顶配传承与机动 · 顶尖名校私教 / 家族公益与自由金',
    detail: '覆盖全球顶配国际学校、多语种私教、家族礼赠与充足自由现金流',
  },
}

const FIT_VERDICT: Record<LifestyleTierId, string> = {
  x1: '按当地真实刚性开支测算：医保与三餐稳稳兜底，住房可自由切租/买对比。',
  x2: '最舒服的黄金甜点位：好房子 + 优质医保 + 每年两趟跨国慢游，告别消费焦虑。',
  x35: '财务自由的松弛感：核心景观房、私立直付医疗、品质旅居与教育储备全面宽裕。',
  x7: '云端顶配无束缚：顶豪居所、专车礼宾、全球顶配医疗与环球奢旅全部一步到位。',
}

/**
 * Compute bottom-up, country-calibrated, nonlinear monthly budget + optional all-cash home purchase.
 */
export function buildMonthlyBudgetPlan(params: {
  countryId: string
  cityId: string
  tierId: LifestyleTierId
  customBudgetRatio?: number
  housingMode: HousingMode
  homePriceScale?: number
  categoryScales?: Partial<CategoryScales>
}): MonthlyBudgetPlan {
  const {
    countryId,
    cityId,
    tierId,
    customBudgetRatio = 1.0,
    housingMode,
    homePriceScale = 1.0,
    categoryScales,
  } = params

  const countryEco = COUNTRY_ECONOMICS[countryId] || COUNTRY_ECONOMICS.thailand
  const base = countryEco.tiers[tierId]
  const mod = CITY_MODIFIERS[cityId] || { rentMult: 1, homePriceMult: 1, livingMult: 1 }
  const hMult = mod.healthMult ?? 1.0
  const local = CITY_LOCAL_HINTS[cityId]

  // Fixed state/city default effective property tax rate
  const defaultTax = getDefaultPropertyTaxPct(countryId, cityId)
  const taxNote = mod.propertyTaxNote || countryEco.propertyTaxNote
  const cleanTaxPct = defaultTax

  const ratio = Math.max(0.6, Math.min(1.8, customBudgetRatio))

  // Country & city calibrated base amounts (before per-item sliders)
  const baseRentMonthly = Math.round(base.rent * mod.rentMult * ratio)
  const baseHomePrice = Math.round((base.homePrice * mod.homePriceMult * ratio) / 5000) * 5000
  const baseOwnMaintMonthly = Math.round(base.ownMaint * mod.rentMult * ratio)
  const fMult = mod.foodMult ?? mod.livingMult
  const baseFoodMonthly = Math.round(base.food * fMult * ratio)
  const tMult = mod.transportMult ?? mod.livingMult
  const baseTransportMonthly = Math.round(base.transport * tMult * ratio)
  // Healthcare is sticky/rigid per country — does NOT scale aggressively with discretionary budget ratio!
  const healthRatio = 1 + (ratio - 1) * 0.35
  const rawHealthBase = mod.healthOverride ? mod.healthOverride[tierId] : base.healthcare * hMult
  const baseHealthMonthly = Math.round(rawHealthBase * healthRatio)
  const baseLeisureMonthly = Math.round(base.leisure * mod.livingMult * ratio)
  const baseEduMonthly = Math.round(base.eduReserve * mod.livingMult * ratio)

  const getScale = (k: BudgetCategoryKey) => {
    const v = categoryScales?.[k]
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(2.5, v)) : 1.0
  }

  const cleanHomeScale = Math.max(0.25, Math.min(2.5, Number.isFinite(homePriceScale) ? homePriceScale : 1.0))
  const housingScale = housingMode === 'buy' ? cleanHomeScale : getScale('housing')
  const effectiveHomePrice =
    housingMode === 'buy' ? Math.round((baseHomePrice * cleanHomeScale) / 5000) * 5000 : 0
  const monthlyPropTax =
    housingMode === 'buy' ? (effectiveHomePrice * (cleanTaxPct / 100)) / 12 : 0
  // HOA + insurance + maintenance scale with home value (20% fixed utility floor + 80% home-value proportional)
  const monthlyOwnMaint =
    housingMode === 'buy' ? baseOwnMaintMonthly * (0.2 + 0.8 * cleanHomeScale) : 0

  const baseHousingMonthly =
    housingMode === 'buy'
      ? (baseHomePrice * (cleanTaxPct / 100)) / 12 + baseOwnMaintMonthly
      : baseRentMonthly
  const actualHousingMonthly =
    housingMode === 'buy' ? monthlyPropTax + monthlyOwnMaint : baseRentMonthly * getScale('housing')

  const housingHeadlines: Record<LifestyleTierId, string> =
    housingMode === 'buy'
      ? {
          x1: '全款自住 · 免房租，仅付房产税与物业水电',
          x2: '品质自住 · 省下高额房租，安心长居',
          x35: '景观自住 · 核心房产一次备齐，月开销大减',
          x7: '传世庄园 · 一次性置业，日常仅需税费维护',
        }
      : {
          x1: '实用舒适 · 租房灵活，本金全部复利生息',
          x2: '宽敞品质 · 好地段阳光两居整租',
          x35: '景观改善 · 核心大平层/独栋小墅整租',
          x7: '云端顶豪 · 一线庄园整租配全职管家',
        }

  const transportHeadlines: Record<LifestyleTierId, string> = {
    x1: '轻便省心 · 公交轨道 / 经济代步',
    x2: '出行自由 · 打车无忧 / 舒适家用车',
    x35: '从容体面 · 豪华座驾 + 商务舱常飞',
    x7: '顶级礼宾 · 专车司机 + 全球头等舱',
  }
  const healthHeadlines: Record<LifestyleTierId, string> = {
    x1: '刚性兜底 · 按本国医保体系真实估算',
    x2: '安心升级 · 优质商保 + 年度深度体检',
    x35: '私立直付 · 高端医院免排队 + 齿科防衰',
    x7: '全球绿通 · 私人医生 + 顶级长寿管理',
  }

  const rawItems: Array<{
    key: BudgetCategoryKey
    emoji: string
    label: string
    color: string
    scale: number
    baseMonthlyUsd: number
    monthlyUsd: number
    headline: string
    detail: string
  }> = [
    {
      key: 'housing',
      emoji: housingMode === 'buy' ? '🏡' : '🏠',
      label: housingMode === 'buy' ? '自住税费与物业' : '租房与水电',
      color: '#38BDF8',
      scale: housingScale,
      baseMonthlyUsd: baseHousingMonthly,
      monthlyUsd: actualHousingMonthly,
      headline: housingHeadlines[tierId],
      detail:
        housingMode === 'buy'
          ? local?.buyHousing[tierId] || '一次性全款购置自住房（日常仅含房产税+物业水电维护）'
          : local?.housing[tierId] || '舒适整租品质公寓（含水电物业）',
    },
    {
      key: 'food',
      emoji: '🍜',
      label: '餐饮与日用',
      color: '#FBBF24',
      scale: getScale('food'),
      baseMonthlyUsd: baseFoodMonthly,
      monthlyUsd: baseFoodMonthly * getScale('food'),
      headline: GENERIC_FOOD[tierId].headline,
      detail: GENERIC_FOOD[tierId].detail,
    },
    {
      key: 'transport',
      emoji: '🚇',
      label: '交通与出行',
      color: '#A78BFA',
      scale: getScale('transport'),
      baseMonthlyUsd: baseTransportMonthly,
      monthlyUsd: baseTransportMonthly * getScale('transport'),
      headline: transportHeadlines[tierId],
      detail: local?.transport[tierId] || '公共交通 + 网约车/舒适自驾出行',
    },
    {
      key: 'healthcare',
      emoji: '🩺',
      label: '医疗与保障',
      color: '#FB7185',
      scale: getScale('healthcare'),
      baseMonthlyUsd: baseHealthMonthly,
      monthlyUsd: baseHealthMonthly * getScale('healthcare'),
      headline: healthHeadlines[tierId],
      detail: local?.healthcare[tierId] || '本地主流医保 + 商业补充险与体检储备',
    },
    {
      key: 'leisure',
      emoji: '🎭',
      label: '娱乐与旅居',
      color: '#34D399',
      scale: getScale('leisure'),
      baseMonthlyUsd: baseLeisureMonthly,
      monthlyUsd: baseLeisureMonthly * getScale('leisure'),
      headline: GENERIC_LEISURE[tierId].headline,
      detail: GENERIC_LEISURE[tierId].detail,
    },
    {
      key: 'eduReserve',
      emoji: '🎓',
      label: '教育/家庭/储备',
      color: '#F472B6',
      scale: getScale('eduReserve'),
      baseMonthlyUsd: baseEduMonthly,
      monthlyUsd: baseEduMonthly * getScale('eduReserve'),
      headline: GENERIC_EDU_RESERVE[tierId].headline,
      detail: GENERIC_EDU_RESERVE[tierId].detail,
    },
  ]

  const baseMonthlyTotal = rawItems.reduce((a, b) => a + b.baseMonthlyUsd, 0)
  const totalMonthlyUsd = rawItems.reduce((a, b) => a + b.monthlyUsd, 0)
  const isCustomized =
    rawItems.some((x) => Math.abs(x.scale - 1.0) > 0.01) ||
    (housingMode === 'buy' && Math.abs(cleanHomeScale - 1.0) > 0.01)

  const items: BudgetCategoryItem[] = rawItems.map((it) => ({
    ...it,
    share: totalMonthlyUsd > 1e-6 ? it.monthlyUsd / totalMonthlyUsd : 1 / rawItems.length,
  }))

  return {
    housingMode,
    homePriceUsd: effectiveHomePrice,
    baseHomePriceUsd: baseHomePrice,
    propertyTaxRatePct: cleanTaxPct,
    defaultPropertyTaxRatePct: defaultTax,
    propertyTaxNote: taxNote,
    monthlyPropertyTaxUsd: monthlyPropTax,
    monthlyOwnMaintenanceUsd: monthlyOwnMaint,
    referenceMonthlyRentUsd: baseRentMonthly * (housingMode === 'rent' ? getScale('housing') : 1.0),
    baseMonthlyUsd: baseMonthlyTotal,
    monthlyUsd: totalMonthlyUsd,
    annualUsd: totalMonthlyUsd * 12,
    isCustomized,
    fitSummary: FIT_VERDICT[tierId],
    items,
  }
}
