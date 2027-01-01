/**
 * US Federal + State + Local + NIIT Retirement Investment Tax Engine (2025/2026 IRS & State Schedules)
 *
 * Accurately differentiates the tax character of every ETF/BDC in our retirement portfolio:
 * - BDC_TOP (ARCC/MAIN/OBDC/HTGC/CSWC): 100% Non-Qualified Ordinary Dividends (Fed ordinary + State + NIIT)
 * - SGOV (US T-Bills): Federal Ordinary Interest + NIIT, 100% EXEMPT from State & Local income tax
 * - SCHD / XLU / XLP / XLE / QQQ: 100% Qualified Dividends (Fed 0%/15%/20% LTCG + State + NIIT)
 * - MLPX (RIC Energy Pipeline ETF): ~70% Qualified/LTCG + ~15% Ordinary + ~15% ROC basis deferral
 * - QQQI (Sec. 1256 Options + ROC): ~45% LTCG + ~35% Ordinary + ~20% ROC basis deferral (steady-state conservative)
 * - Realized share sales (Bucket 2 gap bridge): steady-state ~45% capital gain fraction of sale proceeds,
 *   splitting GLD collectibles (28% federal cap) vs standard equity/ETF LTCG (0%/15%/20% federal).
 *
 * Solves exact fixed-point gross-up: Gross Withdrawal = After-Tax Living Expenses + Annual Investment Tax,
 * so the required retirement principal funds BOTH after-tax lifestyle and annual US tax obligations.
 */

export type UsFilingStatus = 'mfj' | 'single'

type TaxBracket = readonly [limit: number, rate: number]

function calcProgressiveTax(taxable: number, brackets: readonly TaxBracket[]): number {
  if (taxable <= 0) return 0
  let tax = 0
  let prev = 0
  for (const [limit, rate] of brackets) {
    if (taxable <= prev) break
    tax += (Math.min(taxable, limit) - prev) * rate
    prev = limit
  }
  return tax
}

// 2025/2026 Federal Ordinary Income Tax Brackets (IRS Rev. Proc. 2024-40 baseline)
const FED_ORD_BRACKETS: Record<UsFilingStatus, readonly TaxBracket[]> = {
  mfj: [
    [23_850, 0.1],
    [96_950, 0.12],
    [206_700, 0.22],
    [394_600, 0.24],
    [501_050, 0.32],
    [751_600, 0.35],
    [Number.POSITIVE_INFINITY, 0.37],
  ],
  single: [
    [11_925, 0.1],
    [48_475, 0.12],
    [103_350, 0.22],
    [197_300, 0.24],
    [250_525, 0.32],
    [626_350, 0.35],
    [Number.POSITIVE_INFINITY, 0.37],
  ],
}

// 2025/2026 Federal Qualified Dividends & Long-Term Capital Gains Brackets (stacked above ordinary)
const FED_LTCG_BRACKETS: Record<UsFilingStatus, readonly TaxBracket[]> = {
  mfj: [
    [96_700, 0.0],
    [600_050, 0.15],
    [Number.POSITIVE_INFINITY, 0.2],
  ],
  single: [
    [48_350, 0.0],
    [533_400, 0.15],
    [Number.POSITIVE_INFINITY, 0.2],
  ],
}

const FED_STD_DEDUCTION: Record<UsFilingStatus, number> = {
  mfj: 30_000,
  single: 15_000,
}

// 3.8% Net Investment Income Tax (NIIT — Form 8960) MAGI thresholds (not indexed for inflation)
const NIIT_THRESHOLD: Record<UsFilingStatus, number> = {
  mfj: 250_000,
  single: 200_000,
}

// California FTB (includes 1% Mental Health Services Tax above $1M; taxes all dividends & LTCG as ordinary)
const CA_BRACKETS: Record<UsFilingStatus, readonly TaxBracket[]> = {
  single: [
    [10_756, 0.01],
    [25_499, 0.02],
    [40_245, 0.04],
    [55_866, 0.06],
    [70_606, 0.08],
    [360_659, 0.093],
    [432_787, 0.103],
    [721_314, 0.113],
    [1_000_000, 0.123],
    [Number.POSITIVE_INFINITY, 0.133],
  ],
  mfj: [
    [21_512, 0.01],
    [50_998, 0.02],
    [80_490, 0.04],
    [111_732, 0.06],
    [141_212, 0.08],
    [721_318, 0.093],
    [865_574, 0.103],
    [1_000_000, 0.113],
    [1_442_628, 0.123],
    [Number.POSITIVE_INFINITY, 0.133],
  ],
}

