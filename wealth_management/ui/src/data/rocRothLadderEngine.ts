/**
 * 21-Year US Early-Retirement ROC + Roth 5-Year Conversion Ladder + ACA Subsidy Engine
 *
 * Models the exact two-bucket tax-arbitrage lifecycle in today's real (CPI-indexed) dollars:
 * - 4-segment Income Base (default: OilGas 35% EPD/MPLX + BDC 25% ARCC/OBDC + QQQI 25% + SCHD/XLU 15%)
 * - 3 account placement strategies:
 *   1. 'bdc_in_ret'      -> BDC in 401k/IRA; OilGas + QQQI + SCHD/XLU in Taxable (default audited setup)
 *   2. 'bdc_qqqi_in_ret' -> BDC + QQQI both in 401k/Roth; OilGas + SCHD/XLU in Taxable (eliminates Yr-8 QQQI jump)
 *   3. 'all_taxable'     -> 100% in Taxable (baseline contrast showing why BDC belongs in retirement accounts)
 * - Exact year-by-year ROC cost-basis depletion (QQQI ~7 yrs, EPD/MPLX ~16 yrs)
 * - Exact 5-year Roth Conversion Ladder unlocking (tax-free, penalty-free, $0 MAGI before age 59.5!)
 * - Exact cross-account cash swap in Years 1–5 (sell high-basis attack lot for cash; 401k BDC div buys back shares)
 * - Exact 2026/2027 IRS Federal + 10-State Income Tax & CMS Age-Curved ACA Marketplace Subsidy!
 */

import {
  calcAnnualFederalAndStateTax,
  evaluateAcaForMagi,
  HOUSEHOLD_PRESETS,
  US_STATE_PROFILES,
  type HouseholdPreset,
  type UsStateId,
} from './usTaxAcaEngine'

export type PlacementMode = 'bdc_in_ret' | 'bdc_qqqi_in_ret' | 'all_taxable'

export interface RocRothLadderParams {
  stateId: UsStateId
  householdPreset: HouseholdPreset
  placementMode: PlacementMode
  /** Total Income Base Capital ($), split across OilGas / BDC / QQQI / SCHD+XLU */
  incomeBaseUsd: number
  /** Target ACA MAGI ceiling ($/yr in today's dollars, e.g. $78,000 to stay safely under $80k / 400% FPL) */
  targetMagiUsd: number
  /** Annual qualified dividends + emergency cash interest from Attack Bucket ($/yr) */
  attackDivUsd: number
  /** Initial Traditional 401(k) / Traditional IRA balance ($) */
  initial401kUsd: number
  /** Initial Roth IRA balance ($) */
  initialRothUsd: number
  /** Starting retirement age (default 40 -> Year 21 is age 60, right after 59.5 unlock!) */
  startAge: number
  /** Years 1–5 annual high-basis taxable stock sale proceeds to bridge living before Roth ladder unlocks */
  bridgeSellYears1To5Usd: number
  /** Realized gain fraction on the high-basis bridge lot sold in Years 1–5 (SpecID ~20%) */
  bridgeSellGainRatio: number
  /** Annual tax-free Roth withdrawal once age >= 60 (59.5+ unlocked) */
  post595RothPullUsd: number
  /** Segment weights (will be normalized to sum = 1) */
  weights: {
    oilGas: number // EPD 65% + MPLX 35% -> ~6.5% yield, 85% ROC
    bdc: number // ARCC 65% + OBDC 35% -> ~11.4% yield, 100% ordinary
    qqqi: number // QQQI -> ~14.0% yield, 95% ROC
    defDiv: number // SCHD 50% + XLU 50% -> ~3.0% yield, 100% qualified
  }
  /** Number of years to simulate (default 21) */
  years?: number
}

