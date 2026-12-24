"""Offline guess at what an account or post is about.

Meta's export does not say which category an account belongs to, so this scores the words in
captions, hashtags and account names against small English + Romanian word lists. Nothing is
sent anywhere. Results are estimates and the interface labels them that way.

Each topic has two lists: words that must match a whole word in a caption, and stems that may
appear anywhere inside a hashtag or username ("footballmemes", "gymlife_ro").
"""
from __future__ import annotations

import re
from functools import lru_cache

from .parsing import fold

_RAW: dict[str, tuple[str, str]] = {
    "Humour & memes": (
        "meme memes funny lol lmao lmfao humor humour comedy joke jokes prank hilarious shitpost glume gluma "
        "amuzant haios umor banc bancuri comedie standup relatable parody satire caterinca ras",
        "meme funny humor humour comedy comedie glume shitpost standup lmao caterinca parody",
    ),
    "Football": (
        "football soccer fotbal gol goluri goal goals messi ronaldo fifa uefa fcsb dinamo ucl laliga cfr "
        "steaua barcelona madrid arsenal chelsea liverpool juventus striker goalkeeper penalty derby superliga "
        "fotbalist mbappe neymar haaland yamal hagi",
        "football futbol fotbal soccer premierleague championsleague laliga realmadrid barcelona ronaldo messi superliga worldcup",
    ),
    "Sports": (
        "sport sports basketball nba tennis tenis boxing box ufc mma wrestling volleyball volei handbal "
        "handball baschet olympics olympic athlete running marathon alergare ski skiing snowboard cycling "
        "ciclism swimming inot f1 motogp formula1 halep championship skate skateboarding surf surfing rugby",
        "basketball tennis boxing volley handbal baschet olympic marathon snowboard skateboard formula1 motogp ufcfight cycling",
    ),
    "Fitness & gym": (
        "gym fitness workout bodybuilding muscle muscles protein cardio squat deadlift bench biceps abs "
        "bulking cutting antrenament sala antrenor calisthenics crossfit yoga pilates physique powerlifting "
        "exercises exercise proteine pushups",
        "gym fitness workout bodybuild calisthenic crossfit pilates powerlift physique antrenament",
    ),
    "Music": (
        "music song songs album rap hiphop trap concert dj lyrics muzica piesa melodie manele guitar piano "
        "singer spotify producer beats rapper techno house edm band vinyl remix cantec cantaret chitara "
        "festival playlist acoustic drummer untold neversea albumul concertul feat",
        "music muzica hiphop techno guitar rapper concert manele spotify playlist drummer edm trapmusic musician untold neversea",
    ),
    "Film, TV & celebrities": (
        "movie movies film films cinema actor actress netflix hbo series episode trailer marvel disney "
        "oscar serial seriale filme regizor celebrity celebrities hollywood dc batman spiderman sitcom "
        "screenplay director breakingbad",
        "movie cinema netflix marvel hollywood celebrity actress filmmaker disney spiderman batman breakingbad starwars",
    ),
    "Anime & comics": (
        "anime manga otaku naruto onepiece cosplay luffy goku sasuke itachi jujutsu demonslayer "
        "manhwa webtoon comics comic waifu gojo dragonball",
        "anime manga otaku naruto onepiece cosplay jujutsu demonslayer dragonball manhwa webtoon attackontitan",
    ),
    "Gaming": (
        "gaming gamer gamers game games playstation ps5 xbox nintendo fortnite minecraft valorant csgo cs2 "
        "steam twitch gta esports roblox lol leagueoflegends jocuri jocul streamer warzone rockstar",
        "gaming gamer playstation xbox nintendo fortnite minecraft valorant csgo counterstrike twitch esports roblox leagueoflegends pcbuild warzone",
    ),
    "Tech & programming": (
        "tech technology programming coding developer software javascript python java code coder ai "
        "chatgpt iphone android robot robotics engineering programare programator tehnologie startup linux "
        "cybersecurity computer laptop gadgets gadget electronics arduino algorithm frontend backend",
        "programming coding developer software javascript python technology artificialintelligence machinelearning cybersecurity webdev gadget robotics programmer arduino",
    ),
    "Science & education": (
        "science physics chemistry biology math maths mathematics space nasa astronomy history facts "
        "learn education school university student stiinta fizica chimie matematica istorie "
        "educatie scoala facultate profesor invatare lectii bac psychology psihologie documentary",
        "science physics chemistry biology astronomy mathematic education psychology didyouknow stiinta istorie psihologie",
    ),
    "Books & literature": (
        "book books reading reader novel author literature poetry poem poems bookstagram carte carti citit lectura "
        "literatura literar poezie poezii scriitor scriitoare librarie kindle",
        "bookstagram booklover literatur literar poetry poezie librarie bookworm",
    ),
    "News & politics": (
        "news breaking politics political election elections president government minister parliament "
        "stiri stire politica alegeri presedinte guvern parlament ministru psd pnl usr aur war "
        "ukraine russia protest protests trump nato primar jurnalist journalist vot",
        "politic election breakingnews stiri alegeri protest journalis jurnalis ukraine digi24",
    ),
    "Cars & motorcycles": (
        "car cars auto bmw audi mercedes porsche ferrari lamborghini drift jdm supercar supercars turbo "
        "engine motor moto motorcycle masina masini volkswagen toyota nissan amg ducati yamaha kawasaki "
        "honda bike exhaust racing horsepower motocicleta dacia supra golf",
        "bmwm carsof supercar porsche ferrari lamborghini mercedes motorcycle jdmcars carlifestyle drifting carporn audis3 bikelife masini carmeme ducati",
    ),
    "Fashion & style": (
        "fashion outfit outfits style ootd streetwear sneakers nike adidas dress vintage model clothing "
        "haine moda rochie tinuta tinute couture runway thrift jewelry bijuterii shein zara wardrobe jacket",
        "fashion outfit streetwear sneaker vintagestyle ootd couture stylist clothing jewelry tinute bijuterii",
    ),
    "Beauty & hair": (
        "makeup beauty skincare nails hair hairstyle lipstick cosmetics machiaj unghii coafura par "
        "frumusete salon manicure barber lashes gene eyeliner foundation haircut frizer mascara perfume parfum",
        "makeup beauty skincare nailart hairstyle cosmetic machiaj unghii manicure barber lashes perfume parfum haircut",
    ),
    "Food & drink": (
        "food recipe recipes cooking chef delicious restaurant pizza burger coffee cake dessert baking "
        "dinner lunch breakfast mancare reteta retete gatit bucatar cafea tort desert ingrediente "
        "ingredients chocolate ciocolata cheese butter garlic wine vin beer bere cocktail yummy tasty pui usturoi",
        "foodie foodporn recipe cooking restaurant coffee dessert bakery reteta mancare bucatar cocktail cafenea chocolate",
    ),
    "Travel & places": (
        "travel trip vacation beach island wanderlust adventure hotel flight tourism tourist explore "
        "calatorie calatorii vacanta plaja munte excursie destinatie destination paris italy greece grecia "
        "italia london roadtrip hiking drumetie turism airport passport",
        "travel wanderlust vacation calatori vacanta tourism turism roadtrip visitromania destination backpack",
    ),
    "Nature & animals": (
        "nature animal animals dog dogs cat cats puppy kitten pet pets wildlife forest ocean mountain "
        "mountains caine caini pisica pisici catel natura animale padure bird birds horse cute wolf lion "
        "plants flowers flori veterinar rescue",
        "nature animal dogsof catsof puppy kitten wildlife petsof natura pisica doglover catlover catmeme goldenretriever",
    ),
    "Art & design": (
        "art artist drawing painting illustration sketch design architecture tattoo tattoos sculpture "
        "arta desen pictura tatuaj tatuaje arhitectura digitalart watercolor canvas gallery interior "
        "calligraphy animation blender 3d craft handmade diy",
        "artist drawing painting illustrat sketch tattoo architect digitalart graphicdesign tatuaj animation interiordesign handmade artwork",
    ),
    "Photography": (
        "photography photographer photo portrait canon nikon fujifilm lightroom fotografie fotograf "
        "landscape bokeh photoshoot streetphotography analog 35mm kodak",
        "photograph fotograf portrait fujifilm lightroom streetphoto photoshoot 35mm filmisnotdead",
    ),
    "Business & money": (
        "business money entrepreneur investing invest stocks crypto bitcoin trading marketing finance "
        "rich millionaire success wealth sales afaceri bani antreprenor investitii bursa economie "
        "ecommerce dropshipping income imobiliare hustle",
        "business entrepreneur invest crypto bitcoin trading marketing finance millionaire ecommerce dropship afaceri imobiliare",
    ),
    "Motivation & mindset": (
        "motivation motivational mindset discipline inspiration quotes quote goals growth selfimprovement "
        "motivatie disciplina citate citat healing mentalhealth therapy anxiety depression wisdom stoic "
        "stoicism believe grind",
        "motivation mindset discipline inspiration selfimprovement quotes citate mentalhealth stoic healing therapy",
    ),
    "Love & relationships": (
        "love relationship relationships couple couples boyfriend girlfriend crush dating husband wife "
        "wedding iubire iubita iubitul dragoste relatie cuplu nunta mireasa ex marriage romantic "
        "situationship valentine",
        "relationship couplegoals girlfriend boyfriend iubire dragoste wedding marriage datingadvice nunta lovequotes",
    ),
    "Faith & spirituality": (
        "god jesus christ christian bible church prayer faith dumnezeu iisus hristos ortodox biserica "
        "rugaciune credinta islam allah quran muslim buddha zodiac astrology horoscope horoscop zodia tarot "
        "aries scorpio gemini spiritual",
        "jesus christian bible church ortodox islam quran astrolog zodiac horoscop biserica dumnezeu",
    ),
    "Parties & nightlife": (
        "party club nightlife clubbing afterparty petrecere majorat chef bairam rave ibiza vama",
        "nightlife clubbing party petrecere afterparty",
    ),
}
# Everyday words that happen to be on a list but mostly mean something else, in English or Romanian
# ("ai" = "you have", "par" = "seem", "goals" in "couple goals", "explore" as a reach tag, ...).
_DROP = set(
    "ai par explore goal goals gol house foundation couple series style model running box space dc vin gene sala ex cute photo "
    "director war craft love success growth lol golf code vot bench abs pui feat dress island beats gallery interior "
    "facts learn believe quote beer bere bar runway".split()
)