// New York State + NYC Local Resident Income Tax (taxes all dividends & LTCG as ordinary; SGOV exempt)
const NY_STATE_BRACKETS: Record<UsFilingStatus, readonly TaxBracket[]> = {
  single: [
    [8_500, 0.04],
    [11_700, 0.045],
    [13_900, 0.0525],
    [80_650, 0.055],
    [215_400, 0.06],
    [1_077_550, 0.0685],
    [5_000_000, 0.0965],
    [Number.POSITIVE_INFINITY, 0.103],
  ],
  mfj: [
    [17_150, 0.04],
    [23_600, 0.045],
    [27_900, 0.0525],
    [161_550, 0.055],
    [323_200, 0.06],
    [2_155_350, 0.0685],
    [5_000_000, 0.0965],
    [Number.POSITIVE_INFINITY, 0.103],
  ],
}

const NYC_LOCAL_BRACKETS: Record<UsFilingStatus, readonly TaxBracket[]> = {
  single: [
    [12_000, 0.03078],
    [25_000, 0.03762],
    [50_000, 0.03819],
    [Number.POSITIVE_INFINITY, 0.03876],
  ],
  mfj: [
    [21_600, 0.03078],
    [45_000, 0.03762],
    [90_000, 0.03819],
    [Number.POSITIVE_INFINITY, 0.03876],
  ],
}

// Hawaii State Income Tax (progressive up to 11%; LTCG capped at 7.25%)
const HI_BRACKETS: Record<UsFilingStatus, readonly TaxBracket[]> = {
  single: [
    [9_600, 0.014],
    [14_400, 0.032],
    [19_200, 0.055],
    [24_000, 0.064],
    [36_000, 0.068],
    [48_000, 0.072],
    [125_000, 0.076],
    [175_000, 0.079],
    [225_000, 0.0825],
    [275_000, 0.09],
    [325_000, 0.1],
    [Number.POSITIVE_INFINITY, 0.11],
  ],
  mfj: [
    [19_200, 0.014],
    [28_800, 0.032],
    [38_400, 0.055],
    [48_000, 0.064],
    [72_000, 0.068],
    [96_000, 0.072],
    [250_000, 0.076],
    [350_000, 0.079],
    [450_000, 0.0825],
    [550_000, 0.09],
    [650_000, 0.1],
    [Number.POSITIVE_INFINITY, 0.11],
  ],
}

interface AssetTaxSpec {
  yieldPct: number // matches ASSET_DIVIDEND_YIELDS in retirement_buckets/config.py
  ordShare: number // non-qualified ordinary dividend share
  treasuryShare: number // US Treasury interest (federal ordinary, state-exempt)
  qualShare: number // qualified dividend / LTCG-rate share
  rocShare: number // return-of-capital tax-deferred share
}