export interface RocRothYearRow {
  year: number
  age: number
  phaseTag: string
  phaseTone: 'indigo' | 'teal' | 'emerald' | 'amber' | 'violet'
  // Cash inflows hitting checking account
  taxableDivCashUsd: number // OilGas + (QQQI if taxable) + (BDC if taxable) + SCHD/XLU + Attack Div
  shelteredDivCashUsd: number // Tax-free dividends accruing inside 401k/Roth (e.g. BDC +/- QQQI)
  bridgeSellCashUsd: number
  rothLadderPullUsd: number // 0% tax, 0% penalty, $0 MAGI!
  // Tax planning action
  rothConversionUsd: number // 401k -> Roth conversion executed this year (unlocks at year + 5)
  // MAGI & Taxes
  baseMagiUsd: number // MAGI before Roth conversion & bridge sell gain
  totalMagiUsd: number // Final ACA MAGI on Form 1040
  acaCliff400Usd: number
  isOverCliff: boolean
  isOverTargetMagi: boolean
  federalTaxUsd: number
  stateTaxUsd: number
  totalTaxUsd: number
  // ACA Healthcare (age-adjusted via real CMS curve!)
  acaFullStickerUsd: number
  acaOutOfPocketUsd: number
  acaSubsidySavedUsd: number
  acaFplPct: number
  // Net Spendable Cash
  netSpendAfterTaxUsd: number // TaxableCash + BridgeSell + RothPull - TotalTax
  netSpendAfterTaxAndAcaUsd: number // Above minus ACA out-of-pocket premium
  // Basis & Account Balances (End of Year, real $)
  oilGasBasisEndUsd: number
  qqqiBasisEndUsd: number
  trad401kEndUsd: number
  rothEndUsd: number
  // Breakdown of current year ROC deferred
  rocDeferredUsd: number
}

export interface RocRothSimulationResult {
  params: RocRothLadderParams
  rows: RocRothYearRow[]
  // Dollar allocations at Year 0
  alloc: {
    oilGasUsd: number
    epdUsd: number
    mplxUsd: number
    bdcUsd: number
    arccUsd: number
    obdcUsd: number
    qqqiUsd: number
    defDivUsd: number
    schdUsd: number
    xluUsd: number
    taxableBaseUsd: number
    retiredBaseUsd: number
    blendedYieldPct: number
  }
  // Key milestones
  qqqiBasisZeroYear: number | null
  oilGasBasisZeroYear: number | null
  firstBreachTargetYear: number | null
  firstBreachCliffYear: number | null
  // Summary KPIs across all 21 years (today's real $)
  avgNetSpendAfterTaxUsd: number
  minNetSpendAfterTaxUsd: number
  maxNetSpendAfterTaxUsd: number
  avgNetSpendAfterTaxAndAcaUsd: number
  totalFederalTax21YUsd: number
  totalStateTax21YUsd: number
  totalTax21YUsd: number
  zeroFedTaxYearsCount: number
  totalAcaSubsidySaved21YUsd: number
  totalRothConverted21YUsd: number
  endingRothVaultUsd: number
  ending401kUsd: number
  avgEffectiveTaxRatePct: number
  acaCliff400Usd: number
}

export const DEFAULT_LADDER_WEIGHTS = {
  oilGas: 0.35,
  bdc: 0.25,
  qqqi: 0.25,
  defDiv: 0.15,
}

// Verified 2026 TTM yields & tax properties
const OILGAS_YIELD = 0.065 // 65% EPD (5.95%) + 35% MPLX (7.6%)
const OILGAS_ROC_SHARE = 0.85
const OILGAS_REAL_DIV_GROWTH = 0.015 // +1.5% real dividend growth above CPI

const BDC_YIELD = 0.114 // 65% ARCC (10.7%) + 35% OBDC (12.9%)
const BDC_REAL_DIV_GROWTH = 0.0

const QQQI_YIELD = 0.14
const QQQI_ROC_SHARE = 0.95
const QQQI_REAL_DIV_GROWTH = 0.0

const DEF_YIELD = 0.03 // 50% SCHD (3.06%) + 50% XLU (2.92%)
const DEF_REAL_DIV_GROWTH = 0.025 // +2.5% real dividend growth above CPI

