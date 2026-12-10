/**
 * BanaPost v9.7 · Cloudflare Worker (Static Assets + Live E-Commerce Bestseller & Festival Radar)
 * Endpoint: GET /api/commerce-radar?festival=all&category=all&refresh=0
 * Zero-cost edge aggregation (30-min Cache API TTL) across 8 Cloudflare-friendly physical product,
 * viral gift, industrial design, outdoor & consumer trend feeds with real product photography.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const CATEGORIES = [
  { id: '旅游文创/纪念品', re: /souvenir|pin|enamel|magnet|postcard|diorama|handmade|etsy|craft|gift|ceramic|coaster|keychain|travel|museum|landmark|sculpture|clay|toy|lego|figurine|collectible|art print|card|novelty|文创|纪念品|伴手礼|礼盒/i },
  { id: '家居保温', re: /thermos|flask|tumbler|bottle|mug|coffee|lamp|kitchen|home|decor|blanket|candle|organizer|desk|minimalist|wood|glass|stainless|vacuum|chair|furniture|bench|sofa|table|pillow|bed|interior|保温|水杯|家居|台灯/i },
  { id: '3C数码/AI硬件', re: /charger|gan|headphone|earbud|keyboard|gadget|tech|ai|hardware|smart|usb|magsafe|speaker|camera|watch|power bank|portable|drone|led|console|gaming|phone|laptop|tablet|robot|数码|耳机|充电|硬件/i },
  { id: '美妆个护', re: /skincare|serum|cream|beauty|cosmetic|perfume|fragrance|lip|grooming|hair|spa|bath|soap|mask|aromatherapy|diffuser|shave|razor|wellness|护肤|美妆|香薰/i },
  { id: '宠物用品', re: /pet|cat|dog|collar|leash|feeder|litter|scratcher|puppy|kitten|paw|宠物|猫|狗/i },
  { id: '户外露营', re: /camp|outdoor|hiking|tent|backpack|flashlight|lantern|cooler|bicycle|bike|trail|picnic|bbq|portable stove|edc|knife|multi-tool|camper|overland|户外|露营|徒步|防晒/i },
  { id: '食品饮品', re: /tea|espresso|matcha|snack|chocolate|candy|coffee bean|honey|wine|whiskey|beer|cocktail|drink|beverage|food|flavor|mooncake|zongzi|食品|饮品|零食|茶|咖啡/i },
  { id: '服饰配饰', re: /jacket|hoodie|sneaker|shoe|boot|bag|tote|wallet|sunglasses|scarf|hat|beanie|sock|jewelry|bracelet|necklace|watch strap|apparel|fashion|denim|leather|服饰|包|配饰/i },
];

const FESTIVAL_RULES = [
  { id: 'christmas', re: /christmas|xmas|holiday|santa|winter|snow|stocking|advent|ornament|cozy|gift|candle|warm|圣诞|礼物/i },
  { id: 'newyear', re: /new year|2027|planner|calendar|resolution|party|champagne|fresh start|desk|fitness|新年|跨年/i },
  { id: 'blackfriday', re: /black friday|cyber monday|deal|bestseller|gadget|tech|charger|headphone|kitchen|upgrade|vacuum|黑五/i },
  { id: 'thanksgiving', re: /thanksgiving|harvest|autumn|fall|kitchen|cook|tableware|host|family|dinner|感恩/i },
  { id: 'halloween', re: /halloween|spooky|pumpkin|costume|glow|led|neon|gothic|mask|party|horror|万圣/i },
  { id: 'spring_festival', re: /lunar|chinese new year|spring festival|red|gold|tea|gift box|lantern|zodiac|porcelain|silk|lacquer|春节|国潮|礼盒/i },
  { id: 'labor_day', re: /travel|camp|outdoor|picnic|luggage|portable|backpack|sunglasses|bottle|hiking|spring|camper|五一|出游|露营/i },
  { id: 'dragon_boat', re: /summer|cooling|tea|sachet|aroma|outdoor|waterproof|fan|sport|端午|清凉|艾草/i },
  { id: 'mid_autumn', re: /moon|autumn|tea|lantern|ceramic|gift|reunion|dessert|aroma|tableware|wine|中秋|茶具|月/i },
  { id: 'national_day', re: /travel|souvenir|camera|luggage|outdoor|autumn|jacket|thermos|gift|holiday|国庆|旅行|纪念/i },
];

const SPAM_RE = /\b(promo codes?|coupon codes?|discount codes?|voucher codes?)\b/i;

function classifyProduct(title, summary, fallbackCat = '家居保温') {
  const text = `${title} ${summary}`;
  let matchedCat = fallbackCat;
  for (const c of CATEGORIES) {
    if (c.re.test(text)) { matchedCat = c.id; break; }
  }
  const festivals = [];
  for (const f of FESTIVAL_RULES) {
    if (f.re.test(text)) festivals.push(f.id);
  }
  if (!festivals.length) {
    if (matchedCat === '旅游文创/纪念品' || matchedCat === '户外露营') festivals.push('labor_day', 'national_day', 'christmas');
    else if (matchedCat === '3C数码/AI硬件') festivals.push('blackfriday', 'christmas', 'newyear');
    else if (matchedCat === '食品饮品') festivals.push('spring_festival', 'mid_autumn', 'thanksgiving');
    else festivals.push('christmas', 'blackfriday', 'spring_festival');
  }
  return { category: matchedCat, festivals: festivals.slice(0, 3) };
}

function decodeHtmlEntities(str) {
  return (str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch { return ''; }
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…');
}

function stripXml(str) {
  const unwrapped = (str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(unwrapped).replace(/\s+/g, ' ').trim();
}

function isUsableImageUrl(u) {
  if (!u || !/^https?:\/\//i.test(u)) return false;
  if (/(?:pixel|gravatar|avatar|emoji|1x1|spacer|feedburner|doubleclick|scorecardresearch|blank\.gif|\.svg(\?|$))/i.test(u)) {
    return false;
  }
  return true;
}

function extractBestImage(rawEntry) {
  const candidates = [];
  const pushUrl = (u) => {
    if (!u) return;
    const clean = decodeHtmlEntities(u.trim());
    if (isUsableImageUrl(clean)) candidates.push(clean);
  };

  // 1. High-priority media:content / media:thumbnail / enclosure (e.g., TrendHunter 468px, Designboom, etc.)
  for (const m of rawEntry.matchAll(/<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/gi)) pushUrl(m[1]);
  for (const m of rawEntry.matchAll(/<enclosure[^>]+url=["']([^"']+)["']/gi)) pushUrl(m[1]);

  // 2. Embedded <img> across full item (including <content:encoded> and <description>)
  const unescaped = rawEntry.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  for (const m of unescaped.matchAll(/<img[^>]+(?:data-lazy-src|data-src|src)=["']([^"']+)["']/gi)) pushUrl(m[1]);

  // Prefer non-tiny images if multiple exist
  const preferred = candidates.find(u => !/_120\.(jpe?g|png|webp)$/i.test(u));
  return preferred || candidates[0] || '';
}

async function fetchWithTimeout(url, opts = {}, ms = 7000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function fetchRssFeed(url, platformLabel, sourceName, defaultCat, maxItems = 14) {
  const resp = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; BanaPost-Commerce-Radar/2.0; +https://bp-studio.chenzhe223.workers.dev)',
      'Accept': 'application/rss+xml, application/xml, text/xml, */*'
    }
  });
  if (!resp.ok) throw new Error(`RSS ${sourceName} HTTP ${resp.status}`);
  const xml = await resp.text();
  const items = [];
  const entryMatches = xml.match(/<(?:item|entry)[\s\S]*?<\/(?:item|entry)>/gi) || [];
  let rank = 0;

  for (const raw of entryMatches) {
    if (items.length >= maxItems) break;
    const titleM = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkM = raw.match(/<link[^>]*href=["']([^"']+)["']/i) || raw.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descM = raw.match(/<(?:description|summary)[^>]*>([\s\S]*?)<\/(?:description|summary)>/i);
    const title = stripXml(titleM?.[1] || '');
    if (!title || SPAM_RE.test(title)) continue;

    rank++;
    const link = stripXml(linkM?.[1] || '');
    const imgUrl = extractBestImage(raw);
    const summary = stripXml(descM?.[1] || '').slice(0, 130);
    const cls = classifyProduct(title, summary, defaultCat);
    const baseScore = Math.max(68, 97 - rank * 2);
    const hotScore = Math.min(99, imgUrl ? baseScore + 1 : baseScore - 2);

    items.push({
      id: `rss_${platformLabel.replace(/\W+/g, '')}_${rank}_${title.slice(0, 10).replace(/\W/g, '')}`,
      platform: platformLabel,
      source: sourceName,
      title: title.slice(0, 140),
      summary: summary || `${sourceName} 热门实物新品 #${rank}`,
      url: link || url,
      image: imgUrl,
      hot_score: hotScore,
      category: cls.category,
      festivals: cls.festivals,
      region: 'Global',
      fetched_at: new Date().toISOString()
    });
  }
  return items;
}