FRIENDS = "People you know"
TOPICS = [*_RAW, FRIENDS]

_WORDS: dict[str, list[str]] = {}
_STEMS: list[tuple[str, str]] = []
for _topic, (_words, _stems) in _RAW.items():
    for _w in _words.split():
        if _w not in _DROP:
            _WORDS.setdefault(_w, []).append(_topic)
    _STEMS.extend((_s, _topic) for _s in _stems.split())
_STEM_TOPIC: dict[str, list[str]] = {}
for _s, _t in _STEMS:
    _STEM_TOPIC.setdefault(_s, []).append(_t)
_STEM_RE = re.compile("|".join(sorted(map(re.escape, _STEM_TOPIC), key=len, reverse=True)))
_TOKEN = re.compile(r"[a-z0-9]{2,}")

# Hashtags used to reach people rather than to describe something.
_NOISE_TAGS = {"fyp", "foryou", "foryoupage", "viral", "explore", "explorepage", "reels", "instagram", "trending", "fy", "reel"}


@lru_cache(maxsize=100_000)
def _compound(token: str) -> tuple[str, ...]:
    """Topics hinted at by one hashtag or username."""
    if token in _NOISE_TAGS:
        return ()
    hits: list[str] = list(_WORDS.get(token, ()))
    for m in _STEM_RE.finditer(token):
        hits.extend(_STEM_TOPIC[m.group()])
    return tuple(dict.fromkeys(hits))