const ASSET_TAX_SPECS: Record<string, AssetTaxSpec> = {
  BDC_TOP: { yieldPct: 0.085, ordShare: 1.0, treasuryShare: 0.0, qualShare: 0.0, rocShare: 0.0 },
  QQQI: { yieldPct: 0.105, ordShare: 0.35, treasuryShare: 0.0, qualShare: 0.45, rocShare: 0.2 },
  MLPX: { yieldPct: 0.055, ordShare: 0.15, treasuryShare: 0.0, qualShare: 0.7, rocShare: 0.15 },
  SGOV: { yieldPct: 0.025, ordShare: 0.0, treasuryShare: 1.0, qualShare: 0.0, rocShare: 0.0 },
  IEF: { yieldPct: 0.028, ordShare: 0.0, treasuryShare: 1.0, qualShare: 0.0, rocShare: 0.0 },
  TLT: { yieldPct: 0.033, ordShare: 0.0, treasuryShare: 1.0, qualShare: 0.0, rocShare: 0.0 },
  SCHD: { yieldPct: 0.033, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  XLU: { yieldPct: 0.032, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  XLP: { yieldPct: 0.025, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  XLE: { yieldPct: 0.028, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  QQQ: { yieldPct: 0.006, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  SPY: { yieldPct: 0.016, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  XLG: { yieldPct: 0.011, ordShare: 0.0, treasuryShare: 0.0, qualShare: 1.0, rocShare: 0.0 },
  GLD: { yieldPct: 0.0, ordShare: 0.0, treasuryShare: 0.0, qualShare: 0.0, rocShare: 0.0 },
  'BRK-B': { yieldPct: 0.0, ordShare: 0.0, treasuryShare: 0.0, qualShare: 0.0, rocShare: 0.0 },
  QLD: { yieldPct: 0.0, ordShare: 0.0, treasuryShare: 0.0, qualShare: 0.0, rocShare: 0.0 },
}

interface UsCityTaxProfile {
  stateCode: 'CA' | 'WA' | 'NY_NYC' | 'TX' | 'HI'
  stateLabel: string
  stateNote: string
}

const US_CITY_TAX_PROFILES: Record<string, UsCityTaxProfile> = {
  sf: {
    stateCode: 'CA',
    stateLabel: '加州 (CA)',
    stateNote: '加州无股息优惠税率（分红与卖出利得均按 1%–13.3% 州税累进，短债 SGOV 免州税）',
  },
  la: {
    stateCode: 'CA',
    stateLabel: '加州 (CA)',
    stateNote: '加州无股息优惠税率（分红与卖出利得均按 1%–13.3% 州税累进，短债 SGOV 免州税）',
  },
  seattle: {
    stateCode: 'WA',
    stateLabel: '华盛顿州 (0%州税)',
    stateNote: '华州 0% 州所得税（全部股票与 BDC 分红免州税；仅年长期利得超 $27万 部分征 7%）',
  },
  nyc: {
    stateCode: 'NY_NYC',
    stateLabel: '纽约州 + 纽约市',
    stateNote: '含纽约州税 + 纽约市地方税（分红与利得均按普通收入双重计税，短债 SGOV 免州/市税）',
  },
  austin: {
    stateCode: 'TX',
    stateLabel: '德州 (0%州税)',
    stateNote: '德州 0% 州所得税，分红与资本利得仅缴联邦税与超额 NIIT',
  },
  houston: {
    stateCode: 'TX',
    stateLabel: '德州 (0%州税)',
    stateNote: '德州 0% 州所得税，分红与资本利得仅缴联邦税与超额 NIIT',
  },
  honolulu: {
    stateCode: 'HI',
    stateLabel: '夏威夷州 (HI)',
    stateNote: '夏威夷分红按累进州税（最高 11%），长期卖出资本利得州税封顶 7.25%（SGOV 免州税）',
  },
}

const STEADY_STATE_SELL_GAIN_RATIO = 0.45

export interface UsTaxBreakdown {
  isApplicable: boolean
  filingStatus: UsFilingStatus
  stateLabel: string
  stateNote: string
  netAnnualUsd: number
  grossAnnualUsd: number
  totalTaxUsd: number
  livingTaxUsd: number
  extraDivTaxUsd: number
  extraAnnualTaxDrag: number
  federalTaxUsd: number
  niitTaxUsd: number
  stateLocalTaxUsd: number
  effectiveRateOnGross: number
  taxGrossUpCapitalUsd: number
  ordinaryDivUsd: number
  qualifiedDivUsd: number
  sellGainUsd: number
}

export function computeUsRetirementTax(params: {
  countryId: string
  cityId: string
  netAnnualUsd: number
  minMultiple: number
  effectiveWeights: Record<string, number>
  b2Weights: Record<string, number>
  extraRatio?: number
  surplusWeights?: Record<string, number>
  filingStatus: UsFilingStatus
}): UsTaxBreakdown {
  const {
    countryId,
    cityId,
    netAnnualUsd,
    minMultiple,
    effectiveWeights,
    b2Weights,
    extraRatio = 0,
    surplusWeights = {},
    filingStatus,
  } = params

  if (countryId !== 'usa') {
    return {
      isApplicable: false,
      filingStatus,
      stateLabel: '',
      stateNote: '',
      netAnnualUsd,
      grossAnnualUsd: netAnnualUsd,
      totalTaxUsd: 0,
      livingTaxUsd: 0,
      extraDivTaxUsd: 0,
      extraAnnualTaxDrag: 0,
      federalTaxUsd: 0,
      niitTaxUsd: 0,
      stateLocalTaxUsd: 0,
      effectiveRateOnGross: 0,
      taxGrossUpCapitalUsd: 0,
      ordinaryDivUsd: 0,
      qualifiedDivUsd: 0,
      sellGainUsd: 0,
    }
  }

  const profile = US_CITY_TAX_PROFILES[cityId] || US_CITY_TAX_PROFILES.sf

  // Exact portfolio dividend yield components per $1 of base living capital
  let ordDivY = 0
  let treasY = 0
  let qualDivY = 0
  let rocY = 0
  for (const [tk, w] of Object.entries(effectiveWeights)) {
    const spec = ASSET_TAX_SPECS[tk]
    if (!spec || w <= 0) continue
    const y = w * spec.yieldPct
    ordDivY += y * spec.ordShare
    treasY += y * spec.treasuryShare
    qualDivY += y * spec.qualShare
    rocY += y * spec.rocShare
  }
  const totalCashDivY = ordDivY + treasY + qualDivY + rocY

  // Exact dividend yield components per $1 of extra investment capital (100% ordinary taxable account!)
  let extraOrdY = 0
  let extraTreasY = 0
  let extraQualY = 0
  let extraRocY = 0
  for (const [tk, w] of Object.entries(surplusWeights)) {
    const spec = ASSET_TAX_SPECS[tk]
    if (!spec || w <= 0) continue
    const y = w * spec.yieldPct
    extraOrdY += y * spec.ordShare
    extraTreasY += y * spec.treasuryShare
    extraQualY += y * spec.qualShare
    extraRocY += y * spec.rocShare
  }
  const extraCashDivY = extraOrdY + extraTreasY + extraQualY + extraRocY

  const b2Sum = Object.values(b2Weights).reduce((a, b) => a + b, 0) || 1
  const gldShareInB2 = (b2Weights.GLD || 0) / b2Sum

  // Fixed-point iteration solves exact combined Form 1040 tax across Base + Extra in one taxable brokerage account:
  // - Base living bucket funds after-tax living expenses + its pro-rata share of combined 1040 tax
  // - Extra rocket bucket's dividends stack on the same 1040 return; its tax share is paid from its own cash dividends
  const safeExtraRatio = Math.max(0, extraRatio)
  let gross = netAnnualUsd
  let federalTaxUsd = 0
  let niitTaxUsd = 0
  let stateLocalTaxUsd = 0
  let totalTaxUsd = 0
  let livingTaxUsd = 0
  let extraDivTaxUsd = 0
  let extraCashDivUsd = 0
  let finalExtraCap = 0
  let ordinaryDivUsd = 0
  let qualifiedDivUsd = 0
  let sellGainUsd = 0

  const fedDed = FED_STD_DEDUCTION[filingStatus]
  const fedOrdBrackets = FED_ORD_BRACKETS[filingStatus]
  const fedLtcgBrackets = FED_LTCG_BRACKETS[filingStatus]
  const niitThreshold = NIIT_THRESHOLD[filingStatus]

  for (let i = 0; i < 20; i++) {
    const baseCap = gross * minMultiple
    const extraCap = baseCap * safeExtraRatio

    const baseOrdInc = baseCap * (ordDivY + treasY)
    const extraOrdInc = extraCap * (extraOrdY + extraTreasY)
    const ordInc = baseOrdInc + extraOrdInc

    const treasInc = baseCap * treasY + extraCap * extraTreasY

    const baseQualInc = baseCap * qualDivY
    const extraQualInc = extraCap * extraQualY
    const qualInc = baseQualInc + extraQualInc

    const baseCashDiv = baseCap * totalCashDivY
    extraCashDivUsd = extraCap * extraCashDivY

    const sellProceeds = Math.max(0, gross - baseCashDiv)
    const totalSellGain = sellProceeds * STEADY_STATE_SELL_GAIN_RATIO
    const ltcgStd = totalSellGain * (1 - gldShareInB2)
    const ltcgGold = totalSellGain * gldShareInB2

    // 1. Federal Income Tax (standard deduction offsets ordinary first, then collectibles, then preferential)
    const taxableOrd = Math.max(0, ordInc - fedDed)
    const remDed1 = Math.max(0, fedDed - ordInc)
    const taxableGold = Math.max(0, ltcgGold - remDed1)
    const remDed2 = Math.max(0, remDed1 - ltcgGold)
    const taxablePref = Math.max(0, qualInc + ltcgStd - remDed2)

    const fedOrdTax = calcProgressiveTax(taxableOrd, fedOrdBrackets)
    const goldAtOrd = calcProgressiveTax(taxableOrd + taxableGold, fedOrdBrackets) - fedOrdTax
    const fedGoldTax = Math.min(goldAtOrd, taxableGold * 0.28) // IRS 28% collectibles cap on GLD gains
    const stackBase = taxableOrd + taxableGold
    const fedPrefTax =
      calcProgressiveTax(stackBase + taxablePref, fedLtcgBrackets) -
      calcProgressiveTax(stackBase, fedLtcgBrackets)

    // 2. Net Investment Income Tax (3.8% NIIT on MAGI above threshold)
    const magi = ordInc + qualInc + totalSellGain
    const niit = Math.max(0, magi - niitThreshold) * 0.038

    // 3. State & Local Income Tax (US Treasury interest from SGOV is exempt in all states)
    const stateAgi = Math.max(0, magi - treasInc)
    let stTax = 0
    if (profile.stateCode === 'CA') {
      const caDed = filingStatus === 'mfj' ? 11_080 : 5_540
      stTax = calcProgressiveTax(Math.max(0, stateAgi - caDed), CA_BRACKETS[filingStatus])
    } else if (profile.stateCode === 'NY_NYC') {
      const nyDed = filingStatus === 'mfj' ? 16_050 : 8_000
      const nyTaxable = Math.max(0, stateAgi - nyDed)
      stTax =
        calcProgressiveTax(nyTaxable, NY_STATE_BRACKETS[filingStatus]) +
        calcProgressiveTax(nyTaxable, NYC_LOCAL_BRACKETS[filingStatus])
    } else if (profile.stateCode === 'WA') {
      // WA 0% income tax on all dividends; 7% excise tax ONLY on annual realized LTCG > $270,000
      stTax = Math.max(0, totalSellGain - 270_000) * 0.07
    } else if (profile.stateCode === 'HI') {
      const hiDed = filingStatus === 'mfj' ? 8_800 : 4_400
      const hiOrdNonTreas = Math.max(0, ordInc - treasInc)
      const hiOrdBase = Math.max(0, hiOrdNonTreas + qualInc - hiDed)
      const hiRemDed = Math.max(0, hiDed - (hiOrdNonTreas + qualInc))
      const hiLtcgTaxable = Math.max(0, totalSellGain - hiRemDed)
      const hiOrdTax = calcProgressiveTax(hiOrdBase, HI_BRACKETS[filingStatus])
      const hiLtcgAtOrd =
        calcProgressiveTax(hiOrdBase + hiLtcgTaxable, HI_BRACKETS[filingStatus]) - hiOrdTax
      stTax = hiOrdTax + Math.min(hiLtcgAtOrd, hiLtcgTaxable * 0.0725)
    } else {
      stTax = 0
    }

    federalTaxUsd = fedOrdTax + fedGoldTax + fedPrefTax
    niitTaxUsd = niit
    stateLocalTaxUsd = stTax
    totalTaxUsd = federalTaxUsd + niitTaxUsd + stateLocalTaxUsd

    // Pro-rata allocation of combined 1040 tax between Base Living taxable income and Extra Rocket dividend income
    const baseTaxableInc = baseOrdInc + baseQualInc + totalSellGain
    const extraTaxableInc = extraOrdInc + extraQualInc
    const denomTaxable = Math.max(baseTaxableInc + extraTaxableInc, 1e-6)
    livingTaxUsd = totalTaxUsd * (baseTaxableInc / denomTaxable)
    extraDivTaxUsd = totalTaxUsd - livingTaxUsd
    finalExtraCap = extraCap
    ordinaryDivUsd = ordInc
    qualifiedDivUsd = qualInc
    sellGainUsd = totalSellGain

    const nextGross = netAnnualUsd + livingTaxUsd
    if (Math.abs(nextGross - gross) < 0.5) {
      gross = nextGross
      break
    }
    gross = nextGross
  }

  const grossRounded = Math.round(gross)
  const totalTaxRounded = Math.round(totalTaxUsd)
  const livingTaxRounded = Math.round(livingTaxUsd)
  const extraTaxRounded = Math.round(extraDivTaxUsd)
  const totalCashDenom = Math.max(grossRounded + extraCashDivUsd, 1)

  return {
    isApplicable: true,
    filingStatus,
    stateLabel: profile.stateLabel,
    stateNote: profile.stateNote,
    netAnnualUsd,
    grossAnnualUsd: grossRounded,
    totalTaxUsd: totalTaxRounded,
    livingTaxUsd: livingTaxRounded,
    extraDivTaxUsd: extraTaxRounded,
    extraAnnualTaxDrag: finalExtraCap > 0 ? extraDivTaxUsd / finalExtraCap : 0,
    federalTaxUsd: Math.round(federalTaxUsd + niitTaxUsd),
    niitTaxUsd: Math.round(niitTaxUsd),
    stateLocalTaxUsd: Math.round(stateLocalTaxUsd),
    effectiveRateOnGross: totalTaxRounded / totalCashDenom,
    taxGrossUpCapitalUsd: Math.round(livingTaxRounded * minMultiple),
    ordinaryDivUsd: Math.round(ordinaryDivUsd),
    qualifiedDivUsd: Math.round(qualifiedDivUsd),
    sellGainUsd: Math.round(sellGainUsd),
  }
}
