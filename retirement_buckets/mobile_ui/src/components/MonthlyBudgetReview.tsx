import React, { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ChevronRight, Home, KeyRound, RotateCcw } from 'lucide-react'
import type {
  BudgetCategoryKey,
  HousingMode,
  MonthlyBudgetPlan,
} from '../data/budgetBreakdown'
import {
  formatMoney,
  type CitySpec,
  type CountrySpec,
  type CurrencyMode,
  type TierSpec,
} from '../data/worldConfig'
import { ThumbOnlySlider } from './ThumbOnlySlider'

const VISUAL_ART_KEYS = new Set<BudgetCategoryKey>([
  'housing',
  'food',
  'transport',
  'healthcare',
  'leisure',
])

const DYNAMIC_CARD_COPY: Record<
  BudgetCategoryKey,
  Record<1 | 2 | 3 | 4 | 5, { headline: string; detail: string }>
> = {
  housing: {
    1: { headline: '极简小窝', detail: '温馨阳光单间公寓，轻装上阵把预算留给自由' },
    2: { headline: '舒适一居', detail: '暖木客厅配绿植飘窗，自在惬意的日常小家' },
    3: { headline: '阳光两居', detail: '好地段宽敞景观两居室，大阳台视野开阔' },
    4: { headline: '落日大宅', detail: '核心景观大平层或花园小墅，推窗尽揽城市晚霞' },
    5: { headline: '云端顶豪', detail: '一线海景/悬崖玻璃庄园，配无边泳池与管家维护' },
  },
  food: {
    1: { headline: '人间烟火', detail: '菜场买菜下厨 + 巷口热腾腾地道面馆小吃' },
    2: { headline: '丰盛家常', detail: '每日新鲜果蔬三菜一汤 + 周末下馆子改善伙食' },
    3: { headline: '精致松弛', detail: '品质超市自由 + 手冲咖啡早午餐与日料常吃' },
    4: { headline: '格调饕餮', detail: '海景/景观餐厅牛排红酒，落日大餐随心点' },
    5: { headline: '米其林私宴', detail: '高端主厨定制、名庄香槟与星光天际线晚宴' },
  },
  transport: {
    1: { headline: '轻便慢行', detail: '林荫小电驴与步行骑行，慢享家门口烟火生活' },
    2: { headline: '轨道高效', detail: '干净现代地铁轻轨为主 + 偶尔网约车直达' },
    3: { headline: '自驾自由', detail: '舒适家用 SUV 沿海/郊野自驾，随时说走就走' },
    4: { headline: '豪华座驾', detail: '优雅高端轿跑自驾 + 跨城商旅高频飞行' },
    5: { headline: '云端礼宾', detail: '头等舱/私人公务机出行 + 专属司机与码头座驾' },
  },
  healthcare: {
    1: { headline: '基础兜底', detail: '本地医保与社区诊所常规门诊，踏实稳健防护' },
    2: { headline: '安心体检', detail: '现代综合医院年度全套深度体检 + 商业补充医疗' },
    3: { headline: '私立舒享', detail: '高端私立健康诊所免排队 + 齿科与慢病精细管理' },
    4: { headline: '康养会所', detail: '度假风私人健康庭院 + 国际医疗直付绿通' },
    5: { headline: '顶配长寿', detail: '瑞士级私人医生团队 + 全球抗衰与顶级康养庄园' },
  },
  leisure: {
    1: { headline: '清欢独处', detail: '街角独立书店、冰美式与公园树荫慢走' },
    2: { headline: '活力日常', detail: '阳光瑜伽健身 + 周末湖畔露营与周边短途游' },
    3: { headline: '海岛慢游', detail: '精品度假泳池酒店 + 每年数次跨国旅居放空' },
    4: { headline: '精英雅趣', detail: '滨海高尔夫、雪山木屋滑雪与四季深度环游' },
    5: { headline: '游艇奢旅', detail: '私人超级游艇驰骋翡翠海湾，香槟落日环球漫游' },
  },
  eduReserve: {
    1: { headline: '应急小金库', detail: '基础家电换新、人情往来与突发小额应急储备' },
    2: { headline: '稳健备用金', detail: '家庭年度备用金 + 自我学习课程与数码升级' },
    3: { headline: '从容成长金', detail: '充裕教育进修预算 + 父母孝亲与应急缓冲池' },
    4: { headline: '精英储备池', detail: '国际教育/兴趣深造 + 大额家庭保障与礼赠预算' },
    5: { headline: '家族传世库', detail: '顶配教育基金、艺术收藏与家族慈善长远储备' },
  },
}