export function simulateRocRothLadder21Y(rawParams: RocRothLadderParams): RocRothSimulationResult {
  const years = rawParams.years ?? 21
  const household = HOUSEHOLD_PRESETS[rawParams.householdPreset]
  const stateProfile = US_STATE_PROFILES[rawParams.stateId]
  const acaCliff400Usd = Math.round(household.fpl2027 * (stateProfile.isHighFplState ? 1.15 : 1.0)) * 4

  // Normalize weights cleanly
  const wSum =
    Math.max(0, rawParams.weights.oilGas) +
    Math.max(0, rawParams.weights.bdc) +
    Math.max(0, rawParams.weights.qqqi) +
    Math.max(0, rawParams.weights.defDiv)
  const norm = wSum > 0 ? wSum : 1
  const wOG = Math.max(0, rawParams.weights.oilGas) / norm
  const wBDC = Math.max(0, rawParams.weights.bdc) / norm
  const wQQQI = Math.max(0, rawParams.weights.qqqi) / norm
  const wDef = Math.max(0, rawParams.weights.defDiv) / norm

  const base = Math.max(0, rawParams.incomeBaseUsd)
  const oilGasUsd = Math.round(base * wOG)
  const bdcUsd = Math.round(base * wBDC)
  const qqqiUsd = Math.round(base * wQQQI)
  const defDivUsd = Math.round(base * wDef)

  const bdcInTaxable = rawParams.placementMode === 'all_taxable'
  const qqqiInTaxable = rawParams.placementMode !== 'bdc_qqqi_in_ret'
  // OilGas (K-1 MLP) MUST always stay in Taxable (never IRA/401k due to UBTI Form 990-T!)
  const taxableBaseUsd =
    oilGasUsd + defDivUsd + (qqqiInTaxable ? qqqiUsd : 0) + (bdcInTaxable ? bdcUsd : 0)
  const retiredBaseUsd = base - taxableBaseUsd
  const blendedYieldPct =
    wOG * OILGAS_YIELD + wBDC * BDC_YIELD + wQQQI * QQQI_YIELD + wDef * DEF_YIELD

  let ogBasis = oilGasUsd
  let qqqiBasis = qqqiInTaxable ? qqqiUsd : 0
  let ogDiv = oilGasUsd * OILGAS_YIELD
  let bdcDiv = bdcUsd * BDC_YIELD
  let qqqiDiv = qqqiUsd * QQQI_YIELD
  let defDiv = defDivUsd * DEF_YIELD
  let atkDiv = Math.max(0, rawParams.attackDivUsd)

  let trad401k = Math.max(0, rawParams.initial401kUsd)
  let rothBal = Math.max(0, rawParams.initialRothUsd)
  const convHistory: Record<number, number> = {}

  let qqqiBasisZeroYear: number | null = null
  let oilGasBasisZeroYear: number | null = null
  let firstBreachTargetYear: number | null = null
  let firstBreachCliffYear: number | null = null

  const rows: RocRothYearRow[] = []

  for (let yr = 1; yr <= years; yr++) {
    const age = rawParams.startAge + yr - 1

    // 1. OilGas ROC vs Taxable (always in Taxable!)
    const ogRocPot = ogDiv * OILGAS_ROC_SHARE
    let ogRoc = 0
    let ogOrd = 0
    let ogLtcg = 0
    if (ogBasis >= ogRocPot) {
      ogRoc = ogRocPot
      ogBasis -= ogRoc
      ogOrd = ogDiv - ogRoc
    } else if (ogBasis > 0) {
      ogRoc = ogBasis
      ogBasis = 0
      ogOrd = ogDiv * (1 - OILGAS_ROC_SHARE)
      ogLtcg = Math.max(0, ogDiv - ogRoc - ogOrd)
      if (oilGasBasisZeroYear === null) oilGasBasisZeroYear = yr
    } else {
      ogRoc = 0
      ogOrd = ogDiv * (1 - OILGAS_ROC_SHARE)
      ogLtcg = ogDiv * OILGAS_ROC_SHARE // Distributions in excess of $0 basis = LTCG
      if (oilGasBasisZeroYear === null && oilGasUsd > 0) oilGasBasisZeroYear = yr
    }

    // 2. QQQI ROC vs LTCG (if held in Taxable; if in 401k/Roth -> $0 MAGI!)
    let qRoc = 0
    let qOrd = 0
    let qLtcg = 0
    if (qqqiInTaxable && qqqiUsd > 0) {
      const qRocPot = qqqiDiv * QQQI_ROC_SHARE
      if (qqqiBasis >= qRocPot) {
        qRoc = qRocPot
        qqqiBasis -= qRoc
        qOrd = qqqiDiv - qRoc
      } else if (qqqiBasis > 0) {
        qRoc = qqqiBasis
        qqqiBasis = 0
        qOrd = qqqiDiv * (1 - QQQI_ROC_SHARE)
        qLtcg = Math.max(0, qqqiDiv - qRoc - qOrd)
        if (qqqiBasisZeroYear === null) qqqiBasisZeroYear = yr
      } else {
        qRoc = 0
        qOrd = qqqiDiv * (1 - QQQI_ROC_SHARE)
        qLtcg = qqqiDiv * QQQI_ROC_SHARE
        if (qqqiBasisZeroYear === null) qqqiBasisZeroYear = yr
      }
    }

    // 3. BDC Ordinary Income (if in Taxable -> 100% ordinary MAGI; if in 401k/Roth -> $0 MAGI!)
    const bdcTaxableOrd = bdcInTaxable ? bdcDiv : 0

    // Cash actually hitting Taxable checking account vs inside retirement shell
    const taxableDivCashUsd =
      ogDiv +
      defDiv +
      atkDiv +
      (qqqiInTaxable ? qqqiDiv : 0) +
      (bdcInTaxable ? bdcDiv : 0)
    const shelteredDivCashUsd =
      (qqqiInTaxable ? 0 : qqqiDiv) + (bdcInTaxable ? 0 : bdcDiv)

    const baseOrd = ogOrd + qOrd + bdcTaxableOrd
    const basePref = ogLtcg + qLtcg + defDiv + atkDiv
    const baseMagiUsd = baseOrd + basePref
    const headroom = Math.max(0, rawParams.targetMagiUsd - baseMagiUsd)

    // Unlocked Roth conversion principal from 5 years ago!
    const rothUnlocked = convHistory[yr - 5] || 0

    let bridgeSellCashUsd = 0
    let bridgeSellGainUsd = 0
    let rothLadderPullUsd = 0
    let rothConversionUsd = 0

    if (yr <= 5) {
      // Years 1–5: Bridge living with high-basis stock sale (401k sheltered BDC div buys back shares!),
      // and maximize Roth Conversion up to target MAGI ceiling!
      bridgeSellCashUsd = Math.max(0, rawParams.bridgeSellYears1To5Usd)
      bridgeSellGainUsd = bridgeSellCashUsd * Math.max(0, Math.min(0.9, rawParams.bridgeSellGainRatio))
      rothConversionUsd = Math.min(trad401k, Math.max(0, headroom - bridgeSellGainUsd))
      rothLadderPullUsd = 0
    } else if (age < 60) {
      // Years 6..age 59: Spend unlocked 5-year Roth Conversion Ladder (0% tax, 0% penalty, $0 MAGI!)
      rothLadderPullUsd = Math.min(rothBal, rothUnlocked)
      rothConversionUsd = Math.min(trad401k, headroom)
    } else {
      // Age 60+ (past 59.5!): Entire Roth IRA vault unlocked tax-free & 0-MAGI!
      rothLadderPullUsd = Math.min(rothBal, Math.max(0, rawParams.post595RothPullUsd))
      rothConversionUsd = Math.min(trad401k, headroom)
    }

    convHistory[yr] = rothConversionUsd

    const totalOrdUsd = baseOrd + rothConversionUsd
    const totalPrefUsd = basePref + bridgeSellGainUsd
    const totalMagiUsd = totalOrdUsd + totalPrefUsd

    const taxRes = calcAnnualFederalAndStateTax({
      stateId: rawParams.stateId,
      household,
      ordIncomeUsd: totalOrdUsd,
      prefIncomeUsd: totalPrefUsd,
      trad401kConversionOrDrawUsd: rothConversionUsd,
      realizedLtcgOnlyUsd: ogLtcg + qLtcg + bridgeSellGainUsd,
    })

    // Evaluate ACA Marketplace subsidy at actual age (capped at 64 since 65+ moves to Medicare)
    const isMedicare = age >= 65
    const acaEval = evaluateAcaForMagi({
      magiUsd: totalMagiUsd,
      stateId: rawParams.stateId,
      household,
      adultAge: Math.min(64, Math.max(21, age)),
      sellGainRatio: rawParams.bridgeSellGainRatio,
    })

    const acaFullStickerUsd = isMedicare ? 0 : acaEval.fullStickerAnnualUsd
    const acaOutOfPocketUsd = isMedicare ? 0 : acaEval.actualOutOfPocketAnnualUsd
    const acaSubsidySavedUsd = isMedicare ? 0 : acaEval.annualSubsidySavedUsd

    const isOverTargetMagi = totalMagiUsd > rawParams.targetMagiUsd + 250
    const isOverCliff = !isMedicare && totalMagiUsd > acaCliff400Usd
    if (isOverTargetMagi && firstBreachTargetYear === null) firstBreachTargetYear = yr
    if (isOverCliff && firstBreachCliffYear === null) firstBreachCliffYear = yr

    const netSpendAfterTaxUsd =
      taxableDivCashUsd + bridgeSellCashUsd + rothLadderPullUsd - taxRes.totalTaxUsd
    const netSpendAfterTaxAndAcaUsd = netSpendAfterTaxUsd - acaOutOfPocketUsd

    // Phase classification badge
    let phaseTag = '稳态巡航'
    let phaseTone: RocRothYearRow['phaseTone'] = 'emerald'
    if (age >= 65) {
      phaseTag = 'Medicare 阶段'
      phaseTone = 'violet'
    } else if (age >= 60) {
      phaseTag = '59.5岁全面解封'
      phaseTone = 'violet'
    } else if (yr <= 5) {
      phaseTag = 'ROC蓄水 + 狂搭梯'
      phaseTone = 'indigo'
    } else if (qqqiBasisZeroYear === yr) {
      phaseTag = 'QQQI 基数归0'
      phaseTone = 'amber'
    } else if (oilGasBasisZeroYear === yr) {
      phaseTag = '油气基数归0'
      phaseTone = 'amber'
    } else if (taxRes.netFederalTaxUsd === 0) {
      phaseTag = '零联邦税窗口'
      phaseTone = 'emerald'
    } else {
      phaseTag = 'Roth 梯子解锁'
      phaseTone = 'teal'
    }

    // Compound retirement balances in real terms (6.0% real on 401k, 6.5% real on Roth)
    trad401k = Math.max(0, (trad401k - rothConversionUsd) * 1.06)
    rothBal = Math.max(0, (rothBal + rothConversionUsd - rothLadderPullUsd) * 1.065)

    rows.push({
      year: yr,
      age,
      phaseTag,
      phaseTone,
      taxableDivCashUsd: Math.round(taxableDivCashUsd),
      shelteredDivCashUsd: Math.round(shelteredDivCashUsd),
      bridgeSellCashUsd: Math.round(bridgeSellCashUsd),
      rothLadderPullUsd: Math.round(rothLadderPullUsd),
      rothConversionUsd: Math.round(rothConversionUsd),
      baseMagiUsd: Math.round(baseMagiUsd),
      totalMagiUsd: Math.round(totalMagiUsd),
      acaCliff400Usd,
      isOverCliff,
      isOverTargetMagi,
      federalTaxUsd: taxRes.netFederalTaxUsd,
      stateTaxUsd: taxRes.stateLocalTaxUsd,
      totalTaxUsd: taxRes.totalTaxUsd,
      acaFullStickerUsd,
      acaOutOfPocketUsd,
      acaSubsidySavedUsd,
      acaFplPct: acaEval.fplPct,
      netSpendAfterTaxUsd: Math.round(netSpendAfterTaxUsd),
      netSpendAfterTaxAndAcaUsd: Math.round(netSpendAfterTaxAndAcaUsd),
      oilGasBasisEndUsd: Math.round(ogBasis),
      qqqiBasisEndUsd: Math.round(qqqiBasis),
      trad401kEndUsd: Math.round(trad401k),
      rothEndUsd: Math.round(rothBal),
      rocDeferredUsd: Math.round(ogRoc + qRoc),
    })

    // Advance real dividends for next year
    ogDiv *= 1 + OILGAS_REAL_DIV_GROWTH
    bdcDiv *= 1 + BDC_REAL_DIV_GROWTH
    qqqiDiv *= 1 + QQQI_REAL_DIV_GROWTH
    defDiv *= 1 + DEF_REAL_DIV_GROWTH
    // Attack bucket modest real dividend drift (+0.5%/yr capped at +10%)
    atkDiv = Math.min(rawParams.attackDivUsd * 1.1, atkDiv * 1.005)
  }

  const n = Math.max(rows.length, 1)
  const totalNetSpend = rows.reduce((s, r) => s + r.netSpendAfterTaxUsd, 0)
  const totalNetSpendAca = rows.reduce((s, r) => s + r.netSpendAfterTaxAndAcaUsd, 0)
  const totalFederalTax21YUsd = rows.reduce((s, r) => s + r.federalTaxUsd, 0)
  const totalStateTax21YUsd = rows.reduce((s, r) => s + r.stateTaxUsd, 0)
  const totalTax21YUsd = rows.reduce((s, r) => s + r.totalTaxUsd, 0)
  const totalGrossCash = rows.reduce(
    (s, r) => s + r.taxableDivCashUsd + r.bridgeSellCashUsd + r.rothLadderPullUsd,
    0
  )

  return {
    params: rawParams,
    rows,
    alloc: {
      oilGasUsd,
      epdUsd: Math.round(oilGasUsd * 0.65),
      mplxUsd: oilGasUsd - Math.round(oilGasUsd * 0.65),
      bdcUsd,
      arccUsd: Math.round(bdcUsd * 0.65),
      obdcUsd: bdcUsd - Math.round(bdcUsd * 0.65),
      qqqiUsd,
      defDivUsd,
      schdUsd: Math.round(defDivUsd * 0.5),
      xluUsd: defDivUsd - Math.round(defDivUsd * 0.5),
      taxableBaseUsd,
      retiredBaseUsd,
      blendedYieldPct,
    },
    qqqiBasisZeroYear,
    oilGasBasisZeroYear,
    firstBreachTargetYear,
    firstBreachCliffYear,
    avgNetSpendAfterTaxUsd: Math.round(totalNetSpend / n),
    minNetSpendAfterTaxUsd: Math.min(...rows.map((r) => r.netSpendAfterTaxUsd)),
    maxNetSpendAfterTaxUsd: Math.max(...rows.map((r) => r.netSpendAfterTaxUsd)),
    avgNetSpendAfterTaxAndAcaUsd: Math.round(totalNetSpendAca / n),
    totalFederalTax21YUsd,
    totalStateTax21YUsd,
    totalTax21YUsd,
    zeroFedTaxYearsCount: rows.filter((r) => r.federalTaxUsd === 0).length,
    totalAcaSubsidySaved21YUsd: rows.reduce((s, r) => s + r.acaSubsidySavedUsd, 0),
    totalRothConverted21YUsd: rows.reduce((s, r) => s + r.rothConversionUsd, 0),
    endingRothVaultUsd: rows[rows.length - 1]?.rothEndUsd ?? 0,
    ending401kUsd: rows[rows.length - 1]?.trad401kEndUsd ?? 0,
    avgEffectiveTaxRatePct: totalGrossCash > 0 ? (totalTax21YUsd / totalGrossCash) * 100 : 0,
    acaCliff400Usd,
  }
}

/**
 * Binary-search the maximum Income Base capital ($) that keeps ALL 20 years strictly <= targetMagiUsd!
 */
export function solveMaxSafeIncomeBaseUsd(
  params: Omit<RocRothLadderParams, 'incomeBaseUsd'>
): number {
  let lo = 100_000
  let hi = 4_000_000
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    const sim = simulateRocRothLadder21Y({ ...params, incomeBaseUsd: mid })
    // Check base MAGI across all 20 years (excluding Year 21) does not exceed targetMagiUsd
    const maxBaseMagi = Math.max(...sim.rows.slice(0, 20).map((r) => r.baseMagiUsd))
    if (maxBaseMagi <= params.targetMagiUsd) {
      lo = mid
    } else {
      hi = mid
    }
  }
  return Math.max(100_000, Math.floor(lo / 10_000) * 10_000)
}
