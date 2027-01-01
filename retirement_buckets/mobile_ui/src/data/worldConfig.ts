export type CurrencyMode = 'CNY' | 'USD'
export type CountryId =
  | 'thailand'
  | 'indonesia'
  | 'china'
  | 'japan'
  | 'malaysia'
  | 'singapore'
  | 'usa'
  | 'canada'
  | 'australia'
  | 'europe'
  | 'uae'

export type LifestyleTierId = 'x1' | 'x2' | 'x35' | 'x7'
export type DisasterCutKey = '0' | '60' | '100'

export type AtmosphereType =
  | 'lanterns'
  | 'ocean_glint'
  | 'sakura'
  | 'city_bokeh'
  | 'golden_motes'
  | 'snow_bokeh'
  | 'rain_neon'
  | 'rain_steam'
  | 'rain_cozy'
  | 'rain_shield'
  | 'champagne'
  | 'warp_stars'

export const USD_TO_CNY = 7.22

export interface BdcHoldingSpec {
  ticker: string
  name: string
  weight: number // internal weight within BDC_TOP (sums to 1.00)
  role: string
}

/** Union of Top-3 Market Cap (ARCC/MAIN/OBDC) & Top-3 Internally Managed (MAIN/HTGC/CSWC), 50% Equal + 50% Mcap */
export const BDC_TOP_HOLDINGS: BdcHoldingSpec[] = [
  { ticker: 'ARCC', name: 'Ares Capital', weight: 0.33, role: '市值第 1 龙头，穿越 2008 危机' },
  { ticker: 'MAIN', name: 'Main Street (内管)', weight: 0.20, role: '市值第 2 & 内部管理第 1，月度派息王者' },
  { ticker: 'OBDC', name: 'Blue Owl', weight: 0.19, role: '市值第 3，大型私募直贷蓝筹' },
  { ticker: 'HTGC', name: 'Hercules (内管)', weight: 0.15, role: '内部管理第 2，科技与生命科学创投债' },
  { ticker: 'CSWC', name: 'Capital SW (内管)', weight: 0.13, role: '内部管理第 3，1999起全周期实盘' },
]

export interface CitySpec {
  id: string
  name: string
  subtitle: string
  stampCode: string
  /** 1x local household median annual income in USD */
  medianIncomeUsd: number
  /** Bespoke Makoto Shinkai / Ghibli city artwork */
  image: string
  /** Per-tier artwork: 9 original cities have 36 bespoke city×tier scenes; new cities frame their own bespoke painting */
  tierImages: Record<LifestyleTierId, string>
  fallbackGrad: string
  atmosphere: AtmosphereType
  poeticLine: string
}

export interface TierSpec {
  id: LifestyleTierId
  multiplier: number
  multLabel: string
  label: string
  emoji: string
  subtitle: string
  defaultExtraRatio: number
  defaultExtraLabel: string
  defaultDisasterKey: DisasterCutKey
  image: string
  atmosphere: AtmosphereType
  fallbackGrad: string
}

export interface CountrySpec {
  id: CountryId
  name: string
  flag: string
  medianIncomeUsd: number
  cities: CitySpec[]
  tierFlavor: Record<LifestyleTierId, { tagline: string; speech: string }>
}

function sameCityTiers(img: string): Record<LifestyleTierId, string> {
  return { x1: img, x2: img, x35: img, x7: img }
}

export const LIFESTYLE_TIERS: TierSpec[] = [
  {
    id: 'x1',
    multiplier: 1.0,
    multLabel: '1×',
    label: '平民',
    emoji: '🛵',
    subtitle: '1× 当地中位',
    defaultExtraRatio: 0.08,
    defaultExtraLabel: '+8%额外投资',
    defaultDisasterKey: '0',
    image: './scenes/tier_pingmin.webp',
    atmosphere: 'golden_motes',
    fallbackGrad: 'linear-gradient(160deg, #0D9488 0%, #F59E0B 60%, #1E293B 100%)',
  },
  {
    id: 'x2',
    multiplier: 2.0,
    multLabel: '2×',
    label: '小康',
    emoji: '☕',
    subtitle: '2× 宽裕自由',
    defaultExtraRatio: 0.25,
    defaultExtraLabel: '+25%额外投资',
    defaultDisasterKey: '60',
    image: './scenes/tier_xiaokang.webp',
    atmosphere: 'golden_motes',
    fallbackGrad: 'linear-gradient(160deg, #0F766E 0%, #38BDF8 55%, #0F172A 100%)',
  },
  {
    id: 'x35',
    multiplier: 3.5,
    multLabel: '3.5×',
    label: '小阀',
    emoji: '🏖️',
    subtitle: '3.5× 品质旅居',
    defaultExtraRatio: 0.5,
    defaultExtraLabel: '+50%额外投资',
    defaultDisasterKey: '60',
    image: './scenes/tier_xiaofa.webp',
    atmosphere: 'ocean_glint',
    fallbackGrad: 'linear-gradient(160deg, #0284C7 0%, #0EA5E9 55%, #0F172A 100%)',
  },
  {
    id: 'x7',
    multiplier: 7.0,
    multLabel: '7×',
    label: '大富豪',
    emoji: '🛥️',
    subtitle: '7× 云端顶配',
    defaultExtraRatio: 1.0,
    defaultExtraLabel: '+100%额外投资',
    defaultDisasterKey: '100',
    image: './scenes/tier_dafuhao.webp',
    atmosphere: 'champagne',
    fallbackGrad: 'linear-gradient(160deg, #4C1D95 0%, #DB2777 48%, #0F172A 100%)',
  },
]