const CARD_ART_LEVELS = [1, 2, 3, 4, 5] as const

interface CardSceneBackdropProps {
  categoryKey: BudgetCategoryKey
  level: 1 | 2 | 3 | 4 | 5
  isFocused: boolean
  isZero: boolean
}

/**
 * Full-bleed 5-layer crossfade background plate across the entire budget card:
 * - Covers 100% of the card cleanly with ZERO left/right split seams
 * - Pre-mounted 5-tier WebP stack crossfades smoothly with ZERO remount flash while sliding
 * - Uniform atmospheric dark scrim keeps all text, price, and slider effortlessly crisp
 * - At rest: calm twilight-graded editorial backdrop; on drag (+720ms linger): lifts & sharpens into cinema clarity
 */
const CardSceneBackdrop: React.FC<CardSceneBackdropProps> = ({
  categoryKey,
  level,
  isFocused,
  isZero,
}) => {
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
    >
      {CARD_ART_LEVELS.map((lvl) => {
        const active = lvl === level
        const opacity = active ? (isZero ? 0.16 : isFocused ? 0.96 : 0.72) : 0
        const scale = active ? (isFocused ? 1.04 : 1.01) : 1.07
        const filter = isZero
          ? 'grayscale(1) blur(1.2px) brightness(0.45)'
          : isFocused
          ? 'blur(0px) saturate(1.02) brightness(0.92) contrast(1.04)'
          : active
          ? 'blur(0.6px) saturate(0.84) brightness(0.78) contrast(1.03)'
          : 'saturate(0.84) brightness(0.78)'

        return (
          <img
            key={lvl}
            src={`./scenes/card_${categoryKey}_l${lvl}.webp`}
            alt=""
            loading="eager"
            decoding="async"
            onError={(e) => {
              e.currentTarget.style.display = 'none'
            }}
            className="absolute inset-0 w-full h-full object-cover object-center will-change-[opacity,transform]"
            style={{
              opacity,
              transform: `scale(${scale})`,
              filter,
              transition:
                'opacity 460ms cubic-bezier(0.22, 1, 0.36, 1), transform 620ms cubic-bezier(0.22, 1, 0.36, 1), filter 380ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        )
      })}
      {/* Uniform cinematic gradient scrim so title, copy, price & slider always stay crystal-clear */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(6,10,20,0.48) 0%, rgba(7,12,24,0.26) 48%, rgba(5,9,18,0.56) 100%)',
        }}
      />
      {/* Resting calm veil — lifts smoothly via GPU opacity when actively dragging */}
      <div
        className={`absolute inset-0 bg-slate-950/32 transition-opacity duration-300 ${
          isFocused ? 'opacity-0' : 'opacity-100'
        }`}
      />
    </div>
  )
}

interface MonthlyBudgetReviewProps {
  country: CountrySpec
  city: CitySpec
  tier: TierSpec
  plan: MonthlyBudgetPlan
  homePriceScale: number
  onChangeHousingMode: (mode: HousingMode) => void
  onChangeHomePriceScale: (scale: number) => void
  onChangeCategoryScale: (key: BudgetCategoryKey, scale: number) => void
  onResetCategories: () => void
  currency: CurrencyMode
  onConfirm: () => void
}

/**
 * Scene 3 (Interactive Monthly Lifestyle Budget & Rent-vs-Buy Review):
 * - Top 2-way toggle: 租房居住 vs 买房自住
 * - When buying: locks local state/city default property tax rate; user slides TARGET HOME PRICE
 *   which automatically derives monthly Property Tax + HOA/Insurance/Maintenance estimates!
 * - Country-calibrated nonlinear bottom-up defaults for all 6 living pillars with individual sliders
 */