def score(caption: str, tags: list[str]) -> dict[str, float]:
    out: dict[str, float] = {}
    if caption:
        # Long captions are often spam footers; the first part says what the post is about.
        for w in dict.fromkeys(_TOKEN.findall(fold(caption[:1200]))):  # not a set: ties must fall the same way every time
            for t in _WORDS.get(w, ()):
                out[t] = out.get(t, 0) + 1
    seen: set[str] = set()
    for tag in tags[:40]:
        tag = fold(tag)
        if tag not in seen:
            seen.add(tag)
            for t in _compound(tag):
                out[t] = out.get(t, 0) + 1.5
    return out


def score_name(username: str, name: str) -> dict[str, float]:
    out: dict[str, float] = {}
    for t in _compound(fold(username).replace("_", "").replace(".", "")):
        out[t] = out.get(t, 0) + 4
    for part in dict.fromkeys(_TOKEN.findall(fold(name)) + re.split(r"[._\d]+", fold(username))):
        for t in _WORDS.get(part, ()):
            out[t] = out.get(t, 0) + 3
    return out


def best(scores: dict[str, float], minimum: float) -> tuple[str | None, float]:
    """The winning topic and its share of all points, or (None, 0) when the evidence is thin."""
    if not scores:
        return None, 0.0
    topic = max(scores, key=lambda t: scores[t])
    if scores[topic] < minimum:
        return None, 0.0
    return topic, scores[topic] / sum(scores.values())
