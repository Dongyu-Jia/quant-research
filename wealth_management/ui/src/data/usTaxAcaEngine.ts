/**
 * US Retirement Tax & ACA Healthcare Subsidy Planning Engine (2026/2027 IRS & State Law)
 *
 * Covers:
 * - Asset-level dividend/interest tax character (Non-qualified ordinary BDCs, State-exempt US Treasuries,
 *   Qualified dividends, ROC basis deferral, Zero-dividend compounders, 28% GLD collectibles cap)
 * - Account shell placement per holding: Taxable Brokerage vs Tax-Sheltered (IRA/401k/Roth)
 * - Exact fixed-point solver for annual required share sales (bridging after-tax living expenses + tax bill)
 * - 2026/2027 Federal ordinary brackets, stacked 0%/15%/20% LTCG/QualDiv brackets, 3.8% NIIT,
 *   OBBBA Child Tax Credit ($2,300/child for 2027, phaseout $400k MFJ / $200k Single)
 * - 10 major US states / cities (WA, TX, NV, FL, CA, NY+NYC, AZ, GA, IL, HI)
 * - Exact 2027 ACA Marketplace subsidy & 400% FPL hard cliff (expired IRA enhancements -> cliff returned!),
 *   IRS Rev. Proc. 2025-25 applicable percentages, CMS age rating curve, CSR Silver tiers,
 *   WA Cascade Care Savings ($55/adult/mo <=250% FPL), and state kids CHIP/Medicaid (WA Apple Health, CA Medi-Cal, NY CHP)
 * - Exact Cliff Headroom & "Extra Stock You Can Sell Before Hitting the Cliff" calculator!
 */

export type AccountShell = 'taxable' | 'trad401k' | 'roth' | 'mixed'

export type HouseholdPreset = '1_single' | '2_couple' | '3_family' | '4_family'

export type UsStateId =
  | 'WA'
  | 'TX'
  | 'NV'
  | 'FL'
  | 'CA'
  | 'NY_NYC'
  | 'AZ'
  | 'GA'
  | 'IL'
  | 'HI'

export interface HoldingItem {
  ticker: string
  name: string
  short: string
  amountUsd: number // total = taxableUsd + trad401kUsd + rothUsd
  taxableUsd: number // ordinary taxable brokerage dollars
  trad401kUsd: number // Traditional 401(k) / Traditional IRA pre-tax dollars
  rothUsd: number // Roth IRA / Roth 401(k) tax-free dollars
  shell: AccountShell
  yieldPct: number // annual cash yield (e.g. 0.085 = 8.5%)
  ordShare: number // non-qualified ordinary dividend share
  treasuryShare: number // US Treasury interest (state tax exempt!)
  qualShare: number // qualified dividend / preferential LTCG rate share
  rocShare: number // return of capital (defers current-year MAGI)
  isCollectible?: boolean // GLD 28% federal cap on realized gains
  sellPriority: 'steady' | 'growth' // steady assets sold first to bridge living gap
  taxTag: string
  color: string
}

export function deriveAccountShell(taxableUsd: number, trad401kUsd: number, rothUsd: number): AccountShell {
  const t = Math.max(0, taxableUsd)
  const k = Math.max(0, trad401kUsd)
  const r = Math.max(0, rothUsd)
  const activeCount = (t > 1 ? 1 : 0) + (k > 1 ? 1 : 0) + (r > 1 ? 1 : 0)
  if (activeCount > 1) return 'mixed'
  if (k > 1) return 'trad401k'
  if (r > 1) return 'roth'
  return 'taxable'
}

export function normalizeHoldingBuckets(
  h: HoldingItem,
  nextTaxable: number,
  next401k: number,
  nextRoth: number
): HoldingItem {
  const taxableUsd = Math.max(0, Math.round(nextTaxable))
  const trad401kUsd = Math.max(0, Math.round(next401k))
  const rothUsd = Math.max(0, Math.round(nextRoth))
  const amountUsd = taxableUsd + trad401kUsd + rothUsd
  return {
    ...h,
    amountUsd,
    taxableUsd,
    trad401kUsd,
    rothUsd,
    shell: deriveAccountShell(taxableUsd, trad401kUsd, rothUsd),
  }
}

export interface TaxCatalogMeta {
  ticker: string
  name: string
  short: string
  yieldPct: number
  ordShare: number
  treasuryShare: number
  qualShare: number
  rocShare: number
  isCollectible?: boolean
  sellPriority: 'steady' | 'growth'
  taxTag: string
  color: string
}

export const ASSET_TAX_CATALOG: Record<string, TaxCatalogMeta> = {
  GLD: {
    ticker: 'GLD',
    name: '现货黄金 ETF',
    short: '黄金',
    yieldPct: 0.0,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    isCollectible: true,
    sellPriority: 'steady',
    taxTag: '零分红 · 卖出28%封顶',
    color: '#D97706',
  },
  BDC_TOP: {
    ticker: 'BDC_TOP',
    name: '5大蓝筹BDC (ARCC/MAIN/OBDC/HTGC/CSWC)',
    short: '5大BDC',
    yieldPct: 0.085,
    ordShare: 1.0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '非合格普通分红 8.5%',
    color: '#DC2626',
  },
  'BRK-B': {
    ticker: 'BRK-B',
    name: '伯克希尔多元控股',
    short: '伯克希尔',
    yieldPct: 0.0,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'growth',
    taxTag: '零分红 · LTCG控税神器',
    color: '#2563EB',
  },
  MLPX: {
    ticker: 'MLPX',
    name: '北美能源管道 ETF (1099-DIV)',
    short: '能源管道',
    yieldPct: 0.055,
    ordShare: 0.15,
    treasuryShare: 0,
    qualShare: 0.7,
    rocShare: 0.15,
    sellPriority: 'steady',
    taxTag: '70%合格 + 15%ROC 5.5%',
    color: '#EA580C',
  },
  XLU: {
    ticker: 'XLU',
    name: '美国公用事业与电力 ETF',
    short: '公用电力',
    yieldPct: 0.032,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '100%合格股息 3.2%',
    color: '#0D9488',
  },
  XLP: {
    ticker: 'XLP',
    name: '美国必需消费品 ETF',
    short: '必需消费',
    yieldPct: 0.025,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '100%合格股息 2.5%',
    color: '#059669',
  },
  SCHD: {
    ticker: 'SCHD',
    name: '美国高质量红利股 ETF',
    short: '高质量红利',
    yieldPct: 0.033,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '100%合格股息 3.3%',
    color: '#16A34A',
  },
  SGOV: {
    ticker: 'SGOV',
    name: '0–3个月美国超短国债',
    short: '超短美债',
    yieldPct: 0.042,
    ordShare: 0,
    treasuryShare: 1.0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '美债息 4.2% · 全美免州税',
    color: '#0284C7',
  },
  QQQ: {
    ticker: 'QQQ',
    name: '纳斯达克100科技指数 ETF',
    short: '纳指100',
    yieldPct: 0.006,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'growth',
    taxTag: '极低合格息 0.6%',
    color: '#4F46E5',
  },
  QQQI: {
    ticker: 'QQQI',
    name: '纳指高息期权增强 ETF (95% ROC)',
    short: '期权高息',
    yieldPct: 0.14,
    ordShare: 0.05,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0.95,
    sellPriority: 'steady',
    taxTag: '1256期权 · 95%ROC 14.0%',
    color: '#9333EA',
  },
  QLD: {
    ticker: 'QLD',
    name: '2倍杠杆纳斯达克100 ETF',
    short: '2×纳指',
    yieldPct: 0.0,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'growth',
    taxTag: '零分红高成长',
    color: '#7C3AED',
  },
  SPY: {
    ticker: 'SPY',
    name: '标普500大盘 ETF',
    short: '标普500',
    yieldPct: 0.013,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'growth',
    taxTag: '低合格股息 1.3%',
    color: '#1D4ED8',
  },
  XLG: {
    ticker: 'XLG',
    name: '标普500前50核心巨头 ETF',
    short: '标普50巨头',
    yieldPct: 0.009,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'growth',
    taxTag: '低合格股息 0.9%',
    color: '#3B82F6',
  },
  XLE: {
    ticker: 'XLE',
    name: '美国石油能源 ETF',
    short: '能源ETF',
    yieldPct: 0.032,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '100%合格股息 3.2%',
    color: '#B45309',
  },
  TLT: {
    ticker: 'TLT',
    name: '20年+美国长期国债 ETF',
    short: '长债ETF',
    yieldPct: 0.043,
    ordShare: 0,
    treasuryShare: 1.0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '美债息 4.3% · 全美免州税',
    color: '#0369A1',
  },
  IEF: {
    ticker: 'IEF',
    name: '7–10年美国中期国债 ETF',
    short: '中债ETF',
    yieldPct: 0.039,
    ordShare: 0,
    treasuryShare: 1.0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '美债息 3.9% · 全美免州税',
    color: '#0EA5E9',
  },
  ARCC: {
    ticker: 'ARCC',
    name: 'Ares Capital (最大蓝筹BDC)',
    short: 'ARCC',
    yieldPct: 0.107,
    ordShare: 1.0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '非合格普通分红 10.7%',
    color: '#EF4444',
  },
  OBDC: {
    ticker: 'OBDC',
    name: 'Blue Owl Capital (蓝筹外管BDC)',
    short: 'OBDC',
    yieldPct: 0.129,
    ordShare: 1.0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '非合格普通分红 12.9%',
    color: '#F43F5E',
  },
  MAIN: {
    ticker: 'MAIN',
    name: 'Main Street Capital (内管BDC)',
    short: 'MAIN',
    yieldPct: 0.075,
    ordShare: 1.0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '非合格普通分红 7.5%',
    color: '#F97316',
  },
  CSWC: {
    ticker: 'CSWC',
    name: 'Capital Southwest (内管BDC)',
    short: 'CSWC',
    yieldPct: 0.10,
    ordShare: 1.0,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '非合格普通分红 10.0%',
    color: '#E11D48',
  },
  EPD: {
    ticker: 'EPD',
    name: 'Enterprise Products (MLP管道)',
    short: 'EPD',
    yieldPct: 0.06,
    ordShare: 0.15,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0.85,
    sellPriority: 'steady',
    taxTag: '85%ROC递延 6.0% (K-1)',
    color: '#C2410C',
  },
  MPLX: {
    ticker: 'MPLX',
    name: 'MPLX LP (高息管道MLP)',
    short: 'MPLX',
    yieldPct: 0.076,
    ordShare: 0.15,
    treasuryShare: 0,
    qualShare: 0,
    rocShare: 0.85,
    sellPriority: 'steady',
    taxTag: '85%ROC递延 7.6% (K-1)',
    color: '#9A3412',
  },
  MO: {
    ticker: 'MO',
    name: 'Altria (高息消费现金牛)',
    short: 'MO',
    yieldPct: 0.076,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'steady',
    taxTag: '100%合格股息 7.6%',
    color: '#65A30D',
  },
}