export const MonthlyBudgetReview: React.FC<MonthlyBudgetReviewProps> = ({
  country,
  city,
  tier,
  plan,
  homePriceScale,
  onChangeHousingMode,
  onChangeHomePriceScale,
  onChangeCategoryScale,
  onResetCategories,
  currency,
  onConfirm,
}) => {
  const [focusedKey, setFocusedKey] = useState<BudgetCategoryKey | null>(null)
  const lingerTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (lingerTimerRef.current !== null) {
        window.clearTimeout(lingerTimerRef.current)
      }
    }
  }, [])

  const handleSliderDrag = (key: BudgetCategoryKey, dragging: boolean) => {
    if (lingerTimerRef.current !== null) {
      window.clearTimeout(lingerTimerRef.current)
      lingerTimerRef.current = null
    }
    if (dragging) {
      setFocusedKey(key)
    } else {
      lingerTimerRef.current = window.setTimeout(() => {
        setFocusedKey((prev) => (prev === key ? null : prev))
        lingerTimerRef.current = null
      }, 720)
    }
  }

  const isTooLow = plan.monthlyUsd < 350
  const isBuy = plan.housingMode === 'buy'
  const minHomeUsd = Math.round((plan.baseHomePriceUsd * 0.25) / 5000) * 5000
  const maxHomeUsd = Math.round((plan.baseHomePriceUsd * 2.5) / 5000) * 5000

  return (
    <div className="relative z-30 flex-1 flex flex-col min-h-0 anim-fade-up">
      <div className="flex-1 overflow-y-auto no-scrollbar px-5 pb-24 space-y-3.5">
        {/* Header: Live Total Monthly Budget Hero */}
        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
            <span className="text-amber-200 truncate">
              {country.flag} {city.name} · {tier.multLabel} {tier.label} · 月度开销估算
            </span>
            {plan.isCustomized ? (
              <button
                type="button"
                onClick={onResetCategories}
                className="inline-flex items-center gap-1 rounded-full bg-amber-300/20 border border-amber-300/40 px-2.5 py-0.5 text-[10.5px] font-bold text-amber-200 hover:bg-amber-300/30 shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
            ) : (
              <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                按{country.name}真实物价测算
              </span>
            )}
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-4xl font-black text-white num tracking-tight">
                {formatMoney(plan.monthlyUsd, currency, false)}
              </span>
              <span className="text-xs font-bold text-white/80">/月</span>
            </div>
            <span className="text-[11px] font-bold text-emerald-300 num whitespace-nowrap">
              每年 {formatMoney(plan.annualUsd, currency)}
            </span>
          </div>

          <p className="text-[11px] text-slate-300 leading-snug">{plan.fitSummary}</p>
        </div>

        {/* Rent vs Buy Segmented Switch */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/55 border border-white/15">
            <button
              type="button"
              onClick={() => onChangeHousingMode('rent')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-black transition-all ${
                !isBuy
                  ? 'bg-white text-slate-950 shadow-md'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>租房居住</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeHousingMode('buy')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-black transition-all ${
                isBuy
                  ? 'bg-amber-300 text-slate-950 shadow-md'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <Home className="w-3.5 h-3.5" />
              <span>买房自住</span>
            </button>
          </div>

          {/* Interactive Home Price Slider Panel (auto-derives fixed local property tax + HOA/maintenance) */}
          {isBuy && (
            <div className="rounded-2xl bg-amber-400/12 border border-amber-300/35 px-3.5 py-3 space-y-2.5 anim-fade-up">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-bold text-amber-200">
                    🏡 滑动调整目标房价（自动推算税费与维护）
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                    <span className="text-2xl font-black text-white num">
                      {formatMoney(plan.homePriceUsd, currency)}
                    </span>
                    <span className="rounded-full bg-emerald-400/20 border border-emerald-300/35 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200 whitespace-nowrap">
                      免房租
                    </span>
                  </div>
                </div>
                <span className="rounded-full bg-black/45 border border-white/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 num whitespace-nowrap shrink-0">
                  当地税率 {plan.propertyTaxRatePct.toFixed(2)}%
                </span>
              </div>

              {/* Home Price Slider (Thumb-Only Drag: never jumps on vertical scroll!) */}
              <div className="flex items-center gap-2.5">
                <span className="text-[9.5px] text-slate-300 num shrink-0">
                  {formatMoney(minHomeUsd, currency)}
                </span>
                <ThumbOnlySlider
                  ariaLabel="拖动圆点调整买房预算房价"
                  min={0.25}
                  max={2.5}
                  step={0.05}
                  value={homePriceScale}
                  color="#FCD34D"
                  onChange={onChangeHomePriceScale}
                  onDragChange={(d) => handleSliderDrag('housing', d)}
                />
                <span className="text-[9.5px] text-slate-300 num shrink-0">
                  {formatMoney(maxHomeUsd, currency)}
                </span>
              </div>

              {/* Auto-Derived Tax + HOA/Maintenance Breakdown */}
              <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-white/12 text-[10.5px] num">
                <div className="rounded-xl bg-black/35 px-2.5 py-1.5">
                  <div className="text-[9.5px] text-slate-300">
                    房产税（默认 {plan.propertyTaxRatePct.toFixed(2)}%/年）
                  </div>
                  <div className="font-black text-amber-200 mt-0.5">
                    {formatMoney(plan.monthlyPropertyTaxUsd, currency, false)}/月
                  </div>
                </div>
                <div className="rounded-xl bg-black/35 px-2.5 py-1.5">
                  <div className="text-[9.5px] text-slate-300">物业 / 保险 / 维修预估</div>
                  <div className="font-black text-sky-200 mt-0.5">
                    {formatMoney(plan.monthlyOwnMaintenanceUsd, currency, false)}/月
                  </div>
                </div>
              </div>

              <div className="text-[10px] text-slate-300/85 leading-snug">
                {plan.propertyTaxNote}
              </div>
            </div>
          )}
        </div>

        {/* 100% Live Segmented Allocation Bar */}
        <div className="space-y-1">
          <div className="flex h-2 w-full rounded-full overflow-hidden bg-white/10 gap-0.5">
            {plan.items.map((it) =>
              it.share > 0.005 ? (
                <div
                  key={it.key}
                  className="transition-all duration-150"
                  style={{
                    width: `${(it.share * 100).toFixed(1)}%`,
                    backgroundColor: it.color,
                  }}
                  title={`${it.label} ${Math.round(it.share * 100)}%`}
                />
              ) : null
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-300 num">
            <span>👇 拖动圆点微调各项开销</span>
            <span>
              对照：
              {currency === 'CNY'
                ? formatMoney(plan.monthlyUsd, 'USD', false)
                : formatMoney(plan.monthlyUsd, 'CNY', false)}
              /月
            </span>
          </div>
        </div>

        {/* 6 Concrete Living Standard Pillars with Individual Sliders + Dynamic Right-Side Scene Art */}
        <div className="space-y-2.5">
          {plan.items.map((it) => {
            const pctNum = Math.round(it.share * 100)
            const isBuyHousingRow = it.key === 'housing' && isBuy
            const modified = !isBuyHousingRow && Math.abs(it.scale - 1.0) > 0.01
            const isZero = !isBuyHousingRow && it.scale <= 0.01

            // Consistent 5-tier card image & description mapping:
            // x1 平民 defaults -> L1, x2 小康 -> L3, x35 小阀 -> L4, x7 大富豪 -> L5;
            // dragging down smoothly steps all the way to L1, dragging up steps all the way to L5!
            const hasCardArt = VISUAL_ART_KEYS.has(it.key)
            const effectiveScale = isBuyHousingRow ? homePriceScale : it.scale
            const tierBaseLevel =
              tier.id === 'x1' ? 1 : tier.id === 'x2' ? 3 : tier.id === 'x35' ? 4 : 5
            const rawLevel =
              effectiveScale < 1.0
                ? 1 + (tierBaseLevel - 1) * Math.max(0, effectiveScale)
                : tierBaseLevel +
                  (5 - tierBaseLevel) * Math.min(1, (effectiveScale - 1.0) / 1.35)
            const clampedLevel = Math.max(
              1,
              Math.min(5, Math.round(rawLevel))
            ) as 1 | 2 | 3 | 4 | 5
            const isDraggingThis = focusedKey === it.key
            const useDynamicCopy = clampedLevel !== tierBaseLevel
            const activeHeadline = useDynamicCopy
              ? DYNAMIC_CARD_COPY[it.key][clampedLevel].headline
              : it.headline
            const activeDetail = useDynamicCopy
              ? DYNAMIC_CARD_COPY[it.key][clampedLevel].detail
              : it.detail

            return (
              <div
                key={it.key}
                className={`relative overflow-hidden rounded-2xl border px-3.5 py-2.5 space-y-1.5 backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-300 ${
                  isDraggingThis
                    ? 'bg-slate-950/35 border-amber-300/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_28px_rgba(0,0,0,0.42)]'
                    : modified
                    ? 'bg-slate-950/60 border-amber-300/32 shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]'
                    : 'bg-slate-950/58 border-white/14 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                }`}
              >
                {/* Full-card seamlessly crossfading lifestyle background plate */}
                {hasCardArt ? (
                  <CardSceneBackdrop
                    categoryKey={it.key}
                    level={clampedLevel}
                    isFocused={isDraggingThis}
                    isZero={isZero}
                  />
                ) : (
                  <div
                    className="pointer-events-none absolute inset-0 transition-opacity duration-500"
                    style={{
                      background: `linear-gradient(135deg, rgba(15,23,42,0.82) 0%, rgba(14,116,144,${
                        isZero ? 0.05 : 0.14 + clampedLevel * 0.045
                      }) 58%, rgba(30,41,59,0.86) 100%)`,
                    }}
                    aria-hidden="true"
                  />
                )}

                <div className="relative z-10 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: it.color }}
                    />
                    <span className="text-sm leading-none">{it.emoji}</span>
                    <span className="text-xs font-black text-white">{it.label}</span>
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-200 num">
                      {pctNum}%
                    </span>
                    {modified && (
                      <span className="rounded-full bg-amber-300/20 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-200 num">
                        {isZero ? '免此项' : `${it.scale.toFixed(2).replace(/\.00$/, '')}×`}
                      </span>
                    )}
                    {isBuyHousingRow && (
                      <span className="rounded-full bg-sky-400/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-100">
                        随房价联动
                      </span>
                    )}
                  </div>
                  <span
                    className={`rounded-full bg-slate-950/58 backdrop-blur-sm border border-white/10 px-2.5 py-0.5 text-[13px] font-black num whitespace-nowrap shrink-0 transition-colors ${
                      isZero ? 'text-slate-400' : 'text-emerald-300'
                    }`}
                  >
                    {formatMoney(it.monthlyUsd, currency, false)}
                    <span className="text-[10px] text-slate-200/85 font-semibold">/月</span>
                  </span>
                </div>

                <div className="relative z-10 text-[10.5px] text-slate-200/95 leading-snug pl-3.5 pr-1 drop-shadow-[0_1px_6px_rgba(2,6,23,0.9)]">
                  {isZero ? (
                    <span className="text-slate-400">已调为 0（暂无需此项支出）</span>
                  ) : (
                    <>
                      <span
                        className={`font-bold transition-colors duration-200 ${
                          isDraggingThis ? 'text-amber-100' : 'text-amber-200'
                        }`}
                      >
                        {activeHeadline}
                      </span>
                      <span className="text-slate-300/80"> · </span>
                      <span>{activeDetail}</span>
                      {isBuyHousingRow && (
                        <div className="text-[10px] text-sky-200/95 mt-0.5 num">
                          由上方房价 {formatMoney(plan.homePriceUsd, currency)} 自动推算：房产税{' '}
                          {formatMoney(plan.monthlyPropertyTaxUsd, currency, false)} + 物业维修{' '}
                          {formatMoney(plan.monthlyOwnMaintenanceUsd, currency, false)}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Direct Per-Item Thumb-Only Slider (hidden for Buy Housing since it's driven by Home Price above) */}
                {!isBuyHousingRow && (
                  <div className="relative z-10 flex items-center gap-2.5 pl-3.5 pt-0.5">
                    <span className="text-[9.5px] text-slate-300/90 num shrink-0">0</span>
                    <ThumbOnlySlider
                      ariaLabel={`拖动圆点调节${it.label}预算`}
                      min={0}
                      max={2.5}
                      step={0.05}
                      value={it.scale}
                      color={it.color}
                      onChange={(val) => onChangeCategoryScale(it.key, val)}
                      onDragChange={(d) => handleSliderDrag(it.key, d)}
                    />
                    <span className="text-[9.5px] text-slate-200/90 num shrink-0 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                      2.5×
                    </span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Bottom Sticky Confirmation CTA */}
      <footer className="absolute bottom-0 left-0 right-0 z-30 px-4 py-3 bg-gradient-to-t from-slate-950 via-slate-950/92 to-transparent">
        <button
          type="button"
          disabled={isTooLow}
          onClick={onConfirm}
          className={`w-full flex items-center justify-center gap-2 rounded-full py-3.5 text-sm font-black transition-transform ${
            isTooLow
              ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
              : 'bg-rose-500 hover:bg-rose-400 text-white shadow-[0_12px_30px_rgba(244,63,94,0.45)] active:scale-[0.98]'
          }`}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>
            {isTooLow
              ? '请至少保留基本生活开销'
              : isBuy
              ? `确认买房 + 月开销 ${formatMoney(plan.monthlyUsd, currency, false)} · 算总资金`
              : `确认月开销 ${formatMoney(plan.monthlyUsd, currency, false)} · 生成推荐仓位`}
          </span>
          {!isTooLow && <ChevronRight className="w-4 h-4" />}
        </button>
      </footer>
    </div>
  )
}