export const ALL_COUNTRIES: CountrySpec[] = [
  {
    id: 'thailand',
    name: '泰国',
    flag: '🇹🇭',
    medianIncomeUsd: 12_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 泳池公寓 + 芒果糯米饭夜市自由',
        speech: '楼下免费大泳池，一杯冰泰奶六块钱，暖阳晒到不想回国。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 精致景观两居 + 咖啡馆与周末海岛',
        speech: '每天睡到自然醒去古城喝手冲，每月还能顺手飞趟曼谷普吉。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 独栋泳池别墅 + 每周SPA随时跳岛',
        speech: '泳池边喝着冰椰青，明天飞安达曼海湾包船潜水看落日。',
      },
      x7: {
        tagline: '7× 云端顶配 · 悬崖海景庄园 + 私人游艇管家全包',
        speech: '海景庄园香槟已冰好，船长，往珊瑚湾慢行。',
      },
    },
    cities: [
      {
        id: 'chiangmai',
        name: '清迈',
        subtitle: '素贴山古城慢生活',
        stampCode: 'TH · CNX',
        medianIncomeUsd: 11_000,
        image: './scenes/city_chiangmai.webp',
        tierImages: {
          x1: './scenes/ct_chiangmai_x1.webp',
          x2: './scenes/ct_chiangmai_x2.webp',
          x35: './scenes/ct_chiangmai_x35.webp',
          x7: './scenes/ct_chiangmai_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #92400E 0%, #EA580C 48%, #1C1917 100%)',
        atmosphere: 'lanterns',
        poeticLine: '古城寺庙与咖啡香 · 性价比之王',
      },
      {
        id: 'phuket',
        name: '普吉岛',
        subtitle: '翡翠海湾与椰林落日',
        stampCode: 'TH · HKT',
        medianIncomeUsd: 14_000,
        image: './scenes/city_phuket.webp',
        tierImages: {
          x1: './scenes/ct_phuket_x1.webp',
          x2: './scenes/ct_phuket_x2.webp',
          x35: './scenes/ct_phuket_x35.webp',
          x7: './scenes/ct_phuket_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0284C7 0%, #0D9488 52%, #0F172A 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '终年暖阳 · 安达曼玻璃海湾',
      },
      {
        id: 'bangkok',
        name: '曼谷',
        subtitle: '湄南河暮色与国际都会',
        stampCode: 'TH · BKK',
        medianIncomeUsd: 17_000,
        image: './scenes/city_bangkok.webp',
        tierImages: {
          x1: './scenes/ct_bangkok_x1.webp',
          x2: './scenes/ct_bangkok_x2.webp',
          x35: './scenes/ct_bangkok_x35.webp',
          x7: './scenes/ct_bangkok_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #312E81 0%, #D97706 52%, #090D16 100%)',
        atmosphere: 'lanterns',
        poeticLine: '顶级私立医疗与美食 · 东南亚烟火不夜城',
      },
    ],
  },
  {
    id: 'indonesia',
    name: '印尼',
    flag: '🇮🇩',
    medianIncomeUsd: 10_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 稻田泳池小独栋 + 冲浪瑜伽慢生活',
        speech: '早上对着翠绿梯田练完瑜伽，下午骑车去海滩看金色晚霞。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 私家泳池两卧别墅 + 每日冰椰与 SPA',
        speech: '乌布的鸟鸣叫醒清晨，海风伴着冰咖啡，时间在这里慢了一半。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 悬崖海景独栋别墅 + 专职司机与厨师',
        speech: '私人泳池映着印度洋落日，管家刚端来现烤龙虾与冰香槟。',
      },
      x7: {
        tagline: '7× 云端顶配 · 乌鲁瓦图一线海景庄园 + 游艇与私佣团队',
        speech: '整片悬崖海岸线都是自家庭院，下周坐游艇去科莫多潜水。',
      },
    },
    cities: [
      {
        id: 'bali',
        name: '巴厘岛',
        subtitle: '乌布稻田与印度洋落日',
        stampCode: 'ID · DPS',
        medianIncomeUsd: 12_000,
        image: './scenes/city_bali.webp',
        tierImages: {
          x1: './scenes/ct_bali_x1.webp',
          x2: './scenes/ct_bali_x2.webp',
          x35: './scenes/ct_bali_x35.webp',
          x7: './scenes/ct_bali_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #065F46 0%, #EA580C 52%, #1C1917 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '全球数字游民圣地 · 别墅与海风自由',
      },
    ],
  },
  {
    id: 'china',
    name: '中国',
    flag: '🇨🇳',
    medianIncomeUsd: 16_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 温馨小窝 + 外卖早茶火锅自由',
        speech: '早上米线中午火锅，外卖半小时到门口，人间烟火最抚人心。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 阳光大两居 + 山姆自由 + 每年两趟出国游',
        speech: '不内卷不打卡，周末高铁到处溜达，日子过得比上班舒坦十倍。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 核心景观大平层 + 私教高尔夫 + 四季旅居',
        speech: '春秋看苍山洱海，冬天去热带过冬，分红准时把生活费打进卡里。',
      },
      x7: {
        tagline: '7× 云端顶配 · 湖景顶豪庄园 + 私厨家宴 + 商务舱说走就走',
        speech: '清晨品明前龙井，周末飞去海边私汤庄园小住两天。',
      },
    },
    cities: [
      {
        id: 'shanghai',
        name: '上海',
        subtitle: '外滩流光与摩登都市',
        stampCode: 'CN · SHA',
        medianIncomeUsd: 24_500,
        image: './scenes/city_shanghai.webp',
        tierImages: {
          x1: './scenes/ct_shanghai_x1.webp',
          x2: './scenes/ct_shanghai_x2.webp',
          x35: './scenes/ct_shanghai_x35.webp',
          x7: './scenes/ct_shanghai_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #7E22CE 48%, #090D16 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '全球顶级医疗与美食 · 梧桐与陆家嘴',
      },
      {
        id: 'beijing',
        name: '北京',
        subtitle: '胡同秋色与京城烟火',
        stampCode: 'CN · BJS',
        medianIncomeUsd: 23_500,
        image: './scenes/city_beijing.webp',
        tierImages: {
          x1: './scenes/ct_beijing_x1.webp',
          x2: './scenes/ct_beijing_x2.webp',
          x35: './scenes/ct_beijing_x35.webp',
          x7: './scenes/ct_beijing_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #7C2D12 0%, #B45309 48%, #0F172A 100%)',
        atmosphere: 'lanterns',
        poeticLine: '银杏后海与全国顶尖三甲 · 古都气派',
      },
      {
        id: 'shenzhen',
        name: '深圳',
        subtitle: '深圳湾海风与年轻都会',
        stampCode: 'CN · SZX',
        medianIncomeUsd: 22_500,
        image: './scenes/city_shenzhen.webp',
        tierImages: {
          x1: './scenes/ct_shenzhen_x1.webp',
          x2: './scenes/ct_shenzhen_x2.webp',
          x35: './scenes/ct_shenzhen_x35.webp',
          x7: './scenes/ct_shenzhen_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0F172A 0%, #0284C7 52%, #090D16 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '冬暖夏绿海滨公园 · 毗邻香港效率拉满',
      },
      {
        id: 'hk',
        name: '香港',
        subtitle: '维港流光与山海金融港',
        stampCode: 'HK · HKG',
        medianIncomeUsd: 52_500,
        image: './scenes/city_hk.webp',
        tierImages: {
          x1: './scenes/ct_hk_x1.webp',
          x2: './scenes/ct_hk_x2.webp',
          x35: './scenes/ct_hk_x35.webp',
          x7: './scenes/ct_hk_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #0F766E 52%, #020617 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '零资本利得税 · 维港暮色与顶配美食医疗',
      },
      {
        id: 'taipei',
        name: '台北',
        subtitle: '象山暮色与人情巷弄',
        stampCode: 'TW · TPE',
        medianIncomeUsd: 24_500,
        image: './scenes/city_taipei.webp',
        tierImages: {
          x1: './scenes/ct_taipei_x1.webp',
          x2: './scenes/ct_taipei_x2.webp',
          x35: './scenes/ct_taipei_x35.webp',
          x7: './scenes/ct_taipei_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #312E81 0%, #EA580C 52%, #0F172A 100%)',
        atmosphere: 'lanterns',
        poeticLine: '全民健保性价比之王 · 夜市茶香慢生活',
      },
      {
        id: 'hangzhou',
        name: '杭州',
        subtitle: '西湖烟柳与江南水墨',
        stampCode: 'CN · HGH',
        medianIncomeUsd: 17_500,
        image: './scenes/city_hangzhou.webp',
        tierImages: {
          x1: './scenes/ct_hangzhou_x1.webp',
          x2: './scenes/ct_hangzhou_x2.webp',
          x35: './scenes/ct_hangzhou_x35.webp',
          x7: './scenes/ct_hangzhou_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0F766E 0%, #D97706 50%, #1C1917 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '一半山水一半城 · 龙井茶香与精致江南',
      },
      {
        id: 'chengdu',
        name: '成都',
        subtitle: '竹林茶馆与红灯笼夜色',
        stampCode: 'CN · CTU',
        medianIncomeUsd: 15_000,
        image: './scenes/city_chengdu.webp',
        tierImages: {
          x1: './scenes/ct_chengdu_x1.webp',
          x2: './scenes/ct_chengdu_x2.webp',
          x35: './scenes/ct_chengdu_x35.webp',
          x7: './scenes/ct_chengdu_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #991B1B 52%, #0F172A 100%)',
        atmosphere: 'lanterns',
        poeticLine: '巴适安逸 · 盖碗茶配火锅江湖',
      },
      {
        id: 'kunming',
        name: '昆明',
        subtitle: '四季如春与滇池红嘴鸥',
        stampCode: 'CN · KMG',
        medianIncomeUsd: 12_000,
        image: './scenes/city_kunming.webp',
        tierImages: {
          x1: './scenes/ct_kunming_x1.webp',
          x2: './scenes/ct_kunming_x2.webp',
          x35: './scenes/ct_kunming_x35.webp',
          x7: './scenes/ct_kunming_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #4C1D95 0%, #0EA5E9 50%, #1E293B 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '春城花都 · 全年不用开空调的康养省会',
      },
      {
        id: 'xiamen',
        name: '厦门',
        subtitle: '鼓浪屿红顶与环岛海风',
        stampCode: 'CN · XMN',
        medianIncomeUsd: 16_000,
        image: './scenes/city_xiamen.webp',
        tierImages: {
          x1: './scenes/ct_xiamen_x1.webp',
          x2: './scenes/ct_xiamen_x2.webp',
          x35: './scenes/ct_xiamen_x35.webp',
          x7: './scenes/ct_xiamen_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0284C7 0%, #EC4899 50%, #1E293B 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '海上花园 · 三角梅与温柔闽南慢时光',
      },
      {
        id: 'sanya',
        name: '三亚',
        subtitle: '北纬18°椰风碧海',
        stampCode: 'CN · SYX',
        medianIncomeUsd: 15_000,
        image: './scenes/city_sanya.webp',
        tierImages: {
          x1: './scenes/ct_sanya_x1.webp',
          x2: './scenes/ct_sanya_x2.webp',
          x35: './scenes/ct_sanya_x35.webp',
          x7: './scenes/ct_sanya_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0284C7 0%, #F59E0B 52%, #0F172A 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '避寒康养天花板 · 终年短袖看海',
      },
      {
        id: 'dali',
        name: '大理',
        subtitle: '苍山洱海风花雪月',
        stampCode: 'CN · DLI',
        medianIncomeUsd: 12_000,
        image: './scenes/city_dali.webp',
        tierImages: {
          x1: './scenes/ct_dali_x1.webp',
          x2: './scenes/ct_dali_x2.webp',
          x35: './scenes/ct_dali_x35.webp',
          x7: './scenes/ct_dali_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0F766E 0%, #38BDF8 45%, #1E293B 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '推窗见苍山雪 · 环洱海慢骑',
      },
      {
        id: 'zhengzhou',
        name: '郑州',
        subtitle: '如意湖暮色与中原枢纽',
        stampCode: 'CN · CGO',
        medianIncomeUsd: 11_500,
        image: './scenes/city_zhengzhou.webp',
        tierImages: {
          x1: './scenes/ct_zhengzhou_x1.webp',
          x2: './scenes/ct_zhengzhou_x2.webp',
          x35: './scenes/ct_zhengzhou_x35.webp',
          x7: './scenes/ct_zhengzhou_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #312E81 0%, #D97706 50%, #0F172A 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '米字高铁通全国 · 极低生活成本大省会',
      },
      {
        id: 'nanchang',
        name: '南昌',
        subtitle: '滕王阁落霞与赣江秋水',
        stampCode: 'CN · KHN',
        medianIncomeUsd: 11_000,
        image: './scenes/city_nanchang.webp',
        tierImages: {
          x1: './scenes/ct_nanchang_x1.webp',
          x2: './scenes/ct_nanchang_x2.webp',
          x35: './scenes/ct_nanchang_x35.webp',
          x7: './scenes/ct_nanchang_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #7C2D12 0%, #EA580C 50%, #0F172A 100%)',
        atmosphere: 'lanterns',
        poeticLine: '落霞与孤鹜齐飞 · 超低房价与鲜辣瓦罐汤',
      },
    ],
  },
  {
    id: 'malaysia',
    name: '马来西亚',
    flag: '🇲🇾',
    medianIncomeUsd: 18_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 高空泳池公寓 + 全中文街区美食自由',
        speech: '早上一碗肉骨茶配冰美禄，语言零障碍，物价温柔得不像话。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 满家乐/海景大两居 + 高性价比私医全保',
        speech: '冬天避寒住高空泳池房，周末一小时飞泰国巴厘岛太省心。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 双子塔景观大平层/独栋洋房 + 钟点管家',
        speech: '在热带雨林高尔夫球场挥完杆，晚上回阳台看双子塔华灯初上。',
      },
      x7: {
        tagline: '7× 云端顶配 · 顶层复式豪宅 + 专车司机与新马双城自由',
        speech: '白沙罗山庄私厨晚宴正开席，明早商务舱顺道飞新加坡看展。',
      },
    },
    cities: [
      {
        id: 'kl',
        name: '吉隆坡',
        subtitle: '双子塔暮色与热带花园都会',
        stampCode: 'MY · KUL',
        medianIncomeUsd: 21_000,
        image: './scenes/city_kl.webp',
        tierImages: {
          x1: './scenes/ct_kl_x1.webp',
          x2: './scenes/ct_kl_x2.webp',
          x35: './scenes/ct_kl_x35.webp',
          x7: './scenes/ct_kl_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #312E81 0%, #0F766E 52%, #090D16 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '华语无缝衔接 · 高空泳池与顶级性价比',
      },
      {
        id: 'penang',
        name: '槟城',
        subtitle: '南洋骑楼与安达曼海风',
        stampCode: 'MY · PEN',
        medianIncomeUsd: 16_000,
        image: './scenes/city_penang.webp',
        tierImages: {
          x1: './scenes/ct_penang_x1.webp',
          x2: './scenes/ct_penang_x2.webp',
          x35: './scenes/ct_penang_x35.webp',
          x7: './scenes/ct_penang_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #B45309 0%, #0D9488 52%, #1C1917 100%)',
        atmosphere: 'lanterns',
        poeticLine: '亚洲最佳退休海岛之一 · 满街闽粤烟火味',
      },
    ],
  },
  {
    id: 'japan',
    name: '日本',
    flag: '🇯🇵',
    medianIncomeUsd: 40_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 精致 1LDK 公寓 + 国民健保 + 便利店与拉面自由',
        speech: '干净安静又有礼貌，街角面包店刚出炉的吐司配手冲太治愈。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 阳光品质两居 + 新干线四季赏樱泡温泉',
        speech: '春看鸭川樱花秋赏枫，周末泡完箱根私汤回城吃 omakase。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 港区塔楼/京都庭院宅 + 精密医疗与滑雪自由',
        speech: '推窗见东京塔与富士山剪影，冬天去北海道二世谷滑粉雪。',
      },
      x7: {
        tagline: '7× 云端顶配 · 麻布顶豪/京都枯山水庄园 + 专车私医全包',
        speech: '私家枯山水庭院赏红叶，管家已订好银座米其林三星包间。',
      },
    },
    cities: [
      {
        id: 'tokyo',
        name: '东京',
        subtitle: '塔楼流光与极致秩序都会',
        stampCode: 'JP · TYO',
        medianIncomeUsd: 34_500,
        image: './scenes/city_tokyo.webp',
        tierImages: {
          x1: './scenes/ct_tokyo_x1.webp',
          x2: './scenes/ct_tokyo_x2.webp',
          x35: './scenes/ct_tokyo_x35.webp',
          x7: './scenes/ct_tokyo_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #DB2777 52%, #090D16 100%)',
        atmosphere: 'sakura',
        poeticLine: '全球最安全整洁的超级都市 · 医疗与美食天花板',
      },
      {
        id: 'osaka',
        name: '大阪',
        subtitle: '关西美食之都与河岸樱雪',
        stampCode: 'JP · OSA',
        medianIncomeUsd: 28_000,
        image: './scenes/city_osaka.webp',
        tierImages: {
          x1: './scenes/ct_osaka_x1.webp',
          x2: './scenes/ct_osaka_x2.webp',
          x35: './scenes/ct_osaka_x35.webp',
          x7: './scenes/ct_osaka_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #312E81 0%, #F59E0B 50%, #0F172A 100%)',
        atmosphere: 'sakura',
        poeticLine: '关西烟火气 · 房价房租比东京温柔三成',
      },
      {
        id: 'kyoto',
        name: '京都',
        subtitle: '鸭川樱雪与千年古韵',
        stampCode: 'JP · UKY',
        medianIncomeUsd: 36_000,
        image: './scenes/city_kyoto.webp',
        tierImages: {
          x1: './scenes/ct_kyoto_x1.webp',
          x2: './scenes/ct_kyoto_x2.webp',
          x35: './scenes/ct_kyoto_x35.webp',
          x7: './scenes/ct_kyoto_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #9D174D 0%, #F59E0B 50%, #1C1917 100%)',
        atmosphere: 'sakura',
        poeticLine: '四季如画 · 骑行鸭川与古寺茶香',
      },
      {
        id: 'okinawa',
        name: '冲绳',
        subtitle: '琉球果冻海与长寿海岛',
        stampCode: 'JP · OKA',
        medianIncomeUsd: 29_000,
        image: './scenes/city_okinawa.webp',
        tierImages: {
          x1: './scenes/ct_okinawa_x1.webp',
          x2: './scenes/ct_okinawa_x2.webp',
          x35: './scenes/ct_okinawa_x35.webp',
          x7: './scenes/ct_okinawa_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0284C7 0%, #14B8A6 52%, #0F172A 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '世界蓝区长寿之乡 · 日本夏威夷慢海岛',
      },
    ],
  },
  {
    id: 'singapore',
    name: '新加坡',
    flag: '🇸🇬',
    medianIncomeUsd: 92_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 地铁精装公寓 + 食阁美食 + 亚洲顶尖医疗治安',
        speech: '花园城市全年穿短袖，出门地铁直达，治安好到半夜放心散步。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 泳池 Condo 两居 + 樟宜机场周末飞遍亚太',
        speech: '双语无障碍加上零资本利得税，美股分红拿得干干净净。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 东海岸/乌节路高端大宅 + 拥车自驾与私医直付',
        speech: '傍晚在东海岸吹海风慢跑，周末一家人飞巴厘岛或东京度周末。',
      },
      x7: {
        tagline: '7× 云端顶配 · 圣淘沙水岸别墅 + 私人游艇与家族办公室礼遇',
        speech: '游艇直接停在自家花园码头，滨海湾烟花就在露台正前方。',
      },
    },
    cities: [
      {
        id: 'singapore',
        name: '新加坡',
        subtitle: '滨海湾花园与亚洲财富港',
        stampCode: 'SG · SIN',
        medianIncomeUsd: 92_000,
        image: './scenes/city_singapore.webp',
        tierImages: {
          x1: './scenes/ct_singapore_x1.webp',
          x2: './scenes/ct_singapore_x2.webp',
          x35: './scenes/ct_singapore_x35.webp',
          x7: './scenes/ct_singapore_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0F172A 0%, #0D9488 52%, #020617 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '零资本利得税 · 华人友好花园金融枢纽',
      },
    ],
  },
  {
    id: 'usa',
    name: '美国',
    flag: '🇺🇸',
    medianIncomeUsd: 87_500,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 舒适公寓/郊区房 + Costco 满载 + 国家公园自驾',
        speech: '开着车逛完国家公园，周末后院烤牛排配精酿太自在。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 阳光好区大豪斯 + 每年两趟欧洲夏威夷度假',
        speech: '经典 2 倍中位水准！沿海岸公路兜风，美股分红每月准时到账。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 山海景观独栋豪宅 + 全家商务舱 + 顶级医疗',
        speech: '纳帕酒庄品完霞多丽，下周全家商务舱直飞瑞士滑雪。',
      },
      x7: {
        tagline: '7× 云端顶配 · 顶豪庄园/曼哈顿顶层 + 私人飞机拼机自由',
        speech: '私人飞机刚落地夏威夷，管家已把高尔夫球杆装上车。',
      },
    },
    cities: [
      {
        id: 'sf',
        name: '旧金山/加州',
        subtitle: '金门大桥与太平洋落日',
        stampCode: 'US · SFO',
        medianIncomeUsd: 97_000,
        image: './scenes/city_sf.webp',
        tierImages: {
          x1: './scenes/ct_sf_x1.webp',
          x2: './scenes/ct_sf_x2.webp',
          x35: './scenes/ct_sf_x35.webp',
          x7: './scenes/ct_sf_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #C2410C 0%, #FB923C 50%, #1E293B 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '阳光海岸与纳帕酒香 · 美元复利主场',
      },
      {
        id: 'la',
        name: '洛杉矶',
        subtitle: '圣莫尼卡椰林与天使晚霞',
        stampCode: 'US · LAX',
        medianIncomeUsd: 86_500,
        image: './scenes/city_la.webp',
        tierImages: {
          x1: './scenes/ct_la_x1.webp',
          x2: './scenes/ct_la_x2.webp',
          x35: './scenes/ct_la_x35.webp',
          x7: './scenes/ct_la_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #7C2D12 0%, #EC4899 50%, #0F172A 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '300天南加暖阳 · 华人美食全美最全',
      },
      {
        id: 'seattle',
        name: '西雅图',
        subtitle: '太空针塔与雷尼尔雪山',
        stampCode: 'US · SEA',
        medianIncomeUsd: 81_500,
        image: './scenes/city_seattle.webp',
        tierImages: {
          x1: './scenes/ct_seattle_x1.webp',
          x2: './scenes/ct_seattle_x2.webp',
          x35: './scenes/ct_seattle_x35.webp',
          x7: './scenes/ct_seattle_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E3A8A 0%, #0F766E 52%, #0F172A 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '零州所得税 · 翡翠之城与雪山湖泊',
      },
      {
        id: 'nyc',
        name: '纽约',
        subtitle: '曼哈顿暮色与中央公园',
        stampCode: 'US · NYC',
        medianIncomeUsd: 94_500,
        image: './scenes/city_nyc.webp',
        tierImages: {
          x1: './scenes/ct_nyc_x1.webp',
          x2: './scenes/ct_nyc_x2.webp',
          x35: './scenes/ct_nyc_x35.webp',
          x7: './scenes/ct_nyc_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #312E81 0%, #D97706 50%, #090D16 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '世界之都 · 百老汇与秋日曼哈顿',
      },
      {
        id: 'austin',
        name: '奥斯汀',
        subtitle: '湖畔夕阳与德州音乐之都',
        stampCode: 'US · AUS',
        medianIncomeUsd: 70_000,
        image: './scenes/city_austin.webp',
        tierImages: {
          x1: './scenes/ct_austin_x1.webp',
          x2: './scenes/ct_austin_x2.webp',
          x35: './scenes/ct_austin_x35.webp',
          x7: './scenes/ct_austin_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #92400E 0%, #EA580C 52%, #0F172A 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '零州所得税 · 大房子与高性价比科技慢城',
      },
      {
        id: 'houston',
        name: '休斯顿',
        subtitle: '百利中餐与德州医疗中心',
        stampCode: 'US · IAH',
        medianIncomeUsd: 62_500,
        image: './scenes/ct_houston_x2.webp',
        tierImages: {
          x1: './scenes/ct_houston_x1.webp',
          x2: './scenes/ct_houston_x2.webp',
          x35: './scenes/ct_houston_x35.webp',
          x7: './scenes/ct_houston_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E3A8A 0%, #D97706 52%, #0F172A 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '零州税低房价 · 全美顶尖中餐与顶级医疗',
      },
      {
        id: 'honolulu',
        name: '夏威夷·檀香山',
        subtitle: '威基基碧海与钻石山晚霞',
        stampCode: 'US · HNL',
        medianIncomeUsd: 85_000,
        image: './scenes/city_honolulu.webp',
        tierImages: {
          x1: './scenes/ct_honolulu_x1.webp',
          x2: './scenes/ct_honolulu_x2.webp',
          x35: './scenes/ct_honolulu_x35.webp',
          x7: './scenes/ct_honolulu_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0284C7 0%, #EA580C 52%, #1E293B 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '太平洋彩虹天堂 · 全美最低房产税之一',
      },
    ],
  },
  {
    id: 'canada',
    name: '加拿大',
    flag: '🇨🇦',
    medianIncomeUsd: 70_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 天车现代公寓 + 全民免费医疗 + 史丹利公园慢跑',
        speech: '早上喝着热咖啡看雪山倒影，下午去海堤散步看海鸥落日。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 海景两居室 + 冬天惠斯勒滑雪夏天泛舟',
        speech: '华人美食遍地都是，空气清新到每天深呼吸都像在度假。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 温西/西温山海独栋洋房 + 北美亚太商务飞',
        speech: '推开露台就是英吉利湾帆影，下周开车去班夫看翡翠冰川湖。',
      },
      x7: {
        tagline: '7× 云端顶配 · 西温一线海景庄园 + 惠斯勒直升机滑雪',
        speech: '海边私家大宅壁炉正暖，明早直升机直飞雪山粉雪道。',
      },
    },
    cities: [
      {
        id: 'vancouver',
        name: '温哥华',
        subtitle: '雪山海湾与森林都市',
        stampCode: 'CA · YVR',
        medianIncomeUsd: 60_000,
        image: './scenes/city_vancouver.webp',
        tierImages: {
          x1: './scenes/ct_vancouver_x1.webp',
          x2: './scenes/ct_vancouver_x2.webp',
          x35: './scenes/ct_vancouver_x35.webp',
          x7: './scenes/ct_vancouver_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E3A8A 0%, #0D9488 52%, #0F172A 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '常年霸榜全球最宜居 · 华人美食与山海兼得',
      },
      {
        id: 'toronto',
        name: '多伦多',
        subtitle: '安大略湖畔与枫叶塔影',
        stampCode: 'CA · YYZ',
        medianIncomeUsd: 58_000,
        image: './scenes/city_toronto.webp',
        tierImages: {
          x1: './scenes/ct_toronto_x1.webp',
          x2: './scenes/ct_toronto_x2.webp',
          x35: './scenes/ct_toronto_x35.webp',
          x7: './scenes/ct_toronto_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #EA580C 50%, #0F172A 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '北美多元金融之都 · OHIP 免费医保与成熟华人圈',
      },
    ],
  },
  {
    id: 'australia',
    name: '澳大利亚',
    flag: '🇦🇺',
    medianIncomeUsd: 74_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 阳光轨道公寓 + 全民 Medicare + 澳白咖啡与海滩',
        speech: '清晨去海边游个泳再喝杯 Flat White，阳光多到用不完。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 海风品质两居 + 大洋路/酒庄周末自驾游',
        speech: '节奏松弛得像天天在过周末，全民医保加商保看病彻底安心。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 港湾景观洋房 + 高尔夫帆船 + 亚太商务舱',
        speech: '傍晚在悉尼港看白帆归航，周末飞塔斯马尼亚吃生蚝品黑皮诺。',
      },
      x7: {
        tagline: '7× 云端顶配 · 海港私家码头庄园 + 私人游艇与酒庄包机',
        speech: '歌剧院灯光就在客厅窗外，船长，今晚绕海湾慢航一圈。',
      },
    },
    cities: [
      {
        id: 'sydney',
        name: '悉尼',
        subtitle: '白帆海港与金色海岸',
        stampCode: 'AU · SYD',
        medianIncomeUsd: 86_000,
        image: './scenes/city_sydney.webp',
        tierImages: {
          x1: './scenes/ct_sydney_x1.webp',
          x2: './scenes/ct_sydney_x2.webp',
          x35: './scenes/ct_sydney_x35.webp',
          x7: './scenes/ct_sydney_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1D4ED8 0%, #EC4899 52%, #0F172A 100%)',
        atmosphere: 'ocean_glint',
        poeticLine: '南半球海港明珠 · 阳光海滩与顶级医疗',
      },
      {
        id: 'melbourne',
        name: '墨尔本',
        subtitle: '复古电车与全球咖啡之都',
        stampCode: 'AU · MEL',
        medianIncomeUsd: 74_000,
        image: './scenes/city_melbourne.webp',
        tierImages: {
          x1: './scenes/ct_melbourne_x1.webp',
          x2: './scenes/ct_melbourne_x2.webp',
          x35: './scenes/ct_melbourne_x35.webp',
          x7: './scenes/ct_melbourne_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #92400E 0%, #0F766E 52%, #1C1917 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '文艺花园与咖啡巷弄 · 极度松弛的南半球慢城',
      },
    ],
  },
  {
    id: 'europe',
    name: '欧洲',
    flag: '🇪🇺',
    medianIncomeUsd: 48_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 阳光老城公寓 + 露天咖啡 + 欧铁慢游',
        speech: '晒着温暖太阳喝现磨浓缩，下午坐火车去海边发呆。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 露台景观洋房 + 申根27国深度旅居',
        speech: '早上逛农夫市集买鲜花奶酪，周末飞去托斯卡纳酒庄小住。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 海景/湖景大平层木屋 + 私人滑雪与米其林',
        speech: '推窗就是蓝海或雪山，壁炉旁品着红酒奶酪太治愈。',
      },
      x7: {
        tagline: '7× 云端顶配 · 湖岸/地中海古堡庄园 + 摩纳哥游艇过夏',
        speech: '夏天游艇停蔚蓝海岸，冬天直升机直降阿尔卑斯雪道。',
      },
    },
    cities: [
      {
        id: 'lisbon',
        name: '里斯本',
        subtitle: '大西洋红顶与复古电车',
        stampCode: 'PT · LIS',
        medianIncomeUsd: 30_000,
        image: './scenes/city_lisbon.webp',
        tierImages: {
          x1: './scenes/ct_lisbon_x1.webp',
          x2: './scenes/ct_lisbon_x2.webp',
          x35: './scenes/ct_lisbon_x35.webp',
          x7: './scenes/ct_lisbon_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #0284C7 0%, #F59E0B 52%, #1C1917 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '300天灿烂阳光 · 西欧性价比天花板',
      },
      {
        id: 'barcelona',
        name: '巴塞罗那',
        subtitle: '高迪红顶与地中海暖阳',
        stampCode: 'ES · BCN',
        medianIncomeUsd: 36_000,
        image: './scenes/city_barcelona.webp',
        tierImages: {
          x1: './scenes/ct_barcelona_x1.webp',
          x2: './scenes/ct_barcelona_x2.webp',
          x35: './scenes/ct_barcelona_x35.webp',
          x7: './scenes/ct_barcelona_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #C2410C 0%, #0284C7 52%, #1C1917 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '地中海艺术之城 · 海滩海鲜饭与慢午休',
      },
      {
        id: 'athens',
        name: '雅典',
        subtitle: '卫城暮色与爱琴海岛风',
        stampCode: 'GR · ATH',
        medianIncomeUsd: 23_000,
        image: './scenes/city_athens.webp',
        tierImages: {
          x1: './scenes/ct_athens_x1.webp',
          x2: './scenes/ct_athens_x2.webp',
          x35: './scenes/ct_athens_x35.webp',
          x7: './scenes/ct_athens_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E3A8A 0%, #F59E0B 52%, #1C1917 100%)',
        atmosphere: 'golden_motes',
        poeticLine: '全欧超高性价比 · 阳光橄榄树与爱琴海跳岛',
      },
      {
        id: 'london',
        name: '伦敦',
        subtitle: '泰晤士暮色与英伦都会',
        stampCode: 'UK · LON',
        medianIncomeUsd: 63_000,
        image: './scenes/city_london.webp',
        tierImages: {
          x1: './scenes/ct_london_x1.webp',
          x2: './scenes/ct_london_x2.webp',
          x35: './scenes/ct_london_x35.webp',
          x7: './scenes/ct_london_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #0284C7 52%, #090D16 100%)',
        atmosphere: 'city_bokeh',
        poeticLine: '世界文化中心 · 免费博物馆与 NHS 全民医保',
      },
      {
        id: 'zurich',
        name: '苏黎世',
        subtitle: '阿尔卑斯雪山与红火车',
        stampCode: 'CH · ZRH',
        medianIncomeUsd: 105_000,
        image: './scenes/city_zurich.webp',
        tierImages: {
          x1: './scenes/ct_zurich_x1.webp',
          x2: './scenes/ct_zurich_x2.webp',
          x35: './scenes/ct_zurich_x35.webp',
          x7: './scenes/ct_zurich_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1D4ED8 0%, #60A5FA 48%, #0F172A 100%)',
        atmosphere: 'snow_bokeh',
        poeticLine: '人间仙境 · 极致的秩序与湖光山色',
      },
    ],
  },
  {
    id: 'uae',
    name: '阿联酋',
    flag: '🇦🇪',
    medianIncomeUsd: 84_000,
    tierFlavor: {
      x1: {
        tagline: '1× 当地中位 · 现代泳池公寓 + 零个人所得税 + 极致治安',
        speech: '全城崭新又安全，投资收益与个人收入零税率，冬日暖阳太舒服。',
      },
      x2: {
        tagline: '2× 宽裕小康 · 迪拜码头海景两居 + 免税好车 + 欧亚中转枢纽',
        speech: '冬天晒着 25°C 暖阳看游艇入港，飞欧洲马尔代夫全在五小时内。',
      },
      x35: {
        tagline: '3.5× 品质小阀 · 棕榈岛海景大宅 + 高尔夫海滩俱乐部 + 阿航商务舱',
        speech: '清晨在棕榈岛私家海滩慢跑，晚上去市中心露台看哈利法塔星海。',
      },
      x7: {
        tagline: '7× 云端顶配 · 棕榈岛私人沙滩庄园 + 超级游艇与全球头等舱',
        speech: '沙漠星空与摩天星海尽收眼底，零税率让每一分复利全额落袋。',
      },
    },
    cities: [
      {
        id: 'dubai',
        name: '迪拜',
        subtitle: '未来天际线与碧海游艇湾',
        stampCode: 'AE · DXB',
        medianIncomeUsd: 88_000,
        image: './scenes/city_dubai.webp',
        tierImages: {
          x1: './scenes/ct_dubai_x1.webp',
          x2: './scenes/ct_dubai_x2.webp',
          x35: './scenes/ct_dubai_x35.webp',
          x7: './scenes/ct_dubai_x7.webp',
        },
        fallbackGrad: 'linear-gradient(180deg, #1E1B4B 0%, #D97706 52%, #020617 100%)',
        atmosphere: 'champagne',
        poeticLine: '0% 个人所得税 · 全球顶级治安与冬日暖阳',
      },
    ],
  },
]

/**
 * Published countries/cities strictly filtered to ONLY cities where every single
 * lifestyle tier (x1 / x2 / x35 / x7) has its own unique bespoke artwork (zero reuse).
 * As additional city×tier paintings complete and are wired into ALL_COUNTRIES,
 * those cities automatically become live on the next build & deploy.
 */
export const COUNTRIES: CountrySpec[] = ALL_COUNTRIES.map((country) => ({
  ...country,
  cities: country.cities.filter(
    (city) => new Set(Object.values(city.tierImages)).size === 4
  ),
})).filter((country) => country.cities.length > 0)

export interface DisasterOption {
  key: DisasterCutKey
  cut: number
  emoji: string
  title: string
  shortTitle: string
  badge: string
  desc: string
  speech: string
  withdrawPctLabel: string
  image: string
  atmosphere: AtmosphereType
  fallbackGrad: string
}

export const DISASTER_OPTIONS: DisasterOption[] = [
  {
    key: '0',
    cut: 0.0,
    emoji: '🚗',
    title: '灾年去开 Uber',
    shortTitle: '开Uber零提款',
    badge: '最省本金',
    desc: '股市大崩盘时一分不卖股票！夜雨开几单拉拉客、听乘客吹牛，牛市回来立刻收车。',
    speech: '股市崩盘？不慌！打开 Uber 跑几单机场，股票一股都不割！',
    withdrawPctLabel: '灾年 0 提款',
    image: './scenes/hustle_uber.webp',
    atmosphere: 'rain_neon',
    fallbackGrad: 'linear-gradient(180deg, #0F172A 0%, #1E293B 55%, #020617 100%)',
  },
  {
    key: '60',
    cut: 0.6,
    emoji: '🏠',
    title: '灾年居家煲汤',
    shortTitle: '居家煲汤6折',
    badge: '默认稳妥',
    desc: '坚决不上班不摆摊！只在大跌年暂停出国游，听着雨声在家煲汤撸猫按 6 折优雅过冬。',
    speech: '绝不打工！外面暴风暴雨，我在家撸猫煲汤追剧等牛市～',
    withdrawPctLabel: '灾年 6 折领钱',
    image: './scenes/hustle_home.webp',
    atmosphere: 'rain_cozy',
    fallbackGrad: 'linear-gradient(180deg, #1E293B 0%, #9A3412 55%, #0F172A 100%)',
  },
  {
    key: '100',
    cut: 1.0,
    emoji: '🥂',
    title: '管他暴跌照常浪',
    shortTitle: '照常100%浪',
    badge: '铁血硬扛',
    desc: '天塌下来也不能降低生活标准！哪怕 2008 级暴跌也 100% 全额领钱，用厚本金硬扛到底。',
    speech: '暴跌关我什么事？窗外惊涛骇浪，舱内香槟照常举杯！',
    withdrawPctLabel: '灾年 100% 全领',
    image: './scenes/hustle_luxury.webp',
    atmosphere: 'rain_shield',
    fallbackGrad: 'linear-gradient(180deg, #0F172A 0%, #4C1D95 52%, #090D16 100%)',
  },
]

export interface FriendlyAsset {
  ticker: string
  emoji: string
  name: string
  short: string
  bucketHint: 'growth' | 'income'
  color: string
  explain: string
}

export const ASSET_FRIENDLY: Record<string, FriendlyAsset> = {
  QQQ: {
    ticker: 'QQQ',
    emoji: '🚀',
    name: '纳指科技巨头',
    short: '纳指100',
    bucketHint: 'growth',
    color: '#38BDF8',
    explain: '苹果、英伟达、微软等顶级科技巨头',
  },
  QLD: {
    ticker: 'QLD',
    emoji: '⚡',
    name: '2倍纳指加速引擎',
    short: '2x纳指',
    bucketHint: 'growth',
    color: '#818CF8',
    explain: '小仓位用2倍杠杆放大牛市复利火箭',
  },
  XLG: {
    ticker: 'XLG',
    emoji: '👑',
    name: '标普前50超级巨头',
    short: '标普50',
    bucketHint: 'growth',
    color: '#60A5FA',
    explain: '全美市值前50的顶级巨无霸精选',
  },
  'BRK-B': {
    ticker: 'BRK-B',
    emoji: '🧓',
    name: '巴菲特伯克希尔',
    short: '巴菲特',
    bucketHint: 'growth',
    color: '#2DD4BF',
    explain: '保险+铁路+能源+巨额美债现金的稳健帝国',
  },
  SPY: {
    ticker: 'SPY',
    emoji: '🇺🇸',
    name: '标普500美股大盘',
    short: '标普500',
    bucketHint: 'growth',
    color: '#3B82F6',
    explain: '美国最强的500家上市公司打包持有',
  },
  GLD: {
    ticker: 'GLD',
    emoji: '🪙',
    name: '实物黄金避风港',
    short: '黄金',
    bucketHint: 'income',
    color: '#FACC15',
    explain: '印钞与恐慌时最硬的避险压舱石',
  },
  QQQI: {
    ticker: 'QQQI',
    emoji: '🧾',
    name: '纳指高息收租',
    short: '高息期权',
    bucketHint: 'income',
    color: '#F472B6',
    explain: '边拿科技股边卖期权收月息（约14%年息）',
  },
  BDC_TOP: {
    ticker: 'BDC_TOP',
    emoji: '🏦',
    name: '5大蓝筹BDC收息篮',
    short: '5大BDC',
    bucketHint: 'income',
    color: '#A78BFA',
    explain: '市值前三∪内管前三（半等权半市值）：ARCC/MAIN/OBDC/HTGC/CSWC',
  },
  MLPX: {
    ticker: 'MLPX',
    emoji: '🛢️',
    name: '北美能源管道收过路费',
    short: '油气管道',
    bucketHint: 'income',
    color: '#FB923C',
    explain: '输油输气不管涨跌都收过路费，高息抗通胀',
  },
  SCHD: {
    ticker: 'SCHD',
    emoji: '💰',
    name: '美股高质量红利蓝筹',
    short: '高股息',
    bucketHint: 'income',
    color: '#34D399',
    explain: '连续多年涨分红的百强现金牛公司',
  },
  XLE: {
    ticker: 'XLE',
    emoji: '⛽',
    name: '石油能源巨头',
    short: '能源石油',
    bucketHint: 'income',
    color: '#F97316',
    explain: '通胀飙升、物价暴涨时的天然护盾',
  },
  XLP: {
    ticker: 'XLP',
    emoji: '🛒',
    name: '日常必需消费',
    short: '必需消费',
    bucketHint: 'income',
    color: '#2DD4BF',
    explain: '可口可乐、宝洁、沃尔玛，经济再差也要买',
  },
  XLU: {
    ticker: 'XLU',
    emoji: '🔌',
    name: '美国公用事业电力',
    short: '电力公用',
    bucketHint: 'income',
    color: '#14B8A6',
    explain: '收水电费+AI数据中心供电底座，稳健分红',
  },
  SGOV: {
    ticker: 'SGOV',
    emoji: '💵',
    name: '美国超短国债现金',
    short: '美债现金',
    bucketHint: 'income',
    color: '#94A3B8',
    explain: '接近零波动的美元活期利息现金池',
  },
}

export function formatMoney(usd: number, currency: CurrencyMode, compact = true): string {
  if (!Number.isFinite(usd)) return '—'
  if (currency === 'CNY') {
    const cny = usd * USD_TO_CNY
    if (compact) {
      if (Math.abs(cny) >= 100_000_000) return `¥${(cny / 100_000_000).toFixed(2)}亿`
      if (Math.abs(cny) >= 10_000) return `¥${Math.round(cny / 10_000).toLocaleString('zh-CN')}万`
    }
    return `¥${Math.round(cny).toLocaleString('zh-CN')}`
  }
  if (compact) {
    if (Math.abs(usd) >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`
    if (Math.abs(usd) >= 10_000) return `$${Math.round(usd / 1_000)}k`
    if (Math.abs(usd) >= 1_000) return `$${(usd / 1_000).toFixed(1)}k`
  }
  return `$${Math.round(usd).toLocaleString('en-US')}`
}

export function formatMoneyDual(usd: number): { usd: string; cny: string } {
  return {
    usd: formatMoney(usd, 'USD', true),
    cny: formatMoney(usd, 'CNY', true),
  }
}

export function getPersonaTitle(
  cityName: string,
  tierId: LifestyleTierId
): string {
  const tierSuffix: Record<LifestyleTierId, string> = {
    x1: '慢生活躺平家',
    x2: '宽裕小康派',
    x35: '自由品质家',
    x7: '云端大富豪',
  }
  return `${cityName} · ${tierSuffix[tierId]}`
}