export function buildHoldingFromTicker(
  ticker: string,
  amountUsd: number,
  shell: Exclude<AccountShell, 'mixed'> = 'taxable'
): HoldingItem {
  const amt = Math.max(0, Math.round(amountUsd))
  const taxableUsd = shell === 'taxable' ? amt : 0
  const trad401kUsd = shell === 'trad401k' ? amt : 0
  const rothUsd = shell === 'roth' ? amt : 0
  const known = ASSET_TAX_CATALOG[ticker]
  if (known) {
    return { ...known, amountUsd: amt, taxableUsd, trad401kUsd, rothUsd, shell }
  }
  return {
    ticker,
    name: `${ticker} 股票 / ETF`,
    short: ticker,
    amountUsd: amt,
    taxableUsd,
    trad401kUsd,
    rothUsd,
    shell,
    yieldPct: 0.015,
    ordShare: 0,
    treasuryShare: 0,
    qualShare: 1.0,
    rocShare: 0,
    sellPriority: 'growth',
    taxTag: '默认合格股息 1.5%',
    color: '#64748B',
  }
}

/** Verified v9 Retirement Forever recommended base weights */
export const RETIREMENT_V9_WEIGHTS: Record<string, number> = {
  GLD: 0.2123,
  BDC_TOP: 0.1818,
  'BRK-B': 0.1618,
  MLPX: 0.1097,
  XLU: 0.1009,
  XLP: 0.0697,
  SCHD: 0.0489,
  SGOV: 0.0417,
  QQQ: 0.0372,
  QQQI: 0.0368,
}

/** Retirement v9 base + 25% extra growth rocket (QLD 35% + QQQ 35% + BDC_TOP 30%) */
export const RETIREMENT_V9_PLUS25_WEIGHTS: Record<string, number> = {
  BDC_TOP: 0.2054,
  GLD: 0.1698,
  'BRK-B': 0.1294,
  QQQ: 0.0998,
  MLPX: 0.0878,
  XLU: 0.0807,
  QLD: 0.0700,
  XLP: 0.0558,
  SCHD: 0.0391,
  SGOV: 0.0334,
  QQQI: 0.0294,
}

export function buildPortfolioFromWeights(
  weights: Record<string, number>,
  totalCapitalUsd: number,
  shelterHighYield = false
): HoldingItem[] {
  const entries = Object.entries(weights)
    .filter(([, w]) => w > 0.002)
    .sort((a, b) => b[1] - a[1])
  const sumW = entries.reduce((acc, [, w]) => acc + w, 0) || 1
  return entries.map(([tk, w]) => {
    const meta = ASSET_TAX_CATALOG[tk]
    const should401k =
      shelterHighYield &&
      Boolean(meta && (meta.ordShare >= 0.3 || meta.treasuryShare >= 0.5 || meta.yieldPct >= 0.04))
    return buildHoldingFromTicker(
      tk,
      (w / sumW) * totalCapitalUsd,
      should401k ? 'trad401k' : 'taxable'
    )
  })
}

/**
 * Optimal US Tax-Location Auto-Allocator given explicit Traditional 401(k)/IRA and Roth dollar budgets.
 * - Priority for Traditional 401(k)/IRA: highest tax-drag ordinary dividends & Treasury/bond interest
 *   (BDC_TOP, ARCC, MAIN, CSWC, QQQI, SGOV, TLT, IEF, MLPX...) so annual ordinary-rate tax drag is shielded!
 * - Priority for Roth IRA/401(k): highest long-term compounding growth (QLD, QQQ, XLG, SPY, BRK-B)
 *   or remaining high-yield assets so compounding & future retirement withdrawals are 0% tax & $0 MAGI forever!
 * - Remainder stays in Taxable Brokerage (low/zero-dividend flexible sellable assets & qualified dividends).
 */
export function allocatePortfolioByAccountBudgets(
  holdings: HoldingItem[],
  trad401kBudgetUsd: number,
  rothBudgetUsd: number
): HoldingItem[] {
  const total = holdings.reduce((s, h) => s + Math.max(0, h.amountUsd), 0)
  const cap401k = Math.max(0, Math.min(total, Math.round(trad401kBudgetUsd)))
  const capRoth = Math.max(0, Math.min(total - cap401k, Math.round(rothBudgetUsd)))

  // Initialize every holding as 100% taxable
  const alloc = holdings.map((h) => ({
    h,
    taxable: Math.max(0, Math.round(h.amountUsd)),
    k401: 0,
    roth: 0,
  }))

  // 1) Fill Traditional 401(k)/IRA with highest ordinary/tax-drag yield first
  //    CRITICAL IRS RULES:
  //    - NEVER put K-1 MLPs (EPD, MPLX) into 401k/IRA/Roth (UBTI > $1,000 triggers Form 990-T up to 37% tax!).
  //    - Keep QQQI in Taxable by default (95% ROC yrs 1-7 + 0% LTCG bracket; putting in 401k turns LTCG into ordinary income!).
  const isK1Mlp = (tk: string) => tk === 'EPD' || tk === 'MPLX'
  const taxDragScore = (h: HoldingItem) => {
    if (isK1Mlp(h.ticker)) return -999
    if (h.ticker === 'QQQI') return -50 // Keep QQQI in Taxable unless user explicitly overrides
    return (
      h.yieldPct * (h.ordShare * 3.0 + h.treasuryShare * 2.0 + h.qualShare * 0.9 + h.rocShare * 0.1) +
      (h.isCollectible ? 0.015 : 0)
    )
  }

  let rem401k = cap401k
  const order401k = [...alloc].sort((a, b) => taxDragScore(b.h) - taxDragScore(a.h))
  for (const item of order401k) {
    if (rem401k <= 0) break
    if (taxDragScore(item.h) < 0) continue
    const take = Math.min(item.taxable, rem401k)
    item.k401 += take
    item.taxable -= take
    rem401k -= take
  }

  // 2) Fill Roth with highest uncapped compounding growth first (NEVER K-1 MLPs; keep QQQI in Taxable so Roth keeps uncapped growth!)
  const rothScore = (h: HoldingItem) => {
    if (isK1Mlp(h.ticker)) return -999
    if (h.ticker === 'QQQI') return -50
    const growthBonus =
      h.ticker === 'QLD'
        ? 10
        : h.ticker === 'QQQ'
        ? 9
        : h.ticker === 'XLG'
        ? 8
        : h.ticker === 'SPY'
        ? 7
        : h.ticker === 'BRK-B'
        ? 6
        : h.sellPriority === 'growth'
        ? 5
        : 0
    return growthBonus + h.yieldPct * 20
  }

  let remRoth = capRoth
  const orderRoth = [...alloc].sort((a, b) => rothScore(b.h) - rothScore(a.h))
  for (const item of orderRoth) {
    if (remRoth <= 0) break
    if (rothScore(item.h) < 0) continue
    const take = Math.min(item.taxable, remRoth)
    item.roth += take
    item.taxable -= take
    remRoth -= take
  }

  return alloc.map((item) =>
    normalizeHoldingBuckets(item.h, item.taxable, item.k401, item.roth)
  )
}

