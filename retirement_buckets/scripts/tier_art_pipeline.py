#!/usr/bin/env python3
"""Progress tracker, WebP converter, and worldConfig.ts wirer for all 40 cities × 4 lifestyle tiers (160 unique artworks)."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCENES_DIR = REPO_ROOT / "retirement_buckets" / "mobile_ui" / "public" / "scenes"
WORLD_CONFIG_PATH = REPO_ROOT / "retirement_buckets" / "mobile_ui" / "src" / "data" / "worldConfig.ts"

TIERS = ["x1", "x2", "x35", "x7"]

# Priority Wave 1 requested by 总督 (exactly 36 remaining images -> fits in 1 free quota wave!)
PRIORITY_CITIES = [
    "nanchang",
    "kunming",
    "beijing",
    "tokyo",
    "kl",
    "hangzhou",
    "seattle",
    "la",
    "singapore",
    "taipei",
]

# City-specific visual cues for all 40 cities across 4 distinct lifestyle tiers
CITY_VISUALS: dict[str, dict[str, str]] = {
    "chiangmai": {"name": "Chiang Mai", "x1": "cozy wooden old-city balcony with jasmine & iced Thai tea", "x2": "sunlit Nimman garden cafe apartment terrace", "x35": "lush tropical pool villa overlooking Doi Suthep at golden hour", "x7": "grand Lanna hillside infinity-pool estate at lantern twilight"},
    "phuket": {"name": "Phuket", "x1": "breezy palm-lined beach condo balcony with coconut drink", "x2": "bright sea-view two-bedroom terrace over Kata Bay", "x35": "cliffside private infinity pool villa overlooking turquoise Andaman sea at sunset", "x7": "ultra-luxury headland oceanfront mansion with private yacht anchored below at twilight"},
    "bangkok": {"name": "Bangkok", "x1": "cozy sunlit riverside condo balcony with mango sticky rice & Chao Phraya longtail boats", "x2": "stylish Thonglor sky-garden high-rise terrace with iced latte & tropical greenery", "x35": "panoramic Chao Phraya riverfront infinity pool deck with Wat Arun glowing at golden sunset", "x7": "penthouse glass terrace above Bangkok glittering skyline & winding golden river at twilight"},
    "bali": {"name": "Bali", "x1": "serene Ubud bamboo terrace overlooking emerald rice terraces in soft morning mist", "x2": "sunlit tropical courtyard villa with private plunge pool, frangipani blossoms & iced coconut", "x35": "Uluwatu cliffside infinity pool villa gazing over golden Indian Ocean surf at sunset", "x7": "grand clifftop Balinese pavilion estate with floating candlelit pool & purple ocean twilight"},
    "shanghai": {"name": "Shanghai", "x1": "sunny French Concession lane balcony with plane trees", "x2": "stylish Jingan sunlit apartment overlooking Wutong avenues", "x35": "Lujiazui riverfront flat overlooking Bund sunset", "x7": "cloud-high Bund panoramic penthouse above glittering Pudong twilight"},
    "beijing": {"name": "Beijing", "x1": "cozy sunlit autumn Hutong courtyard balcony with steaming tea, persimmons & golden ginkgo leaves", "x2": "bright modern Sanlitun / Liangma River high-rise sunroom overlooking autumn golden park & blue sky", "x35": "elegant traditional-modern lakeside Siheyuan courtyard terrace beside Shichahai willow lake at golden sunset", "x7": "grand imperial-view hillside estate & glass pavilion overlooking Beijing dusk skyline & glowing lanterns"},
    "shenzhen": {"name": "Shenzhen", "x1": "fresh sunny coastal apartment balcony with bougainvillea & Shenzhen Bay greenway sea breeze", "x2": "modern Nanshan sunlit bay-view terrace with specialty coffee overlooking palm coastline", "x35": "luxurious Shenzhen Bay waterfront high-floor panoramic flat at glowing amber sunset", "x7": "ultra-modern glass penthouse with sky infinity pool above dazzling Shenzhen Bay twilight skyline"},
    "hk": {"name": "Hong Kong", "x1": "charming sunlit Sai Ying Pun / Kennedy Town harbour-glimpse balcony with milk tea & pineapple bun", "x2": "bright Mid-Levels leafy terrace overlooking Victoria Harbour & green mountain peaks in crisp daylight", "x35": "Repulse Bay / Peak luxury oceanfront terrace gazing over emerald islands at golden hour", "x7": "iconic Victoria Peak glass mansion deck above the world-famous dazzling Victoria Harbour twilight lights"},
    "taipei": {"name": "Taipei", "x1": "cozy sunny Da'an alleyway apartment balcony with potted ferns, oolong tea & scooters below", "x2": "bright sunlit Songshan cafe-style living terrace with distant lush Yangmingshan hills", "x35": "panoramic Xinyi sky terrace facing Taipei 101 glowing in warm sunset amber clouds", "x7": "exclusive Yangmingshan misty mountain hot-spring villa overlooking Taipei twilight sea of lights"},
    "hangzhou": {"name": "Hangzhou", "x1": "peaceful morning balcony overlooking weeping willows, Longjing tea cup & misty canal", "x2": "sunlit boutique tea-garden residence surrounded by emerald Longjing hills & osmanthus trees", "x35": "classical-modern lakeside Jiangnan pavilion terrace gazing across West Lake golden sunset & pagoda", "x7": "secluded West Lake cliffside luxury manor with reflecting koi pond & glowing lantern twilight"},
    "chengdu": {"name": "Chengdu", "x1": "cozy bamboo courtyard balcony with covered gaiwan tea", "x2": "bright sunlit Jinjiang riverside loft terrace", "x35": "elegant Sichuan garden residence at golden lantern dusk", "x7": "grand private bamboo-lake luxury villa estate at twilight"},
    "kunming": {"name": "Kunming", "x1": "cozy sunny spring-city flower balcony with blooming jacaranda, Pu'er tea & blue Yunnan sky", "x2": "bright Cuihu Green Lake sunlit courtyard terrace with red-billed gulls & artisan Yunnan pour-over coffee", "x35": "spacious Dianchi lakeside sunlit terrace overlooking Western Hills & golden sunset reflections", "x7": "grand Dianchi waterfront luxury garden estate with infinity pool under deep indigo twilight sky"},
    "xiamen": {"name": "Xiamen", "x1": "sunny Gulangyu-view red-roof balcony with cascading pink bougainvillea & Gongfu tea", "x2": "bright Huandao Road coastal apartment terrace overlooking golden sandy beach & blue sea", "x35": "colonial-modern seafront garden villa terrace facing Gulangyu island bathed in warm sunset", "x7": "private cliffside ocean-view luxury estate with sparkling pool & Xiamen harbor twilight lights"},
    "sanya": {"name": "Sanya", "x1": "breezy sunlit coconut-grove beach apartment balcony with tropical fruit & azure South China Sea", "x2": "modern Yalong Bay sunlit ocean-view two-bedroom balcony with hammock & turquoise bay", "x35": "private Haitang Bay beachfront infinity pool villa under glowing crimson tropical sunset", "x7": "grand headland luxury ocean estate with private marina yacht & starry tropical twilight"},
    "dali": {"name": "Dali", "x1": "cozy sunny Erhai courtyard with Cangshan snow peaks", "x2": "sunlit Bai-style white wall cafe terrace overlooking lake", "x35": "lakeside glass boutique villa terrace at golden hour", "x7": "grand private Erhai waterfront estate under starry twilight"},
    "zhengzhou": {"name": "Zhengzhou", "x1": "cozy sunny riverside neighborhood balcony with warm breakfast, green trees & clear morning sky", "x2": "bright Zhengdong New District sunlit park-view modern apartment overlooking Ruyi Lake", "x35": "panoramic waterfront residence terrace facing golden sunset reflections over Ruyi Lake & skyline", "x7": "cloud-high luxury penthouse terrace above glittering Ruyi Lake & Central Plains dusk lights"},
    "nanchang": {
        "name": "Nanchang",
        "x1": "cozy sunlit Ganjiang riverbank morning balcony with steaming clay-pot soup & hot tea overlooking willow-lined promenade and blue sky",
        "x2": "bright Honggutan sunlit riverfront modern apartment terrace overlooking wide sparkling Ganjiang River, Qiushui Square fountains & clear afternoon clouds",
        "x35": "scenic riverfront luxury flat terrace looking directly across glowing amber-crimson sunset over iconic Tengwang Pavilion and shimmering Ganjiang water",
        "x7": "cloud-high panoramic glass penthouse terrace above illuminated golden Tengwang Pavilion, dazzling Honggutan skyline & starry Ganjiang twilight",
    },
    "kl": {"name": "Kuala Lumpur", "x1": "sunny tropical condo balcony with lush rain trees, kaya toast & iced kopi in morning light", "x2": "modern Bangsar / Mont Kiara sunlit sky-pool residence overlooking emerald hills & city skyline", "x35": "luxury KLCC park-view infinity pool terrace with Petronas Twin Towers glowing in golden sunset", "x7": "sky-high glass penthouse overlooking dazzling twin towers & Kuala Lumpur emerald twilight skyline"},
    "penang": {"name": "Penang", "x1": "charming sunlit George Town heritage shophouse balcony with pastel shutters & iced teh tarik", "x2": "breezy Tanjung Bungah sunlit seafront apartment terrace overlooking calm emerald Malacca Strait", "x35": "colonial-tropical seafront garden villa terrace with infinity pool at glowing orange sea sunset", "x7": "grand Batu Ferringhi headland mansion with private beach cove & lantern-lit ocean twilight"},
    "tokyo": {"name": "Tokyo", "x1": "cozy sunlit Shimokitazawa / Setagaya wooden balcony with pour-over coffee, cherry blossoms & quiet roofs", "x2": "bright Meguro River sunlit modern apartment terrace lined with soft pink sakura trees in daylight", "x35": "panoramic Roppongi / Minato high-rise terrace overlooking Tokyo Tower & glowing Mount Fuji sunset", "x7": "ultra-luxury Azabu glass penthouse deck above Tokyo sparkling twilight metropolis & Tokyo Tower"},
    "osaka": {"name": "Osaka", "x1": "warm sunlit Nakazakicho / Tennoji morning balcony with matcha & neighborhood rooftop charm", "x2": "bright Nakanoshima riverside sunlit modern terrace overlooking tree-lined canals & bridges", "x35": "panoramic Umeda sky-residence terrace bathed in warm golden dusk over Osaka Bay & castle", "x7": "luxurious high-floor glass penthouse overlooking Osaka glowing twilight skyline & shimmering rivers"},
    "kyoto": {"name": "Kyoto", "x1": "serene morning wooden engawa veranda beside Kamogawa river with matcha tea & soft sakura petals", "x2": "sunlit Arashiyama / Higashiyama machiya courtyard with moss garden, bamboo & dappled sunlight", "x35": "refined private cedar-wood ryokan terrace overlooking crimson autumn maple valley at golden sunset", "x7": "secluded Higashiyama private estate with lantern-lit rock garden, steaming onsen & five-story pagoda dusk"},
    "okinawa": {"name": "Okinawa", "x1": "breezy sunlit coral-stone cottage balcony with hibiscus flowers & sparkling turquoise lagoon", "x2": "bright Chatan / Onna sunlit sea-view apartment terrace overlooking emerald reef & white clouds", "x35": "cliffside private infinity pool villa overlooking Kerama blue sea at glowing tropical sunset", "x7": "grand oceanfront Ryukyu luxury resort estate with private sandy cove & starry twilight sea"},
    "singapore": {"name": "Singapore", "x1": "bright sunlit Tiong Bahru / East Coast breezy apartment balcony with tropical greenery & kopi", "x2": "stylish Marina / River Valley biophilic sky-garden condo terrace filled with palms & sunlight", "x35": "luxury Marina Bay waterfront infinity pool deck overlooking Supertrees & golden harbor sunset", "x7": "iconic Sentosa Cove waterfront glass mansion with private yacht berth & glowing twilight bay"},
    "sf": {"name": "San Francisco", "x1": "cozy sunny Sunset District bay-window nook with coffee", "x2": "bright Pacific Heights Victorian balcony overlooking bay", "x35": "panoramic Marin / Twin Peaks sunset glass terrace overlooking Golden Gate", "x7": "grand Pacific Heights cliffside glass mansion above Golden Gate twilight"},
    "la": {"name": "Los Angeles", "x1": "sunny Santa Monica palm-lined bungalow patio with avocado toast & blue Pacific sky", "x2": "bright Silver Lake / Venice sunlit Spanish-modern terrace with citrus trees & ocean breeze", "x35": "mid-century modern Hollywood Hills infinity pool deck overlooking golden sunset canyon & ocean", "x7": "iconic Beverly Hills / Malibu glass cliffside estate above twinkling Los Angeles twilight lights"},
    "seattle": {"name": "Seattle", "x1": "cozy sunlit Ballard cedar-wood porch with steaming espresso, evergreens & sailboat glimpses", "x2": "bright Queen Anne sunlit craftsman terrace overlooking Puget Sound & snow-capped Mount Rainier", "x35": "waterfront Lake Washington glass cedar residence with private dock & golden alpenglow sunset", "x7": "grand Bainbridge / Medina waterfront estate overlooking glowing Seattle Space Needle twilight skyline"},
    "nyc": {"name": "New York", "x1": "cozy sunlit Brooklyn brownstone stoop & fire-escape coffee", "x2": "bright West Village loft overlooking leafy street", "x35": "Central Park sunset penthouse terrace", "x7": "Billionaires Row glass sky penthouse above glittering Manhattan twilight"},
    "austin": {"name": "Austin", "x1": "sunny South Congress live-oak bungalow porch with breakfast tacos, acoustic guitar & morning light", "x2": "bright Zilker sunlit limestone-and-glass terrace overlooking greenbelt & Lady Bird Lake", "x35": "modern Hill Country infinity-pool deck gazing across golden sunset over Lake Austin & skyline", "x7": "grand Westlake hillside limestone estate with resort pool above Austin glowing twilight horizon"},
    "honolulu": {"name": "Honolulu", "x1": "breezy sunlit Waikiki / Kailua lanai balcony with plumeria, Kona coffee & turquoise trade-wind waves", "x2": "bright Diamond Head sunlit ocean-view terrace framed by swaying coconut palms & rainbow mist", "x35": "luxury Kahala beachfront pool villa terrace overlooking golden Hawaiian sunset over calm surf", "x7": "grand Lanikai / Diamond Head cliffside oceanfront estate with tiki torches & starry Pacific twilight"},
    "vancouver": {"name": "Vancouver", "x1": "cozy sunlit Kitsilano balcony with maple leaves, coffee & snow-dusted North Shore mountains", "x2": "bright Coal Harbour / Yaletown sunlit glass balcony overlooking sailboats & Stanley Park evergreens", "x35": "West Vancouver cedar-and-glass cliffside deck gazing over golden Burrard Inlet sunset", "x7": "grand waterfront West Vancouver glass estate with infinity pool facing Vancouver glowing twilight skyline"},
    "toronto": {"name": "Toronto", "x1": "cozy sunlit Annex / Riverdale brick porch with autumn maples, warm latte & crisp blue sky", "x2": "bright Harbourfront sunlit lake-view terrace overlooking sailboats on shimmering Lake Ontario", "x35": "panoramic Yorkville sky-terrace flat facing CN Tower bathed in warm golden sunset clouds", "x7": "ultra-luxury lakefront glass penthouse deck above Toronto dazzling twilight skyline & glowing CN Tower"},
    "sydney": {"name": "Sydney", "x1": "sunny Bondi / Surry Hills breezy balcony with flat white coffee, sandstone & bright coastal blue", "x2": "bright Kirribilli / Manly sunlit harbour-view terrace overlooking sparkling ferries & blue water", "x35": "panoramic Point Piper sandstone-and-glass pool deck facing Sydney Opera House at golden sunset", "x7": "iconic Sydney Harbour waterfront luxury mansion with private jetty & glowing Bridge twilight"},
    "melbourne": {"name": "Melbourne", "x1": "cozy sunlit Fitzroy / Carlton iron-lace terrace balcony with specialty latte & leafy street", "x2": "bright St Kilda / South Yarra sunlit modern apartment terrace overlooking bay & palm boulevard", "x35": "panoramic Yarra River penthouse terrace glowing in warm golden dusk over Melbourne skyline", "x7": "grand Brighton / Toorak architect-designed glass garden mansion with illuminated pool at twilight"},
    "lisbon": {"name": "Lisbon", "x1": "cozy sunlit Alfama terracotta balcony with espresso", "x2": "bright Principe Real tiled terrace overlooking Tagus", "x35": "panoramic Tagus riverfront terrace at golden sunset", "x7": "grand Sintra / Cascais cliffside estate at twilight"},
    "barcelona": {"name": "Barcelona", "x1": "sunny Eixample wrought-iron balcony with café con leche, terracotta tiles & morning Mediterranean sun", "x2": "bright Gràcia / Barceloneta sunlit modernist terrace with potted bougainvillea & distant sea", "x35": "panoramic Eixample rooftop pool terrace looking toward Sagrada Familia bathed in golden sunset", "x7": "grand Tibidabo hillside Mediterranean stone villa with infinity pool overlooking Barcelona twilight coast"},
    "athens": {"name": "Athens", "x1": "sunny Plaka whitewashed stone balcony with olive tree, Greek coffee & bright Aegean blue sky", "x2": "bright Kolonaki / Glyfada sunlit marble terrace with lemon trees & distant turquoise Riviera sea", "x35": "panoramic rooftop terrace dining table facing the golden Parthenon Acropolis at glowing sunset", "x7": "grand Athenian Riviera cliffside white-marble infinity pool estate under deep indigo Aegean twilight"},
    "london": {"name": "London", "x1": "cozy sunlit Notting Hill pastel-house window balcony with Earl Grey tea, flowers & spring sky", "x2": "bright Kensington / Richmond sunlit leafy garden terrace overlooking historic townhouses & park", "x35": "panoramic Thames Embankment penthouse terrace facing golden sunset over Big Ben & river", "x7": "grand Mayfair / Chelsea glass rooftop conservatory estate overlooking London glittering twilight skyline"},
    "zurich": {"name": "Zurich", "x1": "cozy sunlit Old Town wooden window overlooking Limmat", "x2": "bright Lake Zurich sunlit balcony with Alpine views", "x35": "panoramic Gold Coast lakefront sunset terrace", "x7": "grand Alpine lakefront luxury estate at twilight"},
    "dubai": {"name": "Dubai", "x1": "bright sunlit JVC / Marina modern pool-view balcony with Arabic coffee & clear desert blue sky", "x2": "sleek Dubai Marina sunlit high-rise terrace overlooking turquoise canal, yachts & palms", "x35": "luxury Palm Jumeirah beachfront infinity pool villa gazing at golden Persian Gulf sunset", "x7": "ultra-luxury Downtown / Palm glass sky estate overlooking glowing Burj Khalifa twilight skyline"},
}

TIER_MOOD = {
    "x1": "warm bright morning sunlight, cozy relatable lived-in charm, Makoto Shinkai & Studio Ghibli anime painting style",
    "x2": "crisp sunlit afternoon clarity, comfortable airy lifestyle elegance, Makoto Shinkai & Studio Ghibli anime painting style",
    "x35": "lush golden-hour sunset glow, amber clouds & rich warm cinematic reflections, Makoto Shinkai anime film background art",
    "x7": "dramatic blue-hour twilight sky, glowing warm architectural lights & starlit luxury serenity, Makoto Shinkai anime masterpiece",
}


def md5_file(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


# 15 shared dynamic right-side card background paintings (5 categories × 3 tiers: low / mid / high)
CARD_VISUALS: list[tuple[str, str, str]] = [
    ("housing", "low", "cozy sunlit minimalist studio apartment interior with warm wooden desk, potted plant & bright window morning light"),
    ("housing", "mid", "spacious sunlit modern living room with floor-to-ceiling balcony glass doors, soft linen sofa & scenic green city view"),
    ("housing", "high", "panoramic luxury cliffside glass penthouse villa with glowing twilight infinity pool & sweeping horizon view"),
    ("food", "low", "warm inviting homemade local noodle bowl, fresh green vegetables & steaming teacup on sunlit wooden table"),
    ("food", "mid", "vibrant artisanal cafe brunch, fresh sushi platter, pour-over coffee & tropical fruit on sunny terrace table"),
    ("food", "high", "candlelit Michelin fine dining table with plated gourmet dishes, crystal wine glasses & golden evening harbor glow"),
    ("transport", "low", "cute retro pastel electric scooter & sunlit neighborhood tram gliding along tree-lined boulevard"),
    ("transport", "mid", "sleek modern silver SUV cruising peacefully along a sunlit scenic coastal highway with sparkling ocean"),
    ("transport", "high", "luxury business-class jet window & sleek grand tourer parked by private coastal marina at golden sunset"),
    ("healthcare", "low", "warm sunlit friendly neighborhood clinic reception with indoor greenery, tea & peaceful morning light"),
    ("healthcare", "mid", "serene upscale private medical wellness center lounge with warm timber, sunlit garden courtyard & calm spa ambiance"),
    ("healthcare", "high", "ultra-luxury sunlit longevity & concierge wellness sanctuary with tranquil reflecting pool & mountain view"),
    ("leisure", "low", "peaceful sunlit independent bookshop cafe with open paperback, iced coffee & dappled park trees outside"),
    ("leisure", "mid", "vibrant resort turquoise swimming pool, palm shade loungers & sunlit coastal weekend getaway"),
    ("leisure", "high", "sleek white private yacht gliding across crystal emerald bay at golden sunset with champagne glasses"),
]


def cmd_next_cards(n: int = 5) -> None:
    missing = []
    for cat, lvl, desc in CARD_VISUALS:
        f = SCENES_DIR / f"card_{cat}_{lvl}.webp"
        if not (f.exists() and f.stat().st_size > 5_000):
            prompt = (
                f"Horizontal 16:9 scenic anime background illustration for a lifestyle card ({cat} - {lvl}): {desc}. "
                f"Makoto Shinkai and Studio Ghibli anime film background art style, luminous atmosphere, clean composition focused on the right two-thirds, "
                f"no text, no watermarks, no UI elements."
            )
            missing.append({"category": cat, "level": lvl, "prompt": prompt})
        if len(missing) >= n:
            break
    print(json.dumps(missing, ensure_ascii=False, indent=2))


def cmd_convert_card(cat: str, lvl: str, src_path: str) -> None:
    src = Path(src_path)
    if not src.exists():
        raise FileNotFoundError(f"Source image not found: {src}")
    dst = SCENES_DIR / f"card_{cat}_{lvl}.webp"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vf",
            "scale=480:270:force_original_aspect_ratio=increase,crop=480:270",
            "-c:v",
            "libwebp",
            "-quality",
            "82",
            str(dst),
        ],
        check=True,
    )
    print(f"SAVED {dst} ({dst.stat().st_size} bytes, md5={md5_file(dst)})")


def _ordered_city_ids() -> list[str]:
    ordered = [c for c in PRIORITY_CITIES if c in CITY_VISUALS]
    ordered += [c for c in CITY_VISUALS if c not in ordered]
    return ordered


def cmd_status() -> None:
    done = []
    missing = []
    priority_missing = []
    hashes: dict[str, list[str]] = {}
    for cid in _ordered_city_ids():
        for tid in TIERS:
            f = SCENES_DIR / f"ct_{cid}_{tid}.webp"
            if f.exists() and f.stat().st_size > 10_000:
                h = md5_file(f)
                hashes.setdefault(h, []).append(f.name)
                done.append((cid, tid))
            else:
                missing.append((cid, tid))
                if cid in PRIORITY_CITIES:
                    priority_missing.append((cid, tid))

    dupes = {h: files for h, files in hashes.items() if len(files) > 1}
    print(f"PROGRESS: {len(done)}/{len(CITY_VISUALS) * len(TIERS)} bespoke city×tier WebPs on disk")
    print(f"PRIORITY_10_MISSING: {len(priority_missing)}/36 ({', '.join(f'{c}:{t}' for c, t in priority_missing[:10])}...)")
    print(f"TOTAL_MISSING: {len(missing)}")
    if dupes:
        print(f"DUPLICATE_HASHES: {dupes}")
    else:
        print("DUPLICATE_HASHES: 0 (100% unique)")

    # Cities ready to wire (all 4 ct_{cid}_{tid}.webp present)
    fully_ready = [
        cid for cid in _ordered_city_ids()
        if all((SCENES_DIR / f"ct_{cid}_{tid}.webp").exists() for tid in TIERS)
    ]
    print(f"FULLY_READY_CITIES ({len(fully_ready)}/40): {', '.join(fully_ready)}")
    if missing:
        print("NEXT_12_MISSING (PRIORITY FIRST):")
        for cid, tid in missing[:12]:
            spec = CITY_VISUALS[cid]
            print(f"  - {cid} {tid} ({spec['name']}): {spec[tid]} | {TIER_MOOD[tid]}")


def cmd_next_batch(n: int = 4) -> None:
    missing = []
    for cid in _ordered_city_ids():
        spec = CITY_VISUALS[cid]
        for tid in TIERS:
            f = SCENES_DIR / f"ct_{cid}_{tid}.webp"
            if not (f.exists() and f.stat().st_size > 10_000):
                prompt = (
                    f"Vertical 9:16 mobile full-screen scenic background illustration of {spec['name']} retirement lifestyle ({tid}): "
                    f"{spec[tid]}. {TIER_MOOD[tid]}. "
                    f"Painterly clouds, luminous atmosphere, high detail, peaceful open upper sky for mobile UI overlay, "
                    f"no text, no watermarks, no UI elements, no crowds."
                )
                missing.append({"city": cid, "tier": tid, "name": spec["name"], "prompt": prompt})
            if len(missing) >= n:
                break
        if len(missing) >= n:
            break
    print(json.dumps(missing, ensure_ascii=False, indent=2))


def cmd_convert(city: str, tier: str, src_path: str) -> None:
    src = Path(src_path)
    if not src.exists():
        raise FileNotFoundError(f"Source image not found: {src}")
    dst = SCENES_DIR / f"ct_{city}_{tier}.webp"
    # Center-crop & scale cleanly to 720x1280 9:16 WebP using ffmpeg (zero Python PIL dependency)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vf",
            "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280",
            "-c:v",
            "libwebp",
            "-quality",
            "82",
            str(dst),
        ],
        check=True,
    )
    print(f"SAVED {dst} ({dst.stat().st_size} bytes, md5={md5_file(dst)})")


def cmd_wire_world_config() -> None:
    """Update worldConfig.ts so every city with all 4 ct_{cid}_{tid}.webp files points to them."""
    text = WORLD_CONFIG_PATH.read_text(encoding="utf-8")
    updated = 0
    for cid in CITY_VISUALS:
        if not all((SCENES_DIR / f"ct_{cid}_{tid}.webp").exists() for tid in TIERS):
            continue
        # Match either `sameCityTiers('./scenes/city_<cid>.webp')` OR partial `tierImages: { ... }` block for this city
        pattern = re.compile(
            rf"(id:\s*'{re.escape(cid)}',[\s\S]*?tierImages:\s*)(?:sameCityTiers\([^\)]*\)|\{{\s*x1:[\s\S]*?x7:[^\n]*\n\s*\}})"
        )
        replacement = (
            r"\1{\n"
            f"          x1: './scenes/ct_{cid}_x1.webp',\n"
            f"          x2: './scenes/ct_{cid}_x2.webp',\n"
            f"          x35: './scenes/ct_{cid}_x35.webp',\n"
            f"          x7: './scenes/ct_{cid}_x7.webp',\n"
            "        }"
        )
        new_text, count = pattern.subn(replacement, text, count=1)
        if count == 1 and new_text != text:
            text = new_text
            updated += 1
    if updated:
        WORLD_CONFIG_PATH.write_text(text, encoding="utf-8")
    print(f"WIRED {updated} newly completed cities in worldConfig.ts")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "status":
        cmd_status()
    elif cmd == "next":
        n = int(sys.argv[2]) if len(sys.argv) > 2 else 6
        cmd_next_batch(n)
    elif cmd == "convert":
        cmd_convert(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "next_cards":
        n = int(sys.argv[2]) if len(sys.argv) > 2 else 5
        cmd_next_cards(n)
    elif cmd == "convert_card":
        cmd_convert_card(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "wire":
        cmd_wire_world_config()
    else:
        print("Usage: tier_art_pipeline.py [status | next [N] | next_cards [N] | convert <city> <tier> <src> | convert_card <cat> <lvl> <src> | wire]")
        sys.exit(1)