const FEED_SPECS = [
  { label: 'YankoDesign', name: 'Yanko Design 工业设计新品', url: 'https://www.yankodesign.com/feed/', cat: '3C数码/AI硬件', max: 14 },
  { label: 'ViralGifts', name: 'ThisIsWhyImBroke 创意爆款礼赠', url: 'https://www.thisiswhyimbroke.com/feed/', cat: '旅游文创/纪念品', max: 14 },
  { label: 'ImpulseBuys', name: 'ShutUpAndTakeMyMoney 社媒爆品', url: 'https://shutupandtakemymoney.com/feed/', cat: '旅游文创/纪念品', max: 14 },
  { label: 'TheGadgeteer', name: 'The Gadgeteer 数码与送礼实测', url: 'https://the-gadgeteer.com/feed/', cat: '3C数码/AI硬件', max: 14 },
  { label: 'HiConsumption', name: 'HiConsumption 户外与生活方式', url: 'https://hiconsumption.com/feed/', cat: '户外露营', max: 10 },
  { label: 'Designboom', name: 'Designboom 家居美学与文创', url: 'https://www.designboom.com/feed/', cat: '家居保温', max: 10 },
  { label: 'AllureBeauty', name: 'Allure 美妆个护热品榜', url: 'https://www.allure.com/feed/rss', cat: '美妆个护', max: 12 },
  { label: 'Core77', name: 'Core77 实体产品设计趋势', url: 'https://feeds.feedburner.com/core77/blog', cat: '家居保温', max: 10 },
];