export interface HouseholdConfig {
  id: HouseholdPreset
  label: string
  shortLabel: string
  size: number
  adults: number
  children: number
  filingStatus: 'single' | 'mfj'
  fpl2027: number // 2026 HHS Poverty Guidelines used for 2027 ACA plan year (contiguous 48 + DC)
}

export const HOUSEHOLD_PRESETS: Record<HouseholdPreset, HouseholdConfig> = {
  '1_single': {
    id: '1_single',
    label: '单身 (1人)',
    shortLabel: '1人单身',
    size: 1,
    adults: 1,
    children: 0,
    filingStatus: 'single',
    fpl2027: 15_960,
  },
  '2_couple': {
    id: '2_couple',
    label: '夫妻二人之家 (2人 · MFJ)',
    shortLabel: '二人之家',
    size: 2,
    adults: 2,
    children: 0,
    filingStatus: 'mfj',
    fpl2027: 21_640,
  },
  '3_family': {
    id: '3_family',
    label: '夫妻 + 1娃 三口之家 (3人 · MFJ)',
    shortLabel: '三口之家',
    size: 3,
    adults: 2,
    children: 1,
    filingStatus: 'mfj',
    fpl2027: 27_320,
  },
  '4_family': {
    id: '4_family',
    label: '夫妻 + 2娃 四口之家 (4人 · MFJ)',
    shortLabel: '四口之家',
    size: 4,
    adults: 2,
    children: 2,
    filingStatus: 'mfj',
    fpl2027: 33_000,
  },
}

export interface UsStateProfile {
  id: UsStateId
  name: string
  cityExample: string
  shortLabel: string
  taxRuleSummary: string
  /** 2026/2027 benchmark Silver plan monthly sticker premium for one 40-year-old non-smoker */
  slcspAge40Monthly: number
  /** Extra state-funded ACA premium subsidy per eligible adult per month (<=250% FPL) */
  stateAcaBonusAdultMonthly250: number
  /** State Kids Medicaid/CHIP upper FPL% threshold */
  kidsFreeFplPct: number
  kidsLowCostFplPct: number
  kidsLowCostMonthlyPerChild: number
  kidsProgramName: string
  /** BEA Regional Price Parity / Metro Cost-of-Living Index (US National Average = 1.00) */
  colIndex: number
  colNote: string
  /** Authentic Chinese dining, Asian supermarkets (99 Ranch/H Mart), Chinese-speaking medical & community score (0-10) */
  chineseScore: number
  chineseTag: string
  chineseNote: string
  isHighFplState?: boolean // HI has ~1.15x higher federal poverty line
}

export const US_STATE_PROFILES: Record<UsStateId, UsStateProfile> = {
  WA: {
    id: 'WA',
    name: '华盛顿州 (西雅图)',
    cityExample: '西雅图',
    shortLabel: '西雅图 WA',
    taxRuleSummary: '0% 州所得税（分红全免）；仅年实现长期利得超 $27万 征 7% · Cascade Care 州级补贴 + Apple Health 娃医保',
    slcspAge40Monthly: 590,
    stateAcaBonusAdultMonthly250: 55, // Verified 2026 WA Cascade Care Savings PMPM for federal-subsidy enrollees
    kidsFreeFplPct: 215,
    kidsLowCostFplPct: 317,
    kidsLowCostMonthlyPerChild: 25,
    kidsProgramName: 'WA Apple Health for Kids',
    colIndex: 1.18,
    colNote: '物价较全美均价 +18%（科技城房租餐饮偏高）',
    chineseScore: 8.8,
    chineseTag: 'Bellevue/东区成熟圈',
    chineseNote: '大华99/H Mart/宇和岛屋齐全，川粤火锅奶茶水准高，直飞亚洲近',
  },
  TX: {
    id: 'TX',
    name: '德克萨斯州 (休斯顿/奥斯汀/达拉斯)',
    cityExample: '休斯顿/奥斯汀',
    shortLabel: '德州 TX',
    taxRuleSummary: '0% 州所得税 & 0% 资本利得州税（联邦税+NIIT 即可）；注意德州无 Medicaid 扩围但 ≥100% FPL 即可领 ACA 补贴',
    slcspAge40Monthly: 560,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 144,
    kidsLowCostFplPct: 206,
    kidsLowCostMonthlyPerChild: 15,
    kidsProgramName: 'TX CHIP',
    colIndex: 0.96,
    colNote: '物价低于全美均价 4%（0州税 + 低生活成本）',
    chineseScore: 9.2,
    chineseTag: '休斯顿中国城/Plano顶流',
    chineseNote: '休斯顿 Bellaire/Katy/糖城 & 达拉斯 Plano 全美顶流粤川火锅+大华/百佳/H Mart',
  },
  NV: {
    id: 'NV',
    name: '内华达州 (拉斯维加斯)',
    cityExample: '拉斯维加斯',
    shortLabel: '拉斯维加斯 NV',
    taxRuleSummary: '0% 州所得税 + 全美最低房产税之一 (~0.55%)，双低税天堂',
    slcspAge40Monthly: 545,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 165,
    kidsLowCostFplPct: 205,
    kidsLowCostMonthlyPerChild: 20,
    kidsProgramName: 'NV Check Up',
    colIndex: 0.98,
    colNote: '物价略低于全美均价 2%（0州税 + 低房产税）',
    chineseScore: 8.5,
    chineseTag: 'Spring Mt 中国城宝藏',
    chineseNote: 'Spring Mountain 中国城中餐密度惊人，粤川台日韩宵夜全齐，开车4小时到洛杉矶',
  },
  FL: {
    id: 'FL',
    name: '佛罗里达州 (迈阿密/奥兰多/坦帕)',
    cityExample: '迈阿密/奥兰多',
    shortLabel: '佛州 FL',
    taxRuleSummary: '0% 州所得税 & 0% 资本利得州税；东南部基准银计划原价偏高（补贴绝对额也大）',
    slcspAge40Monthly: 645,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 140,
    kidsLowCostFplPct: 215,
    kidsLowCostMonthlyPerChild: 20,
    kidsProgramName: 'Florida KidCare',
    colIndex: 1.06,
    colNote: '物价较全美均价 +6%（0州税，房屋保险略贵）',
    chineseScore: 6.2,
    chineseTag: '中餐偏少 · 奥兰多略好',
    chineseNote: '十城中正宗中餐与华人密度最弱（奥兰多略好于迈阿密），较依赖网购亚超',
  },
  AZ: {
    id: 'AZ',
    name: '亚利桑那州 (凤凰城)',
    cityExample: '凤凰城',
    shortLabel: '凤凰城 AZ',
    taxRuleSummary: '2.5% 统一低平税（SGOV 免州税）+ 低房产税 (~0.6%)',
    slcspAge40Monthly: 535,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 147,
    kidsLowCostFplPct: 225,
    kidsLowCostMonthlyPerChild: 25,
    kidsProgramName: 'AZ KidsCare',
    colIndex: 0.99,
    colNote: '接近全美均价（2.5% 低平税 + 低房产税）',
    chineseScore: 7.0,
    chineseTag: 'Chandler/Mesa 成长中',
    chineseNote: '台积电带动 Chandler/Mesa 大华99/H Mart 与新派中餐增长，但总体规模属中档',
  },
  IL: {
    id: 'IL',
    name: '伊利诺伊州 (芝加哥)',
    cityExample: '芝加哥',
    shortLabel: '芝加哥 IL',
    taxRuleSummary: '4.95% 统一州税（普通账户分红与利得征 4.95%；401k/IRA 取款 100% 免州税！）',
    slcspAge40Monthly: 575,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 147,
    kidsLowCostFplPct: 318,
    kidsLowCostMonthlyPerChild: 30,
    kidsProgramName: 'IL All Kids',
    colIndex: 1.03,
    colNote: '物价较全美均价 +3%（一线都会高性价比）',
    chineseScore: 7.9,
    chineseTag: '老牌唐人街 + 西郊华人区',
    chineseNote: '芝加哥中国城与 Naperville 华人社区成熟，粤川东北菜齐全（冬季偏冷）',
  },
  GA: {
    id: 'GA',
    name: '乔治亚州 (亚特兰大)',
    cityExample: '亚特兰大',
    shortLabel: '亚特兰大 GA',
    taxRuleSummary: '5.19% 统一州税（62 岁以上退休收入享高额免税额；SGOV 免州税）',
    slcspAge40Monthly: 565,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 140,
    kidsLowCostFplPct: 252,
    kidsLowCostMonthlyPerChild: 20,
    kidsProgramName: 'GA PeachCare',
    colIndex: 0.95,
    colNote: '物价低于全美均价 5%（全美大都市极低生活成本）',
    chineseScore: 8.3,
    chineseTag: 'Duluth/Johns Creek 亚洲城',
    chineseNote: '美东南最强亚洲美食圈，Buford Hwy & Duluth 大华99/H Mart/川粤韩餐云集',
  },
  HI: {
    id: 'HI',
    name: '夏威夷州 (檀香山)',
    cityExample: '檀香山',
    shortLabel: '夏威夷 HI',
    taxRuleSummary: '分红累进最高 11%，长期利得州税封顶 7.25%；联邦贫困线高 15%（400% ACA 悬崖也高 15%！）',
    slcspAge40Monthly: 615,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 313,
    kidsLowCostFplPct: 313,
    kidsLowCostMonthlyPerChild: 0,
    kidsProgramName: 'HI Med-QUEST Kids',
    colIndex: 1.32,
    colNote: '物价较全美均价 +32%（海岛高房价与进口生活费）',
    chineseScore: 8.1,
    chineseTag: '亚裔过半 · 粤日菜极佳',
    chineseNote: '亚裔文化融入度全美最高，早茶/日料/海鲜出色，内地川湘新派菜系略少',
    isHighFplState: true,
  },
  CA: {
    id: 'CA',
    name: '加利福尼亚州 (旧金山/洛杉矶)',
    cityExample: '旧金山/洛杉矶',
    shortLabel: '加州 CA',
    taxRuleSummary: '1%–13.3% 累进州税（所有股息与利得均按普通收入计税，无优惠；SGOV 免州税）；Covered CA 儿童 Medi-Cal 覆盖至 266% FPL',
    slcspAge40Monthly: 655,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 266,
    kidsLowCostFplPct: 266,
    kidsLowCostMonthlyPerChild: 0,
    kidsProgramName: 'CA Medi-Cal for Kids',
    colIndex: 1.38,
    colNote: '物价较全美均价 +38%（湾区/南加高房价与高州税）',
    chineseScore: 10.0,
    chineseTag: 'SGV/尔湾/湾区 · 北美天花板',
    chineseNote: '全美无可争议的中餐与华人社区宇宙中心，八大菜系/中文医疗/养老配套满分',
  },
  NY_NYC: {
    id: 'NY_NYC',
    name: '纽约市 (纽约州 + NYC 市税)',
    cityExample: '纽约曼哈顿',
    shortLabel: '纽约 NYC',
    taxRuleSummary: '纽约州税 (4%–10.3%) + 纽约市税 (3.08%–3.88%) 双重计税；但 NY Essential Plan / Child Health Plus 覆盖极广',
    slcspAge40Monthly: 810,
    stateAcaBonusAdultMonthly250: 0,
    kidsFreeFplPct: 222,
    kidsLowCostFplPct: 405,
    kidsLowCostMonthlyPerChild: 30,
    kidsProgramName: 'NY Child Health Plus',
    colIndex: 1.55,
    colNote: '物价较全美均价 +55%（全美最重州+市税与生活成本）',
    chineseScore: 9.8,
    chineseTag: '法拉盛/曼哈顿 · 密度第一',
    chineseNote: '法拉盛/八大道/唐人街全美中餐密度与地道度并列第一，中文医疗公交极其便利',
  },
}

export const STATE_ORDER: UsStateId[] = ['WA', 'TX', 'NV', 'FL', 'AZ', 'IL', 'GA', 'HI', 'CA', 'NY_NYC']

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

const FED_ORD: Record<'mfj' | 'single', readonly TaxBracket[]> = {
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

const FED_LTCG: Record<'mfj' | 'single', readonly TaxBracket[]> = {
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

const CA_BRACKETS: Record<'mfj' | 'single', readonly TaxBracket[]> = {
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

const NY_STATE_BRACKETS: Record<'mfj' | 'single', readonly TaxBracket[]> = {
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

const NYC_LOCAL_BRACKETS: Record<'mfj' | 'single', readonly TaxBracket[]> = {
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

const HI_BRACKETS: Record<'mfj' | 'single', readonly TaxBracket[]> = {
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

/** CMS standard federal ACA age rating curve factor relative to age 40 (= 1.278) */
export function cmsAgeFactorRelativeTo40(age: number): number {
  const a = Math.max(21, Math.min(64, Math.round(age)))
  const table: [number, number][] = [
    [21, 1.0],
    [25, 1.004],
    [30, 1.135],
    [35, 1.222],
    [40, 1.278],
    [45, 1.444],
    [50, 1.786],
    [55, 2.23],
    [60, 2.714],
    [64, 3.0],
  ]
  for (let i = 0; i < table.length - 1; i++) {
    const [a0, f0] = table[i]
    const [a1, f1] = table[i + 1]
    if (a >= a0 && a <= a1) {
      const t = (a - a0) / Math.max(a1 - a0, 1)
      return (f0 + t * (f1 - f0)) / 1.278
    }
  }
  return 1.0
}

/** Exact IRS Rev. Proc. 2025-25 statutory 2026/2027 Applicable Percentage (400% cliff returned!) */
export function acaApplicablePercentage(fplPct: number): number | null {
  if (fplPct > 400) return null
  if (fplPct < 133) return 0.021
  if (fplPct < 150) return 0.0314 + ((fplPct - 133) / 17) * (0.0419 - 0.0314)
  if (fplPct < 200) return 0.0419 + ((fplPct - 150) / 50) * (0.066 - 0.0419)
  if (fplPct < 250) return 0.066 + ((fplPct - 200) / 50) * (0.0844 - 0.066)
  if (fplPct < 300) return 0.0844 + ((fplPct - 250) / 50) * (0.0996 - 0.0844)
  return 0.0996
}

export interface AcaEvaluation {
  fplBaseUsd: number
  cliff400Usd: number
  medicaid138Usd: number
  sweetSpot250Usd: number
  acaMagiUsd: number
  fplPct: number
  status: 'medicaid' | 'csr_sweet' | 'subsidized' | 'cliff_danger' | 'over_cliff'
  statusLabel: string
  fullStickerAnnualUsd: number
  actualOutOfPocketAnnualUsd: number
  annualSubsidySavedUsd: number
  adultPayAnnualUsd: number
  kidsPayAnnualUsd: number
  kidsCoverageNote: string
  csrTierLabel: string
  /** Exact dollars of MAGI left before crossing 400% FPL (negative if already over cliff!) */
  magiHeadroomUsd: number
  /** Exact extra stock sale proceeds allowed at current gainRatio before hitting 400% cliff (negative = must reduce sales by this much!) */
  extraSellBeforeCliffUsd: number
  /** Instant annual subsidy lost if you cross the 400% FPL cliff by $1 */
  cliffPenaltyAt400Usd: number
}

export function evaluateAcaForMagi(params: {
  magiUsd: number
  stateId: UsStateId
  household: HouseholdConfig
  adultAge: number
  sellGainRatio: number
}): AcaEvaluation {
  const { magiUsd, stateId, household, adultAge, sellGainRatio } = params
  const st = US_STATE_PROFILES[stateId]
  const fplBaseUsd = Math.round(household.fpl2027 * (st.isHighFplState ? 1.15 : 1.0))
  const cliff400Usd = fplBaseUsd * 4
  const medicaid138Usd = Math.round(fplBaseUsd * 1.38)
  const sweetSpot250Usd = Math.round(fplBaseUsd * 2.5)

  const ageFactor = cmsAgeFactorRelativeTo40(adultAge)
  const adultMonthlySticker = st.slcspAge40Monthly * ageFactor
  const childMonthlySticker = st.slcspAge40Monthly * (0.765 / 1.278)

  const adultsAnnualSticker = adultMonthlySticker * household.adults * 12
  const kidsAnnualSticker = childMonthlySticker * household.children * 12
  const fullStickerAnnualUsd = Math.round(adultsAnnualSticker + kidsAnnualSticker)

  const safeMagi = Math.max(0, magiUsd)
  const fplPct = (safeMagi / Math.max(fplBaseUsd, 1)) * 100
  const ap = acaApplicablePercentage(fplPct)

  // Determine children's CHIP/Medicaid vs Marketplace eligibility
  let kidsOnStateChip = false
  let kidsPayAnnualUsd = 0
  let kidsCoverageNote = '无子女'
  if (household.children > 0) {
    if (fplPct <= st.kidsFreeFplPct) {
      kidsOnStateChip = true
      kidsPayAnnualUsd = 0
      kidsCoverageNote = `${st.kidsProgramName}（免费 \$0/月）`
    } else if (fplPct <= st.kidsLowCostFplPct) {
      kidsOnStateChip = true
      kidsPayAnnualUsd = st.kidsLowCostMonthlyPerChild * household.children * 12
      kidsCoverageNote = `${st.kidsProgramName}（约 \$${st.kidsLowCostMonthlyPerChild}/娃/月）`
    } else {
      kidsOnStateChip = false
      kidsCoverageNote = fplPct <= 400 ? '随大人走 ACA 市场补贴' : '超 400% 悬崖 · 全自费'
    }
  }

  let adultPayAnnualUsd = adultsAnnualSticker
  let actualOutOfPocketAnnualUsd = fullStickerAnnualUsd

  // Below 138% FPL in Medicaid expansion states (all 10 except TX & FL!) -> Medicaid
  const isExpansionState = stateId !== 'TX' && stateId !== 'FL'
  const isMedicaidZone = isExpansionState && fplPct < 138
  const isTxFlGap = !isExpansionState && fplPct < 100

  if (isMedicaidZone) {
    adultPayAnnualUsd = 0
    kidsPayAnnualUsd = 0
    actualOutOfPocketAnnualUsd = 0
    if (household.children > 0) kidsCoverageNote = `${st.kidsProgramName}（免费）`
  } else if (ap === null || isTxFlGap) {
    adultPayAnnualUsd = adultsAnnualSticker
    kidsPayAnnualUsd = kidsOnStateChip ? kidsPayAnnualUsd : kidsAnnualSticker
    actualOutOfPocketAnnualUsd = adultPayAnnualUsd + kidsPayAnnualUsd
  } else {
    const stateBonusAnnual =
      fplPct <= 250 ? st.stateAcaBonusAdultMonthly250 * household.adults * 12 : 0
    if (kidsOnStateChip) {
      const adultCap = safeMagi * ap
      adultPayAnnualUsd = Math.max(0, Math.min(adultsAnnualSticker, adultCap) - stateBonusAnnual)
      actualOutOfPocketAnnualUsd = adultPayAnnualUsd + kidsPayAnnualUsd
    } else {
      const familyCap = safeMagi * ap
      const totalBeforeBonus = Math.min(fullStickerAnnualUsd, familyCap)
      actualOutOfPocketAnnualUsd = Math.max(0, totalBeforeBonus - stateBonusAnnual)
      const ratio = fullStickerAnnualUsd > 0 ? adultsAnnualSticker / fullStickerAnnualUsd : 1
      adultPayAnnualUsd = actualOutOfPocketAnnualUsd * ratio
      kidsPayAnnualUsd = actualOutOfPocketAnnualUsd * (1 - ratio)
    }
  }

  const annualSubsidySavedUsd = Math.max(0, Math.round(fullStickerAnnualUsd - actualOutOfPocketAnnualUsd))

  // Compute exact penalty right at the 400% cliff boundary ($1 below vs $1 above)
  const capAt400 = cliff400Usd * 0.0996
  const oopJustBelow400 = Math.min(fullStickerAnnualUsd, capAt400)
  const cliffPenaltyAt400Usd = Math.max(0, Math.round(fullStickerAnnualUsd - oopJustBelow400))

  // CSR Silver actuarial tier
  let csrTierLabel = '标准 70% 银计划'
  if (isMedicaidZone) csrTierLabel = '白卡 Medicaid (接近 100% 报销)'
  else if (fplPct >= 100 && fplPct <= 150) csrTierLabel = 'CSR 94% 超白金报销（免赔额近 $0）'
  else if (fplPct > 150 && fplPct <= 200) csrTierLabel = 'CSR 87% 高报销（免赔额大降）'
  else if (fplPct > 200 && fplPct <= 250) csrTierLabel = 'CSR 73% 增强银计划'
  else if (fplPct > 400) csrTierLabel = '无补贴全自费（70% 基准银计划）'

  const magiHeadroomUsd = Math.round(cliff400Usd - safeMagi)
  const safeGainRatio = Math.max(sellGainRatio, 0.05)
  const extraSellBeforeCliffUsd = Math.round(magiHeadroomUsd / safeGainRatio)

  let status: AcaEvaluation['status'] = 'subsidized'
  let statusLabel = '已命中 ACA 补贴区'
  if (isMedicaidZone) {
    status = 'medicaid'
    statusLabel = '落入白卡 Medicaid 区 (<138% FPL)'
  } else if (fplPct > 400 || isTxFlGap) {
    status = 'over_cliff'
    statusLabel = isTxFlGap ? '低于 100% FPL（非扩围州无补贴）' : '已跌出 400% 悬崖 · 全自费'
  } else if (fplPct <= 250) {
    status = 'csr_sweet'
    statusLabel = '黄金甜点区（大额补贴 + CSR）'
  } else if (magiHeadroomUsd <= 12_000) {
    status = 'cliff_danger'
    statusLabel = '补贴区内 · 逼近断崖预警！'
  }

  return {
    fplBaseUsd,
    cliff400Usd,
    medicaid138Usd,
    sweetSpot250Usd,
    acaMagiUsd: Math.round(safeMagi),
    fplPct,
    status,
    statusLabel,
    fullStickerAnnualUsd,
    actualOutOfPocketAnnualUsd: Math.round(actualOutOfPocketAnnualUsd),
    annualSubsidySavedUsd,
    adultPayAnnualUsd: Math.round(adultPayAnnualUsd),
    kidsPayAnnualUsd: Math.round(kidsPayAnnualUsd),
    kidsCoverageNote,
    csrTierLabel,
    magiHeadroomUsd,
    extraSellBeforeCliffUsd,
    cliffPenaltyAt400Usd,
  }
}

export interface HoldingIncomeRow {
  ticker: string
  short: string
  shell: AccountShell
  amountUsd: number
  taxableUsd: number
  trad401kUsd: number
  rothUsd: number
  weightPct: number
  yieldPct: number
  annualCashDivUsd: number
  taxableCashDivUsd: number
  trad401kCashDivUsd: number
  rothCashDivUsd: number
  ordDivUsd: number
  treasuryIntUsd: number
  qualDivUsd: number
  rocDivUsd: number
  suggestedSellUsd: number
  taxTag: string
  color: string
}

export interface TaxPlanResult {
  stateId: UsStateId
  stateProfile: UsStateProfile
  household: HouseholdConfig
  totalCapitalUsd: number
  taxableCapitalUsd: number
  trad401kCapitalUsd: number
  rothCapitalUsd: number
  shelteredCapitalUsd: number
  targetNetLivingUsd: number
  grossCashNeededUsd: number
  // Dividends & Interest
  totalTaxableCashDivUsd: number
  trad401kCashDivUsd: number
  rothCashDivUsd: number
  shelteredCashDivUsd: number
  ordinaryDivUsd: number
  treasuryIntUsd: number
  qualifiedDivUsd: number
  rocDeferredUsd: number
  // 401(k) & Roth Annual Withdrawals / Conversion
  trad401kDrawUsd: number // effective withdrawal or Roth conversion from Traditional 401k/IRA
  trad401kIsConversion: boolean // true = Roth Conversion Ladder (does NOT pay living cash); false = spent on living
  rothDrawUsd: number // effective tax-free & 0-MAGI withdrawal from Roth to pay living
  // Share Sales to bridge remaining gap
  requiredSellProceedsUsd: number
  sellBasisReturnUsd: number
  sellRealizedGainUsd: number
  sellStandardLtcgUsd: number
  sellCollectibleGainUsd: number
  divSurplusAfterLivingUsd: number
  taxableSellExceedsBalance: boolean
  // Deductions & AGI
  hsaDeductionUsd: number
  agiUsd: number
  acaMagiUsd: number
  // Taxes
  federalOrdTaxUsd: number
  federalPrefTaxUsd: number
  federalCollectibleTaxUsd: number
  niitTaxUsd: number
  childTaxCreditUsd: number
  netFederalTaxUsd: number
  stateLocalTaxUsd: number
  totalTaxUsd: number
  effectiveTaxRateOnSpend: number
  // ACA Healthcare
  aca: AcaEvaluation
  // Total annual friction (Income Tax + ACA Out-of-Pocket)
  totalTaxPlusHealthUsd: number
  // Per-holding breakdown
  holdingRows: HoldingIncomeRow[]
}

export function calcAnnualFederalAndStateTax(params: {
  stateId: UsStateId
  household: HouseholdConfig
  ordIncomeUsd: number // Ordinary income: Roth conversion + non-qualified divs + taxable non-ROC
  prefIncomeUsd: number // LTCG + Qualified dividends (0% / 15% / 20% stacked on ordinary)
  treasuryIntUsd?: number // State-exempt US Treasury interest (included inside ordIncomeUsd if applicable)
  trad401kConversionOrDrawUsd?: number // Exempt from IL 4.95% state tax & Federal 3.8% NIIT!
  realizedLtcgOnlyUsd?: number // Used for WA 7% cap-gains excise (> $270k)
}): {
  agiUsd: number
  netFederalTaxUsd: number
  federalOrdTaxUsd: number
  federalPrefTaxUsd: number
  niitTaxUsd: number
  childTaxCreditUsd: number
  stateLocalTaxUsd: number
  totalTaxUsd: number
} {
  const {
    stateId,
    household,
    ordIncomeUsd,
    prefIncomeUsd,
    treasuryIntUsd = 0,
    trad401kConversionOrDrawUsd = 0,
    realizedLtcgOnlyUsd = prefIncomeUsd,
  } = params
  const filing = household.filingStatus
  const fedStdDed = filing === 'mfj' ? 32_200 : 16_100
  const niitThr = filing === 'mfj' ? 250_000 : 200_000

  const safeOrd = Math.max(0, ordIncomeUsd)
  const safePref = Math.max(0, prefIncomeUsd)
  const agiUsd = safeOrd + safePref

  const taxableOrd = Math.max(0, safeOrd - fedStdDed)
  const remDed = Math.max(0, fedStdDed - safeOrd)
  const taxablePref = Math.max(0, safePref - remDed)

  const federalOrdTaxUsd = calcProgressiveTax(taxableOrd, FED_ORD[filing])
  const federalPrefTaxUsd =
    calcProgressiveTax(taxableOrd + taxablePref, FED_LTCG[filing]) -
    calcProgressiveTax(taxableOrd, FED_LTCG[filing])

  // 401k/IRA distributions & Roth conversions are exempt from Form 8960 3.8% NIIT (IRC §1411(c)(5))
  const niiUsd = Math.max(0, agiUsd - Math.max(0, trad401kConversionOrDrawUsd))
  const niitTaxUsd = Math.min(niiUsd, Math.max(0, agiUsd - niitThr)) * 0.038

  const rawFedBeforeCtc = federalOrdTaxUsd + federalPrefTaxUsd
  const ctcThreshold = filing === 'mfj' ? 400_000 : 200_000
  const maxCtc = household.children * 2_300
  const phaseoutSteps = Math.ceil(Math.max(0, agiUsd - ctcThreshold) / 1_000)
  const eligibleCtc = Math.max(0, maxCtc - phaseoutSteps * 50)
  const childTaxCreditUsd = Math.min(rawFedBeforeCtc, eligibleCtc)
  const netFederalTaxUsd = Math.max(0, rawFedBeforeCtc - childTaxCreditUsd) + niitTaxUsd

  const stateAgi = Math.max(0, agiUsd - Math.max(0, treasuryIntUsd))
  let stTax = 0
  if (stateId === 'CA') {
    const caDed = filing === 'mfj' ? 11_080 : 5_540
    const caRaw = calcProgressiveTax(Math.max(0, stateAgi - caDed), CA_BRACKETS[filing])
    const caDepCredit = stateAgi < 490_000 ? household.children * 491 : 0
    stTax = Math.max(0, caRaw - caDepCredit)
  } else if (stateId === 'NY_NYC') {
    const nyDed = filing === 'mfj' ? 16_050 : 8_000
    const nyTaxable = Math.max(0, stateAgi - nyDed)
    stTax =
      calcProgressiveTax(nyTaxable, NY_STATE_BRACKETS[filing]) +
      calcProgressiveTax(nyTaxable, NYC_LOCAL_BRACKETS[filing])
  } else if (stateId === 'WA') {
    stTax = Math.max(0, realizedLtcgOnlyUsd - 270_000) * 0.07
  } else if (stateId === 'AZ') {
    const azDed = filing === 'mfj' ? 32_200 : 16_100
    stTax = Math.max(0, stateAgi - azDed) * 0.025
  } else if (stateId === 'IL') {
    const ilStateAgi = Math.max(0, stateAgi - Math.max(0, trad401kConversionOrDrawUsd))
    const ilEx = household.size * 2_925
    stTax = Math.max(0, ilStateAgi - ilEx) * 0.0495
  } else if (stateId === 'GA') {
    const gaDed = (filing === 'mfj' ? 24_000 : 12_000) + household.children * 4_000
    stTax = Math.max(0, stateAgi - gaDed) * 0.0519
  } else if (stateId === 'HI') {
    const hiDed = filing === 'mfj' ? 8_800 : 4_400
    const hiOrdBase = Math.max(0, Math.max(0, safeOrd - treasuryIntUsd) - hiDed)
    const hiRemDed = Math.max(0, hiDed - Math.max(0, safeOrd - treasuryIntUsd))
    const hiLtcgTaxable = Math.max(0, safePref - hiRemDed)
    const hiOrdTax = calcProgressiveTax(hiOrdBase, HI_BRACKETS[filing])
    const hiLtcgAtOrd = calcProgressiveTax(hiOrdBase + hiLtcgTaxable, HI_BRACKETS[filing]) - hiOrdTax
    stTax = hiOrdTax + Math.min(hiLtcgAtOrd, hiLtcgTaxable * 0.0725)
  } else {
    stTax = 0
  }

  return {
    agiUsd: Math.round(agiUsd),
    netFederalTaxUsd: Math.round(netFederalTaxUsd),
    federalOrdTaxUsd: Math.round(federalOrdTaxUsd),
    federalPrefTaxUsd: Math.round(federalPrefTaxUsd),
    niitTaxUsd: Math.round(niitTaxUsd),
    childTaxCreditUsd: Math.round(childTaxCreditUsd),
    stateLocalTaxUsd: Math.round(stTax),
    totalTaxUsd: Math.round(netFederalTaxUsd + stTax),
  }
}

export function computeFullUsTaxPlan(params: {
  holdings: HoldingItem[]
  stateId: UsStateId
  householdPreset: HouseholdPreset
  targetNetLivingUsd: number
  sellGainRatio: number // 0.10 .. 0.85 (e.g. 0.45 = 45% of sold stock is taxable capital gain)
  adultAge: number
  useHsaDeduction: boolean
  extraSellOverrideUsd?: number // optional manual "what-if" extra stock sale stress test!
  trad401kDrawUsd?: number // optional annual Traditional 401k/IRA draw or Roth conversion
  trad401kIsConversion?: boolean // if true, counts as tax/MAGI but does not reduce living cash gap
  rothDrawUsd?: number // optional annual tax-free Roth withdrawal to pay living (0 tax, 0 MAGI!)
}): TaxPlanResult {
  const {
    holdings,
    stateId,
    householdPreset,
    targetNetLivingUsd,
    sellGainRatio,
    adultAge,
    useHsaDeduction,
    extraSellOverrideUsd = 0,
    trad401kDrawUsd = 0,
    trad401kIsConversion = false,
    rothDrawUsd = 0,
  } = params

  const household = HOUSEHOLD_PRESETS[householdPreset]
  const stateProfile = US_STATE_PROFILES[stateId]
  const filing = household.filingStatus

  const totalCapitalUsd = holdings.reduce((acc, h) => acc + Math.max(0, h.amountUsd), 0)
  const taxableCapitalUsd = holdings.reduce((acc, h) => acc + Math.max(0, h.taxableUsd), 0)
  const trad401kCapitalUsd = holdings.reduce((acc, h) => acc + Math.max(0, h.trad401kUsd), 0)
  const rothCapitalUsd = holdings.reduce((acc, h) => acc + Math.max(0, h.rothUsd), 0)
  const shelteredCapitalUsd = trad401kCapitalUsd + rothCapitalUsd

  // Cap draws at actual balances in 401(k) and Roth
  const effectiveTrad401kDrawUsd = Math.max(0, Math.min(trad401kCapitalUsd, trad401kDrawUsd))
  const effectiveRothDrawUsd = Math.max(0, Math.min(rothCapitalUsd, rothDrawUsd))

  // Compute annual dividends & interest across Taxable, Traditional 401(k), and Roth
  let ordinaryDivUsd = 0
  let treasuryIntUsd = 0
  let qualifiedDivUsd = 0
  let rocDeferredUsd = 0
  let trad401kCashDivUsd = 0
  let rothCashDivUsd = 0

  for (const h of holdings) {
    const taxAmt = Math.max(0, h.taxableUsd)
    const k401Amt = Math.max(0, h.trad401kUsd)
    const rothAmt = Math.max(0, h.rothUsd)

    const taxDiv = taxAmt * h.yieldPct
    ordinaryDivUsd += taxDiv * h.ordShare
    treasuryIntUsd += taxDiv * h.treasuryShare
    qualifiedDivUsd += taxDiv * h.qualShare
    rocDeferredUsd += taxDiv * h.rocShare

    trad401kCashDivUsd += k401Amt * h.yieldPct
    rothCashDivUsd += rothAmt * h.yieldPct
  }
  const totalTaxableCashDivUsd = ordinaryDivUsd + treasuryIntUsd + qualifiedDivUsd + rocDeferredUsd
  const shelteredCashDivUsd = trad401kCashDivUsd + rothCashDivUsd

  // Sell pool composition: steady taxable holdings first, falling back to all taxable holdings
  const taxableHoldings = holdings.filter((h) => h.taxableUsd > 0)
  const steadyTaxable = taxableHoldings.filter((h) => h.sellPriority === 'steady')
  const sellPool = steadyTaxable.length > 0 ? steadyTaxable : taxableHoldings
  const sellPoolTotal = sellPool.reduce((acc, h) => acc + h.taxableUsd, 0) || 1
  const gldInSellPool = sellPool
    .filter((h) => h.isCollectible)
    .reduce((acc, h) => acc + h.taxableUsd, 0)
  const collectibleShareOfSales = sellPoolTotal > 0 ? gldInSellPool / sellPoolTotal : 0

  const hsaDeductionUsd = useHsaDeduction ? (household.size >= 2 ? 8_750 : 4_400) : 0
  const fedStdDed = filing === 'mfj' ? 30_000 : 15_000
  const niitThr = filing === 'mfj' ? 250_000 : 200_000

  // Cash available BEFORE selling taxable shares:
  // Taxable dividends + Roth tax-free draw + (401k draw if spent on living, NOT if Roth conversion)
  const nonSellLivingCashUsd =
    totalTaxableCashDivUsd +
    effectiveRothDrawUsd +
    (trad401kIsConversion ? 0 : effectiveTrad401kDrawUsd)

  // Fixed-point loop solving exact totalTax -> requiredSellProceeds -> realizedGain -> totalTax
  let grossNeeded = targetNetLivingUsd
  let federalOrdTaxUsd = 0
  let federalPrefTaxUsd = 0
  let federalCollectibleTaxUsd = 0
  let niitTaxUsd = 0
  let childTaxCreditUsd = 0
  let netFederalTaxUsd = 0
  let stateLocalTaxUsd = 0
  let totalTaxUsd = 0
  let requiredSellProceedsUsd = 0
  let sellRealizedGainUsd = 0
  let sellStandardLtcgUsd = 0
  let sellCollectibleGainUsd = 0
  let agiUsd = 0

  for (let i = 0; i < 20; i++) {
    const gapSell = Math.max(0, grossNeeded - nonSellLivingCashUsd)
    requiredSellProceedsUsd = gapSell + Math.max(0, extraSellOverrideUsd)
    sellRealizedGainUsd = requiredSellProceedsUsd * sellGainRatio
    sellCollectibleGainUsd = sellRealizedGainUsd * collectibleShareOfSales
    sellStandardLtcgUsd = sellRealizedGainUsd - sellCollectibleGainUsd

    // Above-the-line HSA deduction reduces ordinary income first (incl. 401k withdrawal/conversion), then gains
    const rawOrdTotal = ordinaryDivUsd + treasuryIntUsd + effectiveTrad401kDrawUsd
    const ordAfterHsa = Math.max(0, rawOrdTotal - hsaDeductionUsd)
    const remHsa1 = Math.max(0, hsaDeductionUsd - rawOrdTotal)
    const goldAfterHsa = Math.max(0, sellCollectibleGainUsd - remHsa1)
    const remHsa2 = Math.max(0, remHsa1 - sellCollectibleGainUsd)
    const prefAfterHsa = Math.max(0, qualifiedDivUsd + sellStandardLtcgUsd - remHsa2)

    agiUsd = ordAfterHsa + goldAfterHsa + prefAfterHsa

    // Federal Standard Deduction
    const taxableOrd = Math.max(0, ordAfterHsa - fedStdDed)
    const remDed1 = Math.max(0, fedStdDed - ordAfterHsa)
    const taxableGold = Math.max(0, goldAfterHsa - remDed1)
    const remDed2 = Math.max(0, remDed1 - goldAfterHsa)
    const taxablePref = Math.max(0, prefAfterHsa - remDed2)

    federalOrdTaxUsd = calcProgressiveTax(taxableOrd, FED_ORD[filing])
    const goldAtOrd = calcProgressiveTax(taxableOrd + taxableGold, FED_ORD[filing]) - federalOrdTaxUsd
    federalCollectibleTaxUsd = Math.min(goldAtOrd, taxableGold * 0.28)
    const stackBase = taxableOrd + taxableGold
    federalPrefTaxUsd =
      calcProgressiveTax(stackBase + taxablePref, FED_LTCG[filing]) -
      calcProgressiveTax(stackBase, FED_LTCG[filing])

    // Exact Form 8960 3.8% NIIT: 3.8% of LESSER of (Net Investment Income, MAGI - threshold)
    // Note: Traditional 401(k)/IRA withdrawals are EXEMPT from NII (IRC §1411(c)(5)), though they still count toward MAGI!
    const netInvestmentIncomeUsd =
      ordinaryDivUsd + treasuryIntUsd + qualifiedDivUsd + sellRealizedGainUsd
    niitTaxUsd = Math.min(netInvestmentIncomeUsd, Math.max(0, agiUsd - niitThr)) * 0.038

    // 2027 Federal Child Tax Credit ($2,300/child, phaseout $50 per $1,000 over $400k MFJ / $200k Single)
    const rawFedBeforeCtc = federalOrdTaxUsd + federalCollectibleTaxUsd + federalPrefTaxUsd
    const ctcThreshold = filing === 'mfj' ? 400_000 : 200_000
    const maxCtc = household.children * 2_300
    const phaseoutSteps = Math.ceil(Math.max(0, agiUsd - ctcThreshold) / 1_000)
    const eligibleCtc = Math.max(0, maxCtc - phaseoutSteps * 50)
    childTaxCreditUsd = Math.min(rawFedBeforeCtc, eligibleCtc)
    netFederalTaxUsd = Math.max(0, rawFedBeforeCtc - childTaxCreditUsd) + niitTaxUsd

    // State & Local Tax (US Treasury interest from SGOV/IEF/TLT is exempt in ALL states!)
    const stateAgi = Math.max(0, agiUsd - treasuryIntUsd)
    let stTax = 0
    if (stateId === 'CA') {
      const caDed = filing === 'mfj' ? 11_080 : 5_540
      const caRaw = calcProgressiveTax(Math.max(0, stateAgi - caDed), CA_BRACKETS[filing])
      const caDepCredit = stateAgi < 490_000 ? household.children * 491 : 0
      stTax = Math.max(0, caRaw - caDepCredit)
    } else if (stateId === 'NY_NYC') {
      const nyDed = filing === 'mfj' ? 16_050 : 8_000
      const nyTaxable = Math.max(0, stateAgi - nyDed)
      stTax =
        calcProgressiveTax(nyTaxable, NY_STATE_BRACKETS[filing]) +
        calcProgressiveTax(nyTaxable, NYC_LOCAL_BRACKETS[filing])
    } else if (stateId === 'WA') {
      // WA 0% income tax on dividends AND 401(k) distributions; 7% excise ONLY on realized LTCG > $270,000
      stTax = Math.max(0, sellRealizedGainUsd - 270_000) * 0.07
    } else if (stateId === 'AZ') {
      const azDed = filing === 'mfj' ? 30_000 : 15_000
      stTax = Math.max(0, stateAgi - azDed) * 0.025
    } else if (stateId === 'IL') {
      // Illinois EXEMPTs 100% of 401(k)/IRA retirement distributions from its 4.95% state income tax!
      const ilStateAgi = Math.max(0, stateAgi - effectiveTrad401kDrawUsd)
      const ilEx = household.size * 2_775
      stTax = Math.max(0, ilStateAgi - ilEx) * 0.0495
    } else if (stateId === 'GA') {
      const gaDed = (filing === 'mfj' ? 24_000 : 12_000) + household.children * 4_000
      stTax = Math.max(0, stateAgi - gaDed) * 0.0519
    } else if (stateId === 'HI') {
      const hiDed = filing === 'mfj' ? 8_800 : 4_400
      const hiOrdNonTreas = Math.max(0, ordinaryDivUsd + qualifiedDivUsd + effectiveTrad401kDrawUsd - hsaDeductionUsd)
      const hiOrdBase = Math.max(0, hiOrdNonTreas - hiDed)
      const hiRemDed = Math.max(0, hiDed - hiOrdNonTreas)
      const hiLtcgTaxable = Math.max(0, sellRealizedGainUsd - hiRemDed)
      const hiOrdTax = calcProgressiveTax(hiOrdBase, HI_BRACKETS[filing])
      const hiLtcgAtOrd =
        calcProgressiveTax(hiOrdBase + hiLtcgTaxable, HI_BRACKETS[filing]) - hiOrdTax
      stTax = hiOrdTax + Math.min(hiLtcgAtOrd, hiLtcgTaxable * 0.0725)
    } else {
      // TX, NV, FL -> 0% State Income Tax!
      stTax = 0
    }

    stateLocalTaxUsd = stTax
    totalTaxUsd = netFederalTaxUsd + stateLocalTaxUsd

    const nextGross = targetNetLivingUsd + totalTaxUsd
    if (Math.abs(nextGross - grossNeeded) < 0.5) {
      grossNeeded = nextGross
      break
    }
    grossNeeded = nextGross
  }

  const acaMagiUsd = agiUsd
  const aca = evaluateAcaForMagi({
    magiUsd: acaMagiUsd,
    stateId,
    household,
    adultAge,
    sellGainRatio,
  })

  const divSurplusAfterLivingUsd = Math.max(0, Math.round(nonSellLivingCashUsd - grossNeeded))
  const sellBasisReturnUsd = Math.max(0, requiredSellProceedsUsd - sellRealizedGainUsd)
  const taxableSellExceedsBalance = requiredSellProceedsUsd > taxableCapitalUsd + 1

  // Per-holding breakdown including suggested share sales from taxable sellPool
  const holdingRows: HoldingIncomeRow[] = holdings.map((h) => {
    const amt = Math.max(0, h.amountUsd)
    const taxAmt = Math.max(0, h.taxableUsd)
    const k401Amt = Math.max(0, h.trad401kUsd)
    const rothAmt = Math.max(0, h.rothUsd)
    const taxDiv = taxAmt * h.yieldPct
    const k401Div = k401Amt * h.yieldPct
    const rothDiv = rothAmt * h.yieldPct
    const cashDiv = taxDiv + k401Div + rothDiv
    const inSellPool = taxAmt > 0 && sellPool.some((sp) => sp.ticker === h.ticker)
    const suggestedSellUsd =
      inSellPool && sellPoolTotal > 0 ? requiredSellProceedsUsd * (taxAmt / sellPoolTotal) : 0
    return {
      ticker: h.ticker,
      short: h.short,
      shell: h.shell,
      amountUsd: Math.round(amt),
      taxableUsd: Math.round(taxAmt),
      trad401kUsd: Math.round(k401Amt),
      rothUsd: Math.round(rothAmt),
      weightPct: totalCapitalUsd > 0 ? amt / totalCapitalUsd : 0,
      yieldPct: h.yieldPct,
      annualCashDivUsd: Math.round(cashDiv),
      taxableCashDivUsd: Math.round(taxDiv),
      trad401kCashDivUsd: Math.round(k401Div),
      rothCashDivUsd: Math.round(rothDiv),
      ordDivUsd: Math.round(taxDiv * h.ordShare),
      treasuryIntUsd: Math.round(taxDiv * h.treasuryShare),
      qualDivUsd: Math.round(taxDiv * h.qualShare),
      rocDivUsd: Math.round(taxDiv * h.rocShare),
      suggestedSellUsd: Math.round(suggestedSellUsd),
      taxTag: h.taxTag,
      color: h.color,
    }
  })

  return {
    stateId,
    stateProfile,
    household,
    totalCapitalUsd: Math.round(totalCapitalUsd),
    taxableCapitalUsd: Math.round(taxableCapitalUsd),
    trad401kCapitalUsd: Math.round(trad401kCapitalUsd),
    rothCapitalUsd: Math.round(rothCapitalUsd),
    shelteredCapitalUsd: Math.round(shelteredCapitalUsd),
    targetNetLivingUsd: Math.round(targetNetLivingUsd),
    grossCashNeededUsd: Math.round(grossNeeded),
    totalTaxableCashDivUsd: Math.round(totalTaxableCashDivUsd),
    trad401kCashDivUsd: Math.round(trad401kCashDivUsd),
    rothCashDivUsd: Math.round(rothCashDivUsd),
    shelteredCashDivUsd: Math.round(shelteredCashDivUsd),
    ordinaryDivUsd: Math.round(ordinaryDivUsd),
    treasuryIntUsd: Math.round(treasuryIntUsd),
    qualifiedDivUsd: Math.round(qualifiedDivUsd),
    rocDeferredUsd: Math.round(rocDeferredUsd),
    trad401kDrawUsd: Math.round(effectiveTrad401kDrawUsd),
    trad401kIsConversion,
    rothDrawUsd: Math.round(effectiveRothDrawUsd),
    requiredSellProceedsUsd: Math.round(requiredSellProceedsUsd),
    sellBasisReturnUsd: Math.round(sellBasisReturnUsd),
    sellRealizedGainUsd: Math.round(sellRealizedGainUsd),
    sellStandardLtcgUsd: Math.round(sellStandardLtcgUsd),
    sellCollectibleGainUsd: Math.round(sellCollectibleGainUsd),
    divSurplusAfterLivingUsd,
    taxableSellExceedsBalance,
    hsaDeductionUsd,
    agiUsd: Math.round(agiUsd),
    acaMagiUsd: Math.round(acaMagiUsd),
    federalOrdTaxUsd: Math.round(federalOrdTaxUsd),
    federalPrefTaxUsd: Math.round(federalPrefTaxUsd),
    federalCollectibleTaxUsd: Math.round(federalCollectibleTaxUsd),
    niitTaxUsd: Math.round(niitTaxUsd),
    childTaxCreditUsd: Math.round(childTaxCreditUsd),
    netFederalTaxUsd: Math.round(netFederalTaxUsd),
    stateLocalTaxUsd: Math.round(stateLocalTaxUsd),
    totalTaxUsd: Math.round(totalTaxUsd),
    effectiveTaxRateOnSpend:
      grossNeeded > 0 ? totalTaxUsd / Math.max(grossNeeded, nonSellLivingCashUsd, 1) : 0,
    aca,
    totalTaxPlusHealthUsd: Math.round(totalTaxUsd + aca.actualOutOfPocketAnnualUsd),
    holdingRows,
  }
}