export async function buildCommerceRadarPayload() {
  const tasks = FEED_SPECS.map(s => fetchRssFeed(s.url, s.label, s.name, s.cat, s.max));
  const settled = await Promise.allSettled(tasks);
  const all = [];
  const sourceStatus = [];

  settled.forEach((res, idx) => {
    const spec = FEED_SPECS[idx];
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      const imgCount = res.value.filter(x => x.image).length;
      all.push(...res.value);
      sourceStatus.push({ source: spec.label, ok: true, count: res.value.length, with_image: imgCount });
    } else {
      sourceStatus.push({ source: spec.label, ok: false, count: 0, with_image: 0 });
    }
  });

  // Deduplicate & sort by hot_score (prioritizing items with real product photography)
  const seen = new Set();
  const deduped = [];
  for (const it of all.sort((a, b) => (b.hot_score - a.hot_score) || (b.image ? 1 : 0) - (a.image ? 1 : 0))) {
    const key = it.title.toLowerCase().slice(0, 60);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(it);
    }
  }

  // Compute real-time category, festival & platform stats
  const byCategory = {};
  for (const c of CATEGORIES) byCategory[c.id] = { count: 0, scoreSum: 0, avgHot: 0, sharePct: 0 };
  const byFestival = {};
  for (const f of FESTIVAL_RULES) byFestival[f.id] = 0;
  const byPlatform = {};
  let withImageCount = 0;

  for (const it of deduped) {
    if (it.image) withImageCount += 1;
    if (!byCategory[it.category]) byCategory[it.category] = { count: 0, scoreSum: 0, avgHot: 0, sharePct: 0 };
    byCategory[it.category].count += 1;
    byCategory[it.category].scoreSum += it.hot_score;
    for (const fid of (it.festivals || [])) {
      byFestival[fid] = (byFestival[fid] || 0) + 1;
    }
    byPlatform[it.platform] = (byPlatform[it.platform] || 0) + 1;
  }

  const total = Math.max(1, deduped.length);
  for (const k of Object.keys(byCategory)) {
    const obj = byCategory[k];
    obj.avgHot = obj.count ? Math.round(obj.scoreSum / obj.count) : 0;
    obj.sharePct = Math.round((obj.count / total) * 100);
    delete obj.scoreSum;
  }

  return {
    service: 'BanaPost Commerce & Festival Radar v2',
    brand: 'By DAVYLAB',
    generated_at: new Date().toISOString(),
    total: deduped.length,
    with_image_count: withImageCount,
    image_coverage_pct: Math.round((withImageCount / total) * 100),
    sources: sourceStatus,
    stats: {
      by_category: byCategory,
      by_festival: byFestival,
      by_platform: byPlatform
    },
    items: deduped.slice(0, 100)
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/commerce-radar') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      const forceRefresh = url.searchParams.get('refresh') === '1';
      const cacheKey = new Request(url.origin + '/api/commerce-radar?v=2', { method: 'GET' });
      const cache = caches.default;

      if (!forceRefresh) {
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
      }

      try {
        const payload = await buildCommerceRadarPayload();
        const response = new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=1800'
          }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        return new Response(JSON.stringify({ error: String(err), items: [] }), {
          status: 500,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
        });
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};
